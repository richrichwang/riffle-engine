// Acceptance evaluator for protected river playbooks.
//
// A certificate is always computed from files: the game, one full-precision
// policy file per seat and one exported playbook per seat. Nothing in memory
// from the solver or the exporter is trusted, so a certificate cannot describe
// anything other than the bytes it names.
//
// Units are chips. A seat's value is its share of the starting pot, so the
// two values of any pair of policies sum to the pot.
//
// Rules, fixed by the campaign plan:
//   solved     exploitability of the full pair <= 0.0005 x pot
//   relative   for each seat and each baseline V (value against the full
//              opponent, and best-response floor): playbook >= V - 0.01 |V|
//   absolute   each seat's floor falls by at most 0.001 x pot, and the pair's
//              exploitability (pot - floor0 - floor1) / 2 rises by at most the same
// Comparisons use no numerical tolerance.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { cardId, cardName } from '../../shared/analyzer.js';
import {
  buildTree,
  Matchups,
  validateSpot,
  type DecisionNode,
  type Hand,
  type RiverSpot,
  type TreeNode,
} from './river.js';
import type { Playbook } from './playbook.js';

export type Seat = 0 | 1;
export const limits = { solved: 0.0005, relative: 0.01, absolute: 0.001 } as const;
/** Probability rows of one decision, hand-major: row k starts at k x actions. */
export type Tables = (Float64Array | undefined)[];

export const handLabel = (hand: Hand) =>
  hand
    .slice()
    .sort((a, b) => b - a)
    .map(cardName)
    .join('');

export type GameFile = {
  format: 'riffle-river-game-1';
  board: string[];
  pot: number;
  stack: number;
  betSizes: [number[], number[]];
  raiseSizes: number[];
  maxRaises: number;
  /** [hand, weight] in solver row order. */
  ranges: [[string, number][], [string, number][]];
};
export function gameFile(spot: RiverSpot): GameFile {
  if (spot.addWagers?.length) throw new Error('Added wagers are not supported here.');
  return {
    format: 'riffle-river-game-1',
    board: spot.board.map(cardName),
    pot: spot.pot,
    stack: spot.stack,
    betSizes: spot.betSizes,
    raiseSizes: spot.raiseSizes,
    maxRaises: spot.maxRaises,
    ranges: spot.ranges.map((range) =>
      range.map(({ hand, weight }) => [handLabel(hand), weight] as [string, number]),
    ) as GameFile['ranges'],
  };
}
export function spotOf(file: GameFile): RiverSpot {
  if (file?.format !== 'riffle-river-game-1') throw new Error('Not a river game file.');
  const spot: RiverSpot = {
    board: file.board.map(cardId),
    pot: file.pot,
    stack: file.stack,
    betSizes: file.betSizes,
    raiseSizes: file.raiseSizes,
    maxRaises: file.maxRaises,
    ranges: file.ranges.map((range) =>
      range.map(([name, weight]) => {
        if (typeof name !== 'string' || name.length !== 4) throw new Error('Invalid hand.');
        return { hand: [cardId(name.slice(0, 2)), cardId(name.slice(2))] as Hand, weight };
      }),
    ) as RiverSpot['ranges'],
  };
  validateSpot(spot, 1);
  return spot;
}

export type Game = ReturnType<typeof prepare>;
export function prepare(spot: RiverSpot) {
  validateSpot(spot, 1);
  const { root, decisions } = buildTree(spot);
  // Cards of a hand in one fixed order, so that a game read back from its file
  // is scored with exactly the same arithmetic as the game it was written from.
  const ordered = ({ hand }: { hand: Hand }): Hand =>
    hand[0] < hand[1] ? [hand[0], hand[1]] : [hand[1], hand[0]];
  const hands: [Hand[], Hand[]] = [spot.ranges[0].map(ordered), spot.ranges[1].map(ordered)];
  const match = new Matchups(spot.board, hands);
  const weights = spot.ranges.map((r) => Float64Array.from(r, (h) => h.weight));
  const mass = match.compatible(0, weights[1]).reduce((s, w, i) => s + w * weights[0][i], 0);
  if (!(mass > 0 && Number.isFinite(mass))) throw new Error('Expected compatible weighted hands.');
  // A hand is reachable when it has weight and some opposing weighted hand shares no card.
  const alive = ([0, 1] as const).map((p) => {
    const q = 1 - p;
    return spot.ranges[p].map(
      ({ hand, weight }) =>
        weight > 0 &&
        spot.ranges[q].some((o) => o.weight > 0 && !o.hand.some((c) => hand.includes(c))),
    );
  });
  const lines: string[][] = [];
  (function visit(n: TreeNode, line: string[]) {
    if (n.kind !== 'decision') return;
    lines[n.id] = line;
    n.children.forEach((child, a) => visit(child, [...line, n.actions[a]]));
  })(root, []);
  const own = ([0, 1] as const).map((p) => decisions.filter((d) => d.player === p));
  return { spot, root, decisions, hands, match, weights, mass, alive, lines, own };
}

