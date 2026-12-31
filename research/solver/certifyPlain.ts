// A second evaluator for river playbook certificates, written separately from
// the solver and from certify.ts. It imports nothing from this repository.
//
// It does not build the betting tree from bet sizes. It reads the decisions
// listed in the policy files, rebuilds the tree from the action names alone,
// and checks each action against no-limit betting rules. Hands are ranked by a
// small evaluator of its own, and every value is a plain sum over all pairs of
// private hands. It is slow by design and meant for small games.
//
// It also applies every rule of the certificate to its own numbers, with its
// own copy of the limits, its own check that each file is canonical and its
// own reading of a stored row. A game counts as certified only when this
// evaluator and certify.ts each pass every rule on their own.
import { readFileSync } from 'node:fs';

type Book = {
  format: string;
  board: string[];
  seat: number;
  pot: number;
  stack: number;
  denominator: number;
  decisions: { line: string[]; actions: string[] }[];
  rules: { hands: string[]; rows: number[][] }[];
};
type Node =
  | { end: 'fold'; folder: number; loss: number }
  | { end: 'showdown'; amount: number }
  | { end: null; seat: number; key: string; actions: string[]; next: Node[] };

/** The plan's limits, restated here on purpose. */
const SOLVED = 0.0005,
  RELATIVE = 0.01,
  ABSOLUTE = 0.001,
  ROW_SUM_WINDOW = 1e-12;
const GAME_KEYS = 'format,board,pot,stack,betSizes,raiseSizes,maxRaises,ranges',
  BOOK_KEYS = 'format,board,seat,pot,stack,denominator,decisions,rules';
/** Throws unless `value` is an object with exactly these keys, in any order. */
function keys(value: unknown, expected: string, what: string) {
  const ok =
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join() === expected.split(',').sort().join();
  if (!ok) throw new Error(what + ' does not have exactly the keys ' + expected + '.');
}
/** A file must be byte for byte the compact JSON of what it parses to. */
function strict(file: string, what: string) {
  const bytes = readFileSync(file);
  const text = bytes.toString('utf8');
  const value = JSON.parse(text);
  const again = JSON.stringify(value);
  if (again !== text || Buffer.byteLength(again, 'utf8') !== bytes.length)
    throw new Error(what + ' is not canonical JSON.');
  return { value, bytes: bytes.length };
}

const RANK = '23456789TJQKA',
  SUIT = 'shdc';
function card(name: string) {
  const r = RANK.indexOf(name[0]),
    s = SUIT.indexOf(name[1]);
  if (name.length !== 2 || r < 0 || s < 0) throw new Error('Bad card ' + name);
  return { r, s, id: r * 4 + s };
}
/** Best five of seven as a comparable list: category first, then tiebreak ranks. */
function strength(cards: { r: number; s: number }[]): number[] {
  const count = new Array<number>(13).fill(0);
  for (const c of cards) count[c.r]++;
  const straightTop = (has: (r: number) => boolean) => {
    for (let top = 12; top >= 4; top--) {
      let ok = true;
      for (let k = 0; k < 5; k++) ok &&= has(top - k);
      if (ok) return top;
    }
    return has(12) && has(0) && has(1) && has(2) && has(3) ? 3 : -1;
  };
  for (let s = 0; s < 4; s++) {
    const suited = cards.filter((c) => c.s === s).map((c) => c.r);
    if (suited.length < 5) continue;
    const top = straightTop((r) => suited.includes(r));
    if (top >= 0) return [8, top];
    return [5, ...suited.sort((a, b) => b - a).slice(0, 5)];
  }
  const by = (n: number) => {
    const out: number[] = [];
    for (let r = 12; r >= 0; r--) if (count[r] === n) out.push(r);
    return out;
  };
  const four = by(4),
    three = by(3),
    two = by(2);
  const rest = (skip: number[], n: number) => {
    const out: number[] = [];
    for (let r = 12; r >= 0 && out.length < n; r--) if (count[r] > 0 && !skip.includes(r)) out.push(r);
    return out;
  };
  if (four.length) return [7, four[0], ...rest([four[0]], 1)];
  if (three.length && (three.length > 1 || two.length)) {
    const pair = Math.max(three[1] ?? -1, two[0] ?? -1);
    return [6, three[0], pair];
  }
  const top = straightTop((r) => count[r] > 0);
  if (top >= 0) return [4, top];
  if (three.length) return [3, three[0], ...rest([three[0]], 2)];
  if (two.length >= 2) return [2, two[0], two[1], ...rest([two[0], two[1]], 1)];
  if (two.length) return [1, two[0], ...rest([two[0]], 3)];
  return [0, ...rest([], 5)];
}
function compare(a: number[], b: number[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? -1) - (b[i] ?? -1);
    if (d) return Math.sign(d);
  }
  return 0;
}

