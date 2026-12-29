import { cardId } from '../../shared/analyzer.js';
import {
  Matchups,
  buildTree,
  validateSpot,
  type Hand,
  type RiverSpot,
  type StopCriteria,
  type TreeNode,
} from './river.js';

type Seat = 0 | 1;
const other = (p: Seat): Seat => (p === 0 ? 1 : 0);
const eachSeat = <T>(f: (p: Seat) => T): [T, T] => [f(0), f(1)];
type Menu = Pick<RiverSpot, 'betSizes' | 'raiseSizes' | 'maxRaises'>;
export type TurnSpot = Omit<RiverSpot, 'addWagers'> & {
  /** Four public cards. Top-level sizes apply on the turn. */
  board: number[];
  /** Fractions of the pot at the start of each river branch. */
  river: Menu;
};
export type TurnDecision = {
  player: Seat;
  actions: string[];
  board: number[];
  /** mass includes private card weights, both players' earlier actions and chance.
   * EV is net of future commitments, with prior contributions sunk. */
  rows: { hand: Hand; mix: number[]; ev: number[]; mass: number }[];
};
export type TurnRunout = {
  card: number;
  probability: number;
  /** The two EVs split this river's starting pot. */
  pot: number;
  ev: [number, number];
};
export type TurnOptions = Partial<StopCriteria> & {
  /** Warm fades early positive regrets faster for the first 15 updates. */
  schedule?: 'classic' | 'warm';
};
export type TurnSolution = {
  spot: TurnSpot;
  iterations: number;
  decisionCount: number;
  ev: [number, number];
  exploitability: number;
  /** Turn paths ending in a call or check-back. Includes all-ins. */
  lines: string[][];
  /** Paths with chips left to play after the turn. */
  playableLines: string[][];
  /** Example: ['check','bet 50','call','As','check']. */
  inspect: (line?: readonly string[]) => TurnDecision;
  /** Conditional on the turn actions, and optionally a known hand. */
  runouts: (line: readonly string[], seat?: Seat, hand?: Hand) => TurnRunout[];
};

/** Worst-case EV by seat against an exact best response in the configured tree. */
export type TurnResult = TurnSolution & { floorEV: [number, number] };

type Leaf = Exclude<TreeNode, { kind: 'decision' }>;
type Choice = {
  kind: 'decision';
  player: Seat;
  actions: string[];
  children: Node[];
  policy: Float64Array;
  regrets: Float64Array;
  sums: Float64Array;
};
type Chance = { kind: 'river'; pot: number; branches: Node[] };
type Node = Leaf | Choice | Chance;
type Reach = [Float64Array, Float64Array];

const tooLarge = () =>
  new RangeError('Turn tree too large. Reduce the number of sizes, raises or hands.');
function guardMenu(m: Menu) {
  // Bound a single street before building its tree. Sizes that would
  // collapse into the same all-in are counted conservatively here.
  let width = m.betSizes[0].length + m.betSizes[1].length;
  let count = 2;
  for (let i = 0; i <= m.maxRaises && width; i++) {
    count += width;
    if (count > 2000 || i > 64) throw tooLarge();
    width *= m.raiseSizes.length;
  }
}

// Conditional reports divide by compatible reach. If subtraction nearly
// cancels, recompute the small denominator by summing only positive deals.
function support(match: Matchups, p: Seat, opponent: Float64Array) {
  const oppHands = match.hands[other(p)];
  const mass = match.compatible(p, opponent);
  let scale = 0;
  for (let j = 0; j < oppHands.length; j++) scale += opponent[j];
  if (scale === 0) return mass;
  for (let k = 0; k < mass.length; k++)
    if (mass[k] <= 1e-12 * scale) {
      const hand = match.hands[p][k];
      mass[k] = 0;
      for (let j = 0; j < oppHands.length; j++) {
        const [a, b] = oppHands[j];
        if (!hand.includes(a) && !hand.includes(b)) mass[k] += opponent[j];
      }
    }
  return mass;
}

function normalize(n: Choice, source: Float64Array) {
  const a = n.actions.length;
  for (let i = 0; i < source.length; i += a) {
    let sum = 0;
    for (let j = i; j < i + a; j++) sum += Math.max(source[j], 0);
    for (let j = i; j < i + a; j++) n.policy[j] = sum > 0 ? Math.max(source[j], 0) / sum : 1 / a;
  }
}