export const points = (game: Game, p: Seat) =>
  game.own[p].map((d) => ({ line: game.lines[d.id], actions: d.actions }));

/** Same schema as an exported playbook, one unrounded rule per reachable hand. */
export function fullBook(game: Game, p: Seat, tables: Tables): Playbook {
  const { spot } = game;
  const rules: Playbook['rules'] = [];
  game.hands[p].forEach((hand, k) => {
    if (!game.alive[p][k]) return;
    rules.push({
      hands: [handLabel(hand)],
      rows: game.own[p].map((d) => {
        const A = d.actions.length;
        return Array.from(tables[d.id]!.subarray(k * A, k * A + A));
      }),
    });
  });
  return {
    format: 'riffle-1',
    board: spot.board.map(cardName),
    seat: p,
    pot: spot.pot,
    stack: spot.stack,
    denominator: 0,
    decisions: points(game, p),
    rules,
  };
}

/** Rebuild one seat's behavioral policy from an untrusted playbook. Every
 * reachable hand must be covered exactly once, every decision of the seat must
 * be listed with exactly the legal actions of this game, and every row must be
 * a probability distribution. Unreachable hands get the first legal action. */
export function bookTables(game: Game, book: Playbook): Tables {
  const p = book?.seat;
  if (p !== 0 && p !== 1) throw new Error('Playbook seat must be 0 or 1.');
  const den = book.denominator;
  const { spot } = game;
  if (
    book.format !== 'riffle-1' ||
    book.pot !== spot.pot ||
    book.stack !== spot.stack ||
    !Number.isSafeInteger(den) ||
    den < 0 ||
    JSON.stringify(book.board) !== JSON.stringify(spot.board.map(cardName)) ||
    JSON.stringify((book.decisions ?? []).map(({ line, actions }) => ({ line, actions }))) !==
      JSON.stringify(points(game, p))
  )
    throw new Error('Playbook does not match this river game.');
  if (!Array.isArray(book.rules)) throw new Error('Playbook has no rules.');
  const index = new Map(game.hands[p].map((h, i) => [handLabel(h), i]));
  const own = game.own[p];
  const n = game.hands[p].length;
  const tables: Tables = [];
  for (const d of own) {
    const t = new Float64Array(n * d.actions.length);
    for (let k = 0; k < n; k++) t[k * d.actions.length] = 1;
    tables[d.id] = t;
  }
  const covered = new Uint8Array(n);
  let count = 0;
  for (const rule of book.rules) {
    if (!Array.isArray(rule?.hands) || !rule.hands.length || rule.rows?.length !== own.length)
      throw new Error('Incomplete rule.');
    const rows = rule.rows.map((row, i) => {
      if (!Array.isArray(row) || row.length !== own[i].actions.length)
        throw new Error('Invalid action weights.');
      let sum = 0;
      for (const v of row) {
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > (den || 1))
          throw new Error('Invalid action weights.');
        if (den > 0 && !Number.isInteger(v)) throw new Error('Invalid action weights.');
        sum += v;
      }
      if (den > 0 ? sum !== den : Math.abs(sum - 1) > 1e-12)
        throw new Error('Action weights do not sum to one.');
      return den > 0 ? row.map((v) => v / den) : row;
    });
    for (const name of rule.hands) {
      const k = index.get(name);
      if (k === undefined || !game.alive[p][k] || covered[k])
        throw new Error('Duplicate or invalid hand in rule.');
      covered[k] = 1;
      count++;
      own.forEach((d, i) => tables[d.id]!.set(rows[i], k * d.actions.length));
    }
  }
  if (count !== game.alive[p].filter(Boolean).length) throw new Error('Missing reachable hand.');
  return tables;
}