export const plainLimits = { solved: SOLVED, relative: RELATIVE, absolute: ABSOLUTE } as const;
/** Every rule of the certificate, applied to four values per seat. Written
 * here a second time so that this evaluator judges its own numbers. */
export function plainVerdict(
  pot: number,
  seats: { seat: number; baseValue: number; baseFloor: number; value: number; floor: number }[],
) {
  const least = (v: number) => v - RELATIVE * Math.abs(v);
  const checked = seats.map((s) => ({
    ...s,
    valueOK: s.value >= least(s.baseValue),
    floorOK: s.floor >= least(s.baseFloor),
    absoluteOK: s.baseFloor - s.floor <= ABSOLUTE * pot,
  }));
  const baseExploitability = (pot - seats[0].baseFloor - seats[1].baseFloor) / 2;
  const exploitability = (pot - seats[0].floor - seats[1].floor) / 2;
  const solvedOK = baseExploitability <= SOLVED * pot;
  const pairOK = exploitability - baseExploitability <= ABSOLUTE * pot;
  return {
    seats: checked,
    baseExploitability,
    exploitability,
    solvedOK,
    pairOK,
    verified: solvedOK && pairOK && checked.every((s) => s.valueOK && s.floorOK && s.absoluteOK),
  };
}

export function certifyPlain(files: {
  game: string;
  full: [string, string];
  book: [string, string];
}) {
  const game = strict(files.game, 'Game file').value as {
    board: string[];
    pot: number;
    stack: number;
    ranges: [string, number][][];
  };
  keys(game, GAME_KEYS, 'Game file');
  const fullFiles = files.full.map((f, p) => strict(f, 'Full policy ' + p)),
    bookFiles = files.book.map((f, p) => strict(f, 'Playbook ' + p));
  const full = fullFiles.map((f) => f.value) as Book[],
    book = bookFiles.map((f) => f.value) as Book[];
  [...full, ...book].forEach((b) => {
    keys(b, BOOK_KEYS, 'Policy file');
    if (!Array.isArray(b.decisions) || !Array.isArray(b.rules)) throw new Error('Bad policy file.');
    for (const d of b.decisions) keys(d, 'line,actions', 'Decision');
    for (const r of b.rules) keys(r, 'hands,rows', 'Rule');
  });
  // The baseline is one unrounded rule per hand.
  for (const b of full)
    if (b.denominator !== 0 || b.rules.some((r) => !Array.isArray(r.hands) || r.hands.length !== 1))
      throw new Error('Baseline is not one unrounded rule per hand.');
  const { pot, stack } = game;
  const board = game.board.map(card);
  if (board.length !== 5 || new Set(board.map((c) => c.id)).size !== 5) throw new Error('Bad board.');

  // Private hands, strengths and the pairwise table.
  const hands = game.ranges.map((range) =>
    range.map(([name, weight]) => {
      const a = card(name.slice(0, 2)),
        b = card(name.slice(2));
      if (name.length !== 4 || a.id === b.id || board.some((c) => c.id === a.id || c.id === b.id))
        throw new Error('Bad hand ' + name);
      if (!(weight >= 0) || !Number.isFinite(weight)) throw new Error('Bad weight.');
      return { name, weight, ids: [a.id, b.id], rank: strength([...board, a, b]) };
    }),
  );
  for (const range of hands)
    if (new Set(range.map((h) => h.ids.slice().sort().join())).size !== range.length)
      throw new Error('Duplicate hand.');
  const n = [hands[0].length, hands[1].length];
  // sign[i][j]: +1 when seat 0's hand i wins, -1 when it loses, 0 for a tie,
  // NaN when the two hands share a card and cannot be dealt together.
  const sign = hands[0].map((h) =>
    hands[1].map((o) => (h.ids.some((c) => o.ids.includes(c)) ? NaN : compare(h.rank, o.rank))),
  );
  let mass = 0;
  for (let i = 0; i < n[0]; i++)
    for (let j = 0; j < n[1]; j++)
      if (!Number.isNaN(sign[i][j])) mass += hands[0][i].weight * hands[1][j].weight;
  if (!(mass > 0)) throw new Error('No deals.');
  const reachable = [0, 1].map((p) =>
    hands[p].map(
      (h, i) =>
        h.weight > 0 &&
        hands[1 - p].some(
          (o, j) => o.weight > 0 && !Number.isNaN(p === 0 ? sign[i][j] : sign[j][i]),
        ),
    ),
  );

  // The tree, from the decision lists of the two baseline files.
  const listed = new Map<string, { seat: number; actions: string[] }>();
  full.forEach((b, p) => {
    if (b.seat !== p || b.pot !== pot || b.stack !== stack) throw new Error('Baseline mismatch.');
    if (JSON.stringify(b.board) !== JSON.stringify(game.board)) throw new Error('Board mismatch.');
    for (const d of b.decisions) {
      const key = JSON.stringify(d.line);
      if (listed.has(key)) throw new Error('Decision listed twice.');
      listed.set(key, { seat: p, actions: d.actions });
    }
  });
  book.forEach((b, p) => {
    if (
      b.seat !== p ||
      b.pot !== pot ||
      b.stack !== stack ||
      JSON.stringify(b.board) !== JSON.stringify(game.board) ||
      JSON.stringify(b.decisions) !== JSON.stringify(full[p].decisions)
    )
      throw new Error('Playbook and baseline describe different decisions.');
  });
  const used = new Set<string>();
  let terminals = 0;
  const amount = (action: string, word: string) => {
    const v = Number(action.slice(word.length));
    if (!action.startsWith(word) || !Number.isFinite(v)) throw new Error('Bad action ' + action);
    return v;
  };
  /** paid: chips the player to act has in. owed: chips the other player has in. */
  function build(line: string[], seat: number, paid: number, owed: number, checked: boolean): Node {
    const key = JSON.stringify(line);
    const d = listed.get(key);
    if (!d || d.seat !== seat) throw new Error('Missing decision at ' + key);
    used.add(key);
    if (new Set(d.actions).size !== d.actions.length) throw new Error('Repeated action.');
    const next = d.actions.map((action): Node => {
      const after = [...line, action];
      if (owed === 0) {
        // Nobody has bet. Legal: check, or a bet of at most the stack.
        if (action === 'check') {
          if (!checked) return build(after, 1 - seat, 0, 0, true);
          terminals++;
          return { end: 'showdown', amount: pot / 2 };
        }
        const total = amount(action, 'bet ');
        if (!(total > 0 && total <= stack)) throw new Error('Illegal bet.');
        return build(after, 1 - seat, 0, total, true);
      }
      if (action === 'fold') {
        terminals++;
        return { end: 'fold', folder: seat, loss: pot / 2 + paid };
      }
      if (action === 'call') {
        terminals++;
        return { end: 'showdown', amount: pot / 2 + owed };
      }
      // A raise must at least repeat the last increase unless it is all in.
      const total = amount(action, 'raise to ');
      if (!(total > owed && total <= stack && (total - owed >= owed - paid || total === stack)))
        throw new Error('Illegal raise.');
      if (owed >= stack) throw new Error('Raise after an all-in bet.');
      return build(after, 1 - seat, owed, total, true);
    });
    if (owed > 0 && (d.actions[0] !== 'fold' || d.actions[1] !== 'call'))
      throw new Error('A bet must allow fold and call.');
    if (owed === 0 && d.actions[0] !== 'check') throw new Error('Check must be available.');
    return { end: null, seat, key, actions: d.actions, next };
  }
  const root = build([], 0, 0, 0, false);
  if (used.size !== listed.size) throw new Error('A listed decision cannot be reached.');

  // Policies: probability of each action for each hand at each decision key.
  function policy(b: Book, p: number) {
    const den = b.denominator;
    if (!Number.isInteger(den) || den < 0) throw new Error('Bad denominator.');
    const index = new Map(hands[p].map((h, i) => [h.name, i]));
    const table = new Map<string, number[][]>();
    for (const d of b.decisions)
      table.set(
        JSON.stringify(d.line),
        hands[p].map(() => d.actions.map((_, a) => Number(a === 0))),
      );
    const seen = new Set<number>();
    for (const rule of b.rules) {
      if (rule.rows.length !== b.decisions.length) throw new Error('Incomplete rule.');
      if (!Array.isArray(rule.rows) || !Array.isArray(rule.hands)) throw new Error('Bad rule.');
      const rows = rule.rows.map((row, k) => {
        if (!Array.isArray(row) || row.length !== b.decisions[k].actions.length) throw new Error('Bad row.');
        if (row.some((v) => typeof v !== 'number' || !(v >= 0) || !(v <= (den || 1))))
          throw new Error('Bad weight in row.');
        // The decoder's rule. Weights are added left to right.
        const sum = row.reduce((s, v) => s + v, 0);
        if (den > 0) {
          if (row.some((v) => !Number.isInteger(v)) || sum !== den) throw new Error('Row sum.');
          return row.map((v) => v / den);
        }
        // Unrounded row: the sum must be within the stated window of one, and
        // the reader plays each weight divided by that sum.
        if (!(Math.abs(sum - 1) <= ROW_SUM_WINDOW)) throw new Error('Row sum.');
        return row.map((v) => v / sum);
      });
      for (const name of rule.hands) {
        const i = index.get(name);
        if (i === undefined || seen.has(i) || !reachable[p][i]) throw new Error('Bad hand in rule.');
        seen.add(i);
        b.decisions.forEach((d, k) => (table.get(JSON.stringify(d.line))![i] = rows[k]));
      }
    }
    if (seen.size !== reachable[p].filter(Boolean).length) throw new Error('Missing hand.');
    return table;
  }
  const fullPolicy = full.map(policy),
    bookPolicy = book.map(policy);

  /** Chips won by seat 0's hand i from seat 1's hand j at a terminal. */
  function payoff(t: Exclude<Node, { end: null }>, i: number, j: number) {
    if (t.end === 'fold') return t.folder === 0 ? -t.loss : t.loss;
    return sign[i][j] * t.amount;
  }
  /** Seat 0's share of the pot when both policies are fixed. */
  function value(p0: Map<string, number[][]>, p1: Map<string, number[][]>) {
    function walk(node: Node, r0: number[], r1: number[]): number {
      if (node.end !== null) {
        let s = 0;
        for (let i = 0; i < n[0]; i++) {
          if (r0[i] === 0) continue;
          for (let j = 0; j < n[1]; j++)
            if (!Number.isNaN(sign[i][j]) && r1[j] !== 0) s += r0[i] * r1[j] * payoff(node, i, j);
        }
        return s;
      }
      const t = (node.seat === 0 ? p0 : p1).get(node.key)!;
      let s = 0;
      node.next.forEach((child, a) => {
        s +=
          node.seat === 0
            ? walk(child, r0.map((w, i) => w * t[i][a]), r1)
            : walk(child, r0, r1.map((w, j) => w * t[j][a]));
      });
      return s;
    }
    return (
      pot / 2 +
      walk(
        root,
        hands[0].map((h) => h.weight),
        hands[1].map((h) => h.weight),
      ) /
        mass
    );
  }
  /** Seat p's share when seat p plays `mine` and the other seat best-responds. */
  function floor(p: number, mine: Map<string, number[][]>) {
    const q = 1 - p;
    // For each responding hand j separately: its best total over its own choices.
    function walk(node: Node, reach: number[]): number[] {
      if (node.end !== null) {
        const out = new Array<number>(n[q]).fill(0);
        for (let j = 0; j < n[q]; j++)
          for (let i = 0; i < n[p]; i++) {
            if (reach[i] === 0) continue;
            const s = p === 0 ? sign[i][j] : sign[j][i];
            if (Number.isNaN(s)) continue;
            const forSeat0 = p === 0 ? payoff(node, i, j) : payoff(node, j, i);
            out[j] += reach[i] * (q === 0 ? forSeat0 : -forSeat0);
          }
        return out;
      }
      if (node.seat === p) {
        const t = mine.get(node.key)!;
        const out = new Array<number>(n[q]).fill(0);
        node.next.forEach((child, a) => {
          const v = walk(child, reach.map((w, i) => w * t[i][a]));
          for (let j = 0; j < n[q]; j++) out[j] += v[j];
        });
        return out;
      }
      const out = new Array<number>(n[q]).fill(-Infinity);
      for (const child of node.next) {
        const v = walk(child, reach);
        for (let j = 0; j < n[q]; j++) out[j] = Math.max(out[j], v[j]);
      }
      return out;
    }
    const v = walk(
      root,
      hands[p].map((h) => h.weight),
    );
    let s = 0;
    for (let j = 0; j < n[q]; j++) s += hands[q][j].weight * v[j];
    return pot / 2 - s / mass;
  }
  const v0 = value(fullPolicy[0], fullPolicy[1]);
  const seats = [0, 1].map((p) => {
    const mixed =
      p === 0 ? value(bookPolicy[0], fullPolicy[1]) : pot - value(fullPolicy[0], bookPolicy[1]);
    return {
      seat: p,
      baseValue: p === 0 ? v0 : pot - v0,
      baseFloor: floor(p, fullPolicy[p]),
      value: mixed,
      floor: floor(p, bookPolicy[p]),
    };
  });
  const verdict = plainVerdict(pot, seats);
  const bytes = bookFiles[0].bytes + bookFiles[1].bytes,
    fullBytes = fullFiles[0].bytes + fullFiles[1].bytes;
  return { pot, decisions: listed.size, terminals, ...verdict, bytes, fullBytes, ratio: fullBytes / bytes };
}