/**
 * Joint DCFR over turn decisions, exact river chance and river decisions.
 * A turn decision has one policy across all possible rivers. Each subsequent
 * river decision has its own policy for the entire public history.
 */
export function solveTurn(
  spot: TurnSpot,
  iterations: number,
  options: TurnOptions = {},
): TurnResult {
  validateSpot(spot, iterations, 4);
  if (!spot.river) throw new RangeError('Supply a river betting menu');
  const { betSizes, raiseSizes, maxRaises } = spot.river;
  validateSpot({ ...spot, betSizes, raiseSizes, maxRaises }, iterations, 4);
  guardMenu(spot);
  guardMenu(spot.river);
  const { targetExploitability: target, checkEvery = 25, schedule = 'classic' } = options;
  if (schedule !== 'classic' && schedule !== 'warm')
    throw new RangeError('Expected a classic or warm discount schedule');
  if (target !== undefined && (!Number.isFinite(target) || target < 0))
    throw new RangeError('Invalid exploitability target');
  if (!Number.isSafeInteger(checkEvery) || checkEvery < 1)
    throw new RangeError('Invalid check interval');
  const hands = eachSeat((p) => spot.ranges[p].map((h) => h.hand));
  const weights = eachSeat((p) => Float64Array.from(spot.ranges[p], (h) => h.weight));
  const width = Math.max(hands[0].length, hands[1].length);
  const turnMatch = new Matchups(spot.board, hands);
  const deals = turnMatch
    .compatible(0, weights[1])
    .reduce((sum, m, k) => sum + m * weights[0][k], 0);
  if (!(deals > 0 && Number.isFinite(deals)))
    throw new RangeError('Range weights outside numerical precision');

  // Each public river has compact hand lists with the new blockers removed.
  // Reuse its ranks and order across all turn betting histories.
  const cards: { card: number; index: [Int32Array, Int32Array]; match: Matchups }[] = [];
  for (let card = 0; card < 52; card++) {
    if (spot.board.includes(card)) continue;
    const index = eachSeat((p) =>
      Int32Array.from(hands[p].flatMap((h, k) => (h.includes(card) ? [] : [k]))),
    );
    if (!index[0].length || !index[1].length) continue;
    const subset = eachSeat((p) => Array.from(index[p], (k) => hands[p][k]));
    cards.push({ card, index, match: new Matchups([...spot.board, card], subset) });
  }
  const lines: string[][] = [];
  const playableLines: string[][] = [];
  const choices: Choice[] = [];
  const scratch: { next: Float64Array; children: Float64Array[] }[] = [];
  const vector = () => new Float64Array(width);
  let cells = 0;
  function compile(t: TreeNode, match: Matchups, depth: number, line: string[]): Node {
    if (t.kind === 'fold') return t;
    if (t.kind === 'showdown') {
      if (match !== turnMatch) return t;
      // Both players paid the same amount. The new half-pot already
      // includes that amount, so zero-sum payoffs need no conversion.
      const pot = 2 * t.amount,
        stack = spot.stack - (t.amount - spot.pot / 2);
      const next =
        stack > 0 ? buildTree({ ...spot, pot, stack, betSizes, raiseSizes, maxRaises }).root : t;
      lines.push(line);
      if (stack > 0) playableLines.push(line);
      return {
        kind: 'river',
        pot,
        branches: cards.map((c) => compile(next, c.match, depth, line)),
      };
    }
    const { player, actions } = t;
    const length = match.hands[player].length * actions.length;
    cells += length;
    // Three f64 arrays per information set. Keep large user menus from
    // exhausting a browser worker (192 MB for the training vectors).
    if (cells > 8_000_000 || choices.length >= 40_000) throw tooLarge();
    const n: Choice = {
      kind: 'decision',
      player,
      actions,
      children: [],
      policy: new Float64Array(length),
      regrets: new Float64Array(length),
      sums: new Float64Array(length),
    };
    choices.push(n);
    const layer = (scratch[depth] ??= { next: vector(), children: [] });
    while (layer.children.length < actions.length) layer.children.push(vector());
    n.children = t.children.map((child, i) =>
      compile(child, match, depth + 1, match === turnMatch ? [...line, actions[i]] : line),
    );
    return n;
  }
  const root = compile(buildTree(spot).root, turnMatch, 0, []);
  const riverReach = eachSeat(vector),
    riverOut = vector();
  function project(i: number, p: Seat, source: Float64Array, out: Float64Array) {
    const map = cards[i].index[p];
    for (let k = 0; k < map.length; k++) out[k] = source[map[k]];
  }
  function walk(
    node: Node,
    match: Matchups,
    p: Seat,
    own: Float64Array,
    opp: Float64Array,
    out: Float64Array,
    depth: number,
    mode: 'train' | 'best' | 'average',
  ) {
    const n = match.hands[p].length;
    if (node.kind === 'river') {
      out.fill(0, 0, n);
      const q = other(p);
      for (let c = 0; c < cards.length; c++) {
        const frame = cards[c];
        project(c, p, own, riverReach[p]);
        project(c, q, opp, riverReach[q]);
        walk(node.branches[c], frame.match, p, riverReach[p], riverReach[q], riverOut, depth, mode);
        const map = frame.index[p];
        for (let k = 0; k < map.length; k++) out[map[k]] += riverOut[k];
      }
      // Of 48 unseen public cards each compatible private deal excludes
      // four. At river-only nodes this common factor cancels in matching.
      for (let k = 0; k < n; k++) out[k] /= 44;
      return;
    }
    if (node.kind !== 'decision') {
      if (node.kind === 'fold') match.compatible(p, opp, out);
      else match.showdown(p, opp, out);
      const amount =
        node.kind === 'showdown' ? node.amount : node.folder === p ? -node.loss : node.loss;
      for (let k = 0; k < n; k++) out[k] *= amount;
      return;
    }
    const { policy, children, player } = node;
    const { next, children: values } = scratch[depth];
    const a = children.length;
    out.fill(mode === 'best' && p === player ? -Infinity : 0, 0, n);
    if (player !== p) {
      const m = match.hands[player].length;
      const v = values[0];
      for (let j = 0; j < a; j++) {
        for (let k = 0; k < m; k++) next[k] = opp[k] * policy[k * a + j];
        walk(children[j], match, p, own, next, v, depth + 1, mode);
        for (let k = 0; k < n; k++) out[k] += v[k];
      }
      return;
    }
    for (let j = 0; j < a; j++) {
      const v = values[j];
      for (let k = 0; k < n; k++) next[k] = own[k] * policy[k * a + j];
      walk(children[j], match, p, next, opp, v, depth + 1, mode);
      if (mode === 'best') {
        for (let k = 0; k < n; k++) out[k] = Math.max(out[k], v[k]);
      } else {
        for (let k = 0; k < n; k++) out[k] += policy[k * a + j] * v[k];
      }
    }
    if (mode === 'train')
      for (let j = 0; j < a; j++) {
        const v = values[j];
        for (let k = 0; k < n; k++) {
          const i = k * a + j;
          node.regrets[i] += v[k] - out[k];
          node.sums[i] += own[k] * policy[i];
        }
      }
  }
  const result = vector();
  function total(p: Seat, mode: 'average' | 'best') {
    walk(root, turnMatch, p, weights[p], weights[other(p)], result, 0, mode);
    return weights[p].reduce((s, w, k) => s + w * result[k], 0) / deals;
  }
  const floorEV: [number, number] = [0, 0];
  let gap = Infinity,
    completed = 0;
  for (let t = 1; t <= iterations; t++) {
    for (const node of choices) normalize(node, node.regrets);
    walk(root, turnMatch, 0, weights[0], weights[1], result, 0, 'train');
    for (const node of choices) if (node.player === 0) normalize(node, node.regrets);
    walk(root, turnMatch, 1, weights[1], weights[0], result, 0, 'train');
    // More heavily discount early iterations in these two-street games.
    // Preserve one fifth of negative regrets so a line can re-enter play.
    const pow = t ** (schedule === 'warm' && t <= 15 ? 1.25 : 1.5),
      positive = pow / (pow + 1),
      average = (t / (t + 1)) ** 3;
    for (const { regrets, sums } of choices) {
      for (let i = 0; i < regrets.length; i++) {
        regrets[i] *= regrets[i] > 0 ? positive : 0.2;
        sums[i] *= average;
      }
    }
    if (t === iterations || (target !== undefined && t % checkEvery === 0)) {
      completed = t;
      for (const node of choices) normalize(node, node.sums);
      const br0 = total(0, 'best'),
        br1 = total(1, 'best');
      floorEV[0] = spot.pot / 2 - br1;
      floorEV[1] = spot.pot / 2 - br0;
      gap = Math.max(0, (br0 + br1) / 2);
      if (target !== undefined && gap <= target) break;
    }
  }
  const value = total(0, 'average') + spot.pot / 2;

  function follow(line: readonly string[]) {
    let node: Node = root,
      match = turnMatch,
      pot = spot.pot,
      board = spot.board;
    let reach: Reach = eachSeat((p) => weights[p].slice());
    for (const step of line) {
      if (node.kind === 'river') {
        const id = cardId(step);
        const c = cards.findIndex((x) => x.card === id);
        if (c < 0) throw new Error('Invalid or blocked river card');
        match = cards[c].match;
        pot = node.pot;
        board = [...spot.board, id];
        reach = eachSeat((p) => {
          const v = new Float64Array(match.hands[p].length);
          project(c, p, reach[p], v);
          return v;
        });
        node = node.branches[c];
      } else if (node.kind === 'decision') {
        const j = node.actions.indexOf(step);
        if (j < 0)
          throw new Error('Unknown action ' + step + '. Choose ' + node.actions.join(', '));
        const mass = reach[node.player];
        for (let k = 0; k < mass.length; k++) mass[k] *= node.policy[k * node.actions.length + j];
        node = node.children[j];
      } else throw new Error('The line continues after the hand ended');
    }
    return { node, match, pot, board, reach };
  }

  function inspect(line: readonly string[] = []): TurnDecision {
    const { node, match, pot, board, reach } = follow(line);
    if (node.kind !== 'decision') throw new Error('This line does not end at a decision');
    const p = node.player,
      q = other(p);
    const mass = support(match, p, reach[q]);
    const fold = node.children.find((c) => c.kind === 'fold');
    const offset = fold ? fold.loss : pot / 2;
    const values = node.children.map((child) => {
      const out = vector();
      walk(
        child,
        match,
        p,
        reach[p],
        reach[q],
        out,
        line.length + (match === turnMatch ? 1 : 0),
        'average',
      );
      return out;
    });
    const a = node.actions.length;
    const rows: TurnDecision['rows'] = [];
    for (let k = 0; k < mass.length; k++) {
      const w = mass[k] * reach[p][k];
      if (!(w > 0)) continue;
      rows.push({
        hand: match.hands[p][k],
        mix: Array.from(node.policy.subarray(k * a, (k + 1) * a)),
        ev: values.map((v) => offset + v[k] / mass[k]),
        mass: w / (match === turnMatch ? 1 : 44),
      });
    }
    return { board, player: p, actions: node.actions, rows };
  }

  function runouts(line: readonly string[], seat?: Seat, hand?: Hand): TurnRunout[] {
    const { node, reach } = follow(line);
    if (node.kind !== 'river') throw new Error('Choose a turn path ending in check-back or call');
    if (seat !== undefined && hand) {
      const k = hands[seat].findIndex((h) => h.includes(hand[0]) && h.includes(hand[1]));
      if (k < 0 || hand[0] === hand[1]) throw new Error('The hand must be in the selected range');
      const w = reach[seat][k];
      reach[seat].fill(0);
      reach[seat][k] = w;
    } else if (seat !== undefined || hand) throw new Error('Supply both the seat and the hand');
    let sum = 0;
    const rows: TurnRunout[] = [];
    for (let c = 0; c < cards.length; c++) {
      const { card, match } = cards[c];
      for (const p of [0, 1] as const) project(c, p, reach[p], riverReach[p]);
      const mass = support(match, 0, riverReach[1]);
      let w = 0;
      for (let k = 0; k < mass.length; k++) w += mass[k] * riverReach[0][k];
      if (!(w > 0)) continue;
      walk(
        node.branches[c],
        match,
        0,
        riverReach[0],
        riverReach[1],
        riverOut,
        line.length,
        'average',
      );
      let value = 0;
      for (let k = 0; k < mass.length; k++) value += riverOut[k] * riverReach[0][k];
      sum += w;
      const oop = node.pot / 2 + value / w;
      rows.push({ card, probability: w, pot: node.pot, ev: [oop, node.pot - oop] });
    }
    for (const row of rows) row.probability /= sum;
    return rows;
  }
  return {
    spot,
    iterations: completed,
    decisionCount: choices.length,
    lines,
    playableLines,
    ev: [value, spot.pot - value],
    exploitability: gap,
    floorEV,
    inspect,
    runouts,
  };
}