/** Fix seat p's policy. Return its value against the given opponent policy
 * and against a best response computed here, with that response. The walk is
 * done from the opponent's side: p's reach is threaded down, the opponent sums
 * over p's hidden hands before choosing, and never sees p's cards. */
export function evaluate(game: Game, p: Seat, mine: Tables, theirs?: Tables) {
  const q: Seat = p === 0 ? 1 : 0;
  const { match, weights, spot, mass } = game;
  const m = game.hands[q].length,
    n = game.hands[p].length;
  const response: Tables = [];
  function visit(d: TreeNode, reach: Float64Array): [Float64Array, Float64Array | undefined] {
    if (d.kind !== 'decision') {
      const v = d.kind === 'showdown' ? match.showdown(q, reach) : match.compatible(q, reach);
      const factor = d.kind === 'showdown' ? d.amount : d.folder === q ? -d.loss : d.loss;
      for (let j = 0; j < m; j++) v[j] *= factor;
      return [v, theirs ? v : undefined];
    }
    const A = d.actions.length;
    const best = new Float64Array(m),
      fixed = theirs ? new Float64Array(m) : undefined;
    if (d.player === p) {
      const t = mine[d.id]!;
      for (let a = 0; a < A; a++) {
        const next = new Float64Array(n);
        for (let k = 0; k < n; k++) next[k] = reach[k] * t[k * A + a];
        const [b, f] = visit(d.children[a], next);
        for (let j = 0; j < m; j++) best[j] += b[j];
        if (fixed) for (let j = 0; j < m; j++) fixed[j] += f![j];
      }
      return [best, fixed];
    }
    const choice = new Float64Array(m * A);
    const pick = new Int32Array(m);
    best.fill(-Infinity);
    const t = theirs?.[d.id];
    for (let a = 0; a < A; a++) {
      const [b, f] = visit(d.children[a], reach);
      for (let j = 0; j < m; j++)
        if (b[j] > best[j]) {
          best[j] = b[j];
          pick[j] = a;
        }
      if (fixed) for (let j = 0; j < m; j++) fixed[j] += f![j] * t![j * A + a];
    }
    for (let j = 0; j < m; j++) choice[j * A + pick[j]] = 1;
    response[d.id] = choice;
    return [best, fixed];
  }
  const [best, fixed] = visit(game.root, weights[p]);
  const total = (v: Float64Array) => {
    let s = 0;
    for (let j = 0; j < m; j++) s += v[j] * weights[q][j];
    return spot.pot / 2 - s / mass;
  };
  return { floor: total(best), value: fixed ? total(fixed) : undefined, response };
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
export type CertificateFiles = { game: string; full: [string, string]; book: [string, string] };
export type SeatCheck = {
  seat: Seat;
  /** Full policy against the full opponent, and its best-response floor. */
  baseValue: number;
  baseFloor: number;
  /** Playbook against the same full opponent, and its own best-response floor. */
  value: number;
  floor: number;
  valueTarget: number;
  floorTarget: number;
  floorDrop: number;
  valueOK: boolean;
  floorOK: boolean;
  absoluteOK: boolean;
  rules: number;
  denominator: number;
  bytes: number;
  fullBytes: number;
  gzipBytes: number;
  fullGzipBytes: number;
};
/** Lowest acceptable result for a baseline V: V - 0.01 |V|. Zero allows no loss. */
export const target = (v: number) => v - limits.relative * Math.abs(v);
/** The per-seat rules, as a pure function of four values and the pot. */
export function judge(
  base: { value: number; floor: number },
  mine: { value: number; floor: number },
  pot: number,
) {
  const valueTarget = target(base.value),
    floorTarget = target(base.floor);
  const floorDrop = base.floor - mine.floor;
  return {
    valueTarget,
    floorTarget,
    floorDrop,
    valueOK: mine.value >= valueTarget,
    floorOK: mine.floor >= floorTarget,
    absoluteOK: floorDrop <= limits.absolute * pot,
  };
}

/** Read five files and score them. Throws on a malformed or mismatched file. */
export function certify(files: CertificateFiles) {
  const raw = {
    game: readFileSync(files.game),
    full: files.full.map((f) => readFileSync(f)),
    book: files.book.map((f) => readFileSync(f)),
  };
  const game = prepare(spotOf(JSON.parse(raw.game.toString('utf8'))));
  const pot = game.spot.pot;
  const parse = (bytes: Buffer, p: number) => {
    const book = JSON.parse(bytes.toString('utf8')) as Playbook;
    if (book?.seat !== p) throw new Error('Playbook seat does not match its file slot.');
    return { book, tables: bookTables(game, book) };
  };
  const full = raw.full.map(parse),
    book = raw.book.map(parse);
  // The baseline must be the unrounded one-rule-per-hand form of the same schema.
  full.forEach(({ book: b }, p) => {
    if (b.denominator !== 0 || b.rules.some((r) => r.hands.length !== 1))
      throw new Error('Seat ' + p + ' baseline is not one unrounded rule per reachable hand.');
  });
  const seats = ([0, 1] as const).map((p): SeatCheck => {
    const q = 1 - p;
    const base = evaluate(game, p, full[p].tables, full[q].tables);
    const mine = evaluate(game, p, book[p].tables, full[q].tables);
    return {
      seat: p,
      baseValue: base.value!,
      baseFloor: base.floor,
      value: mine.value!,
      floor: mine.floor,
      ...judge(
        { value: base.value!, floor: base.floor },
        { value: mine.value!, floor: mine.floor },
        pot,
      ),
      rules: book[p].book.rules.length,
      denominator: book[p].book.denominator,
      bytes: raw.book[p].length,
      fullBytes: raw.full[p].length,
      gzipBytes: gzipSync(raw.book[p], { level: 9 }).length,
      fullGzipBytes: gzipSync(raw.full[p], { level: 9 }).length,
    };
  });
  const gap = (f0: number, f1: number) => (pot - f0 - f1) / 2;
  const baseExploitability = gap(seats[0].baseFloor, seats[1].baseFloor);
  const exploitability = gap(seats[0].floor, seats[1].floor);
  const increase = exploitability - baseExploitability;
  const solvedOK = baseExploitability <= limits.solved * pot;
  const pairOK = increase <= limits.absolute * pot;
  const bytes = seats[0].bytes + seats[1].bytes,
    fullBytes = seats[0].fullBytes + seats[1].fullBytes;
  return {
    format: 'riffle-certificate-1' as const,
    limits,
    pot,
    sha256: {
      game: sha256(raw.game),
      full: raw.full.map(sha256),
      book: raw.book.map(sha256),
    },
    // Zero-sum accounting of the baseline pair: the two values sum to the pot.
    accounting: seats[0].baseValue + seats[1].baseValue - pot,
    baseExploitability,
    exploitability,
    increase,
    solvedOK,
    pairOK,
    seats,
    bytes,
    fullBytes,
    ratio: fullBytes / bytes,
    gzipRatio:
      (seats[0].fullGzipBytes + seats[1].fullGzipBytes) / (seats[0].gzipBytes + seats[1].gzipBytes),
    verified:
      solvedOK && pairOK && seats.every((s) => s.valueOK && s.floorOK && s.absoluteOK),
  };
}
export type Certificate = ReturnType<typeof certify>;

/** The policy a reader recovers from the two baseline files: unreachable hands
 * take the first legal action. Scoring this, not the solver's raw rows, keeps
 * every in-memory number identical to the one computed from disk. */
export function asWritten(game: Game, tables: Tables): Tables {
  const out: Tables = [];
  for (const p of [0, 1] as const) {
    const read = bookTables(game, JSON.parse(JSON.stringify(fullBook(game, p, tables))));
    for (const d of game.own[p]) out[d.id] = read[d.id];
  }
  return out;
}

/** Tables of a solver result in the same layout. */
export function solutionTables(
  game: Game,
  strategy: (d: DecisionNode) => number[][],
): Tables {
  return game.decisions.map((d) => Float64Array.from(strategy(d).flat()));
}
