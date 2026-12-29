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
import { rangeFromText } from './ranges.js';
import { chanceGroups, recolor, suitSwaps, type Deal } from './symmetry.js';
import type { TurnDecision, TurnRunout } from './turn.js';

type Seat = 0 | 1;
type Pair<T> = [T, T];
type Menu = Pick<RiverSpot, 'betSizes' | 'raiseSizes' | 'maxRaises'>;
type Lines = { lines: string[][]; playableLines: string[][] };
export type FlopSpot = Omit<RiverSpot, 'addWagers'> & {
  /** Three public cards. Top-level betting sizes are relative to the flop pot. */
  board: number[];
  /** Each subsequent street uses its own starting pot and remaining stack. */
  turn: Menu;
  river: Menu;
};
type FlopOptions = Partial<StopCriteria> & {
  /** Disable to explicitly traverse all physical cards as a reference. */
  suitIsomorphism?: boolean;
  /** Track a second, faster-decaying profile and retain the stronger floor per seat. */
  averaging?: 'standard' | 'adaptive';
};
export type FlopConfig = Omit<FlopSpot, 'board' | 'ranges'> &
  FlopOptions & {
    board: string;
    oop: string;
    ip: string;
    iterations: number;
  };
export type FlopSolution = Lines & {
  spot: FlopSpot;
  iterations: number;
  decisionCount: number;
  /** Public decisions actually stored after suit-equivalent branch reuse. */
  storedDecisionCount: number;
  /** Chosen average discount exponent for OOP and IP. */
  averageExponents: Pair<number>;
  ev: Pair<number>;
  exploitability: number;
  /** Paths relative to the specified decision, excluding folds. Playable
   * paths have chips left for a later street. The default is the flop. */
  streetLines: (line?: readonly string[]) => Lines;
  /** Public state at any path. For a betting decision pot is the starting pot
   * on that street. At chance it includes both previous commitments. */
  describe: (line?: readonly string[]) => {
    kind: 'action' | 'chance' | 'fold' | 'showdown';
    board: number[];
    pot: number;
    next?: string[];
  };
  /** Action values exclude sunk commitments. Mass includes both ranges,
   * prior actions and the chance of the public cards on this path. */
  inspect: (line?: readonly string[]) => TurnDecision;
  /** One-card lookahead after a call or check-back. Include a turn card
   * and the turn actions to request rivers. A flop jam has no turn actions. */
  runouts: (line: readonly string[], seat?: Seat, hand?: Hand) => TurnRunout[];
};

export function solveFlopConfig(config: FlopConfig): FlopSolution {
  const {
    board: text,
    oop,
    ip,
    iterations,
    targetExploitability,
    checkEvery,
    suitIsomorphism,
    averaging,
    ...sizes
  } = config;
  const board = text.trim().split(/\s+/).map(cardId);
  return solveFlop(
    { ...sizes, board, ranges: [rangeFromText(oop, board), rangeFromText(ip, board)] },
    iterations,
    { targetExploitability, checkEvery, suitIsomorphism, averaging },
  );
}

const both = <T>(f: (seat: Seat) => T): Pair<T> => [f(0), f(1)];
const other = (seat: Seat): Seat => (seat === 0 ? 1 : 0);
const oversize = () =>
  new RangeError('Flop tree too large. Reduce the number of bet sizes, raises or hands.');

// One action tree is shared across boards. Offsets count hands and keep
// distinct policies for each inequivalent ordered public card history.
type Action = {
  kind: 'action';
  player: Seat;
  labels: string[];
  children: Node[];
  policy: Float64Array;
  regrets: Float64Array;
  sums: Float64Array;
  recent?: Float64Array;
  depth: number;
};
type Chance = { kind: 'chance'; amount: number; next: Node };
type Node = Action | Chance | Exclude<TreeNode, { kind: 'decision' }>;
type Reach = Pair<Float64Array>;
type Frame = {
  board: number[];
  index: Pair<Uint16Array>;
  deals: Deal[];
  orbit?: Pair<Uint16Array>;
  offset: Pair<number>;
  children: Frame[];
  match: Matchups;
  /** Direct terminal matrices for small ranges. */
  folds?: Pair<Int8Array>;
  wins?: Pair<Int8Array>;
};

function checkMenu(m: Menu) {
  // Bound the temporary single-street tree before constructing it.
  let width = m.betSizes[0].length + m.betSizes[1].length,
    count = 2;
  for (let level = 0; level <= m.maxRaises && width; level++) {
    count += width;
    if (count > 2000 || level > 64) throw oversize();
    width *= m.raiseSizes.length;
  }
}

// On narrow ranges a dot product is cheaper than a sorted sweep. The
// zero entries also remove conflicting hole-card pairs, including ties
// between hands sharing a blocker. Wider ranges use Matchups directly.
function payoffTables(match: Matchups) {
  function table(p: Seat, fold: boolean) {
    const q = other(p);
    const mine = match.hands[p],
      theirs = match.hands[q];
    const matrix = new Int8Array(mine.length * theirs.length);
    for (let k = 0; k < mine.length; k++) {
      const hand = mine[k];
      for (let j = 0; j < theirs.length; j++) {
        const [a, b] = theirs[j];
        if (!hand.includes(a) && !hand.includes(b))
          matrix[k * theirs.length + j] = fold
            ? 1
            : Math.sign(match.strength[p][k] - match.strength[q][j]);
      }
    }
    return matrix;
  }
  return { folds: both((p) => table(p, true)), wins: both((p) => table(p, false)) };
}

function frames(board: number[], hands: Pair<Hand[]>, swaps: number[][]) {
  const totals = Array.from({ length: 3 }, () => both(() => 0));
  const counts = [0, 0, 0],
    stored = [0, 0, 0];
  // Only showdown order and blocker data are invariant to swapping the
  // turn and river. Strategy offsets below remain ordered.
  const showdown = new Map<number, Frame>();
  function create(
    cards: number[],
    index: Pair<Uint16Array>,
    list: Pair<Hand[]>,
    deals: Deal[],
    copies: number,
  ): Frame {
    const street = cards.length - 3;
    const key =
      street === 2 ? Math.min(cards[3], cards[4]) * 52 + Math.max(cards[3], cards[4]) : -1;
    const twin = showdown.get(key);
    const match = twin?.match ?? new Matchups(cards, list);
    const offset = both((p) => totals[street][p]);
    const frame: Frame = {
      deals,
      board: cards,
      index,
      offset,
      children: [],
      match,
    };
    if (twin) {
      frame.folds = twin.folds;
      frame.wins = twin.wins;
    } else if (list[0].length * list[1].length <= 256) Object.assign(frame, payoffTables(match));
    counts[street] += copies;
    stored[street]++;
    totals[street][0] += list[0].length;
    totals[street][1] += list[1].length;
    if (street === 2) {
      if (!twin) showdown.set(key, frame);
      return frame;
    }
    // The previously dealt turn must stay fixed when grouping rivers.
    const allowed = street === 0 ? swaps : swaps.filter((s) => recolor(cards[3], s) === cards[3]);
    const { groups, orbit } = chanceGroups(cards, list, allowed);
    frame.orbit = orbit;
    for (const group of groups) {
      const { card, index } = group[0];
      const subset = both((p) => Array.from(index[p], (k) => list[p][k]));
      frame.children.push(create([...cards, card], index, subset, group, copies * group.length));
    }
    return frame;
  }
  const root = create(
    board,
    both((p) => Uint16Array.from(hands[p], (_, k) => k)),
    hands,
    [],
    1,
  );
  return { root, totals, counts, stored };
}

function project(child: Deal, reach: Reach, dest: Reach) {
  for (let p = 0; p < 2; p++) {
    const idx = child.index[p];
    for (let k = 0; k < idx.length; k++) dest[p][k] = reach[p][idx[k]];
  }
}

// Report denominators use direct sums of positive compatible reach. This
// avoids phantom runouts from inclusion-exclusion roundoff in thin ranges.
function support(frame: Frame, p: Seat, reach: Reach) {
  const q = other(p),
    opp = frame.match.hands[q];
  return frame.match.hands[p].map((hand) => {
    let mass = 0;
    for (let j = 0; j < opp.length; j++) {
      const [a, b] = opp[j];
      if (!hand.includes(a) && !hand.includes(b)) mass += reach[q][j];
    }
    return mass;
  });
}

/** Alternating discounted CFR on an exact public chance tree. Each private
 * deal has 45 possible turns and 44 possible rivers. Future cards are summed
 * out before applying regret matching or choosing a best response. */
export function solveFlop(
  spot: FlopSpot,
  iterations: number,
  options: FlopOptions = {},
): FlopSolution {
  const { targetExploitability: target, checkEvery = 25 } = options;
  if (target !== undefined && (!Number.isFinite(target) || target < 0))
    throw new RangeError('Invalid exploitability target');
  if (!Number.isSafeInteger(checkEvery) || checkEvery < 1)
    throw new RangeError('Invalid check interval');
  const { averaging = 'standard' } = options;
  if (averaging !== 'standard' && averaging !== 'adaptive')
    throw new RangeError('averaging must be standard or adaptive');
  const adaptive = averaging === 'adaptive';
  const menus = [spot, spot.turn, spot.river];
  for (const menu of menus) {
    if (!menu) throw new RangeError('Supply separate flop, turn and river menus.');
    const { betSizes, raiseSizes, maxRaises } = menu;
    validateSpot({ ...spot, betSizes, raiseSizes, maxRaises }, iterations, 3);
    checkMenu(menu);
  }
  const hands = both((p) => spot.ranges[p].map((r) => r.hand));
  const weights = both((p) => Float64Array.from(spot.ranges[p], (r) => r.weight));
  const width = Math.max(hands[0].length, hands[1].length);
  const vector = () => new Float64Array(width);
  const scratch: { reach: Reach; children: Float64Array[] }[] = [];
  const chance = Array.from({ length: 2 }, () => ({ reach: both(vector), out: vector() }));
  const {
    root: flop,
    totals,
    counts,
    stored,
  } = frames(spot.board, hands, options.suitIsomorphism === false ? [] : suitSwaps(spot));
  const deals = support(flop, 0, weights).reduce((s, m, k) => s + m * weights[0][k], 0);
  if (!(deals > 0 && Number.isFinite(deals)))
    throw new RangeError('Range weights outside numerical precision');

  let cells = 0,
    decisionCount = 0,
    storedDecisionCount = 0;
  const actions: Action[] = [];
  function compile(t: TreeNode, street: number, depth: number): Node {
    if (t.kind === 'fold') return t;
    if (t.kind === 'showdown') {
      if (street === 2) return t;
      const pot = 2 * t.amount;
      const stack = spot.stack - (t.amount - spot.pot / 2);
      // Even after an all-in, deal both remaining cards for terminal
      // utilities and conditional reports. Never add another action then.
      const after = stack > 0 ? buildTree({ ...spot, ...menus[street + 1], pot, stack }).root : t;
      return { kind: 'chance', amount: t.amount, next: compile(after, street + 1, depth) };
    }
    const a = t.actions.length,
      player = t.player;
    // A forced check needs no policy storage.
    const length = a === 1 ? 0 : totals[street][player] * a;
    decisionCount += counts[street];
    storedDecisionCount += stored[street];
    cells += length;
    // Keep the 192 MB strategy-storage ceiling when tracking a fourth table.
    if (cells > (adaptive ? 6_000_000 : 8_000_000) || decisionCount > 1_000_000) throw oversize();
    const n: Action = {
      kind: 'action',
      player,
      labels: t.actions,
      children: [],
      depth,
      policy: new Float64Array(length).fill(1 / a),
      regrets: new Float64Array(length),
      sums: new Float64Array(length),
      recent: adaptive ? new Float64Array(length) : undefined,
    };
    actions.push(n);
    const layer = (scratch[depth] ??= { reach: both(vector), children: [] });
    while (layer.children.length < a) layer.children.push(vector());
    n.children = t.children.map((c) => compile(c, street, depth + 1));
    return n;
  }
  const root = compile(buildTree(spot).root, 0, 0);
  let positive = 1,
    average = 1,
    recentDiscount = 1;
  function walk(
    node: Node,
    frame: Frame,
    p: Seat,
    reach: Reach,
    out: Float64Array,
    mode: 'train' | 'best' | 'average' | 'conditional',
  ) {
    const q = other(p);
    const n = frame.index[p].length,
      m = frame.index[q].length;
    if (node.kind === 'chance') {
      const street = frame.board.length - 3;
      const child = chance[street];
      out.fill(0, 0, n);
      for (let c = 0; c < frame.children.length; c++) {
        const next = frame.children[c];
        for (let d = 0; d < next.deals.length; d++) {
          const deal = next.deals[d],
            map = deal.index[p];
          // A report conditioned on one private hand breaks suit symmetry.
          // Replay every physical card then, still using the stored policy.
          if (d === 0 || mode === 'conditional') {
            project(deal, reach, child.reach);
            walk(node.next, next, p, child.reach, child.out, mode);
          }
          for (let k = 0; k < map.length; k++) out[map[k]] += child.out[k];
        }
      }
      // Conditional on any private pair the denominators are constant.
      // At decision nodes beneath chance this same factor cancels.
      for (let k = 0; k < n; k++) out[k] /= 45 - street;
      return;
    }
    if (node.kind !== 'action') {
      const fold = node.kind === 'fold';
      const matrix = (fold ? frame.folds : frame.wins)?.[p];
      const amount = fold ? (node.folder === p ? -node.loss : node.loss) : node.amount;
      const opp = reach[q];
      if (matrix) {
        let pos = 0;
        for (let k = 0; k < n; k++) {
          let sum = 0;
          for (let j = 0; j < m; j++) sum += matrix[pos++] * opp[j];
          out[k] = sum * amount;
        }
      } else {
        if (fold) frame.match.compatible(p, opp, out);
        else frame.match.showdown(p, opp, out);
        for (let k = 0; k < n; k++) out[k] *= amount;
      }
      return;
    }
    const { children, policy, player } = node;
    const a = children.length;
    if (a === 1) {
      walk(children[0], frame, p, reach, out, mode);
      return;
    }
    const layer = scratch[node.depth];
    const next = layer.reach;
    const values = layer.children;
    const start = frame.offset[player] * a;
    // Scratch vectors have one owner per depth. Pass the unmodified seat
    // through by copying it once for all actions at this node.
    const unchanged = other(player);
    for (let k = 0; k < frame.index[unchanged].length; k++)
      next[unchanged][k] = reach[unchanged][k];
    out.fill(mode === 'best' && player === p ? -Infinity : 0, 0, n);
    if (player === q) {
      const v = values[0];
      for (let j = 0; j < a; j++) {
        for (let k = 0; k < m; k++) next[q][k] = reach[q][k] * policy[start + k * a + j];
        walk(children[j], frame, p, next, v, mode);
        for (let k = 0; k < n; k++) out[k] += v[k];
      }
      return;
    }
    for (let j = 0; j < a; j++) {
      const v = values[j];
      for (let k = 0; k < n; k++) next[p][k] = reach[p][k] * policy[start + k * a + j];
      walk(children[j], frame, p, next, v, mode);
      if (mode === 'best') {
        for (let k = 0; k < n; k++) out[k] = Math.max(out[k], v[k]);
      } else {
        for (let k = 0; k < n; k++) out[k] += policy[start + k * a + j] * v[k];
      }
    }
    if (mode !== 'train') return;
    // Each public history visits this range exactly once per player pass.
    // Set the updated strategy in place for the other player's traversal.
    const { regrets, sums, recent } = node;
    const orbit = frame.orbit?.[p];
    for (let k = 0; k < n; k++) {
      const base = start + k * a;
      if (orbit && orbit[k] !== k) {
        // The canonical hand was updated earlier in this loop.
        const source = start + orbit[k] * a;
        for (let j = 0; j < a; j++) {
          regrets[base + j] = regrets[source + j];
          sums[base + j] = sums[source + j];
          if (recent) recent[base + j] = recent[source + j];
          policy[base + j] = policy[source + j];
        }
        continue;
      }
      let sum = 0;
      for (let j = 0; j < a; j++) {
        const i = base + j;
        // Equivalent sums can differ in their final bits. A tiny positive
        // regret on an exact tie would spuriously pick a pure policy.
        const delta = values[j][k] - out[k];
        const roundoff = 256 * Number.EPSILON * Math.max(Math.abs(values[j][k]), Math.abs(out[k]));
        const r = regrets[i] + (Math.abs(delta) <= roundoff ? 0 : delta);
        regrets[i] = r * (r > 0 ? positive : 0.2);
        const mass = reach[p][k] * policy[i];
        sums[i] = (sums[i] + mass) * average;
        if (recent) recent[i] = (recent[i] + mass) * recentDiscount;
        sum += Math.max(regrets[i], 0);
      }
      for (let i = base; i < base + a; i++)
        policy[i] = sum > 0 ? Math.max(regrets[i], 0) / sum : 1 / a;
    }
  }

  function normalize(source: 'regrets' | 'sums' | 'recent', seat?: Seat) {
    for (const node of actions) {
      if (seat !== undefined && node.player !== seat) continue;
      const arr = node[source]!,
        a = node.labels.length;
      for (let k = 0; k < arr.length; k += a) {
        let sum = 0;
        for (let i = k; i < k + a; i++) sum += Math.max(arr[i], 0);
        for (let i = k; i < k + a; i++)
          node.policy[i] = sum > 0 ? Math.max(arr[i], 0) / sum : 1 / a;
      }
    }
  }
  const value = vector();
  function payoff(p: Seat, mode: 'best' | 'average') {
    walk(root, flop, p, weights, value, mode);
    return weights[p].reduce((s, w, k) => s + w * value[k], 0) / deals;
  }
  const averageExponents: Pair<number> = [3, 3];
  let gap = Infinity,
    completed = 0;
  for (let t = 1; t <= iterations; t++) {
    const pow = t ** 1.5;
    positive = pow / (pow + 1);
    average = (t / (t + 1)) ** 3;
    if (adaptive) recentDiscount = (t / (t + 1)) ** 8;
    walk(root, flop, 0, weights, value, 'train');
    walk(root, flop, 1, weights, value, 'train');
    if (t === iterations || (target !== undefined && t % checkEvery === 0)) {
      completed = t;
      normalize('sums');
      const best = both((p) => payoff(p, 'best'));
      if (adaptive) {
        normalize('recent');
        const alt = both((p) => payoff(p, 'best'));
        // BR(p) depends only on the other seat's profile. Compare the
        // two complete policies before changing any individual decisions.
        for (const p of [0, 1] as const) {
          const actor = other(p);
          if (alt[p] < best[p]) {
            best[p] = alt[p];
            averageExponents[actor] = 8;
          } else {
            normalize('sums', actor);
            averageExponents[actor] = 3;
          }
        }
      }
      gap = Math.max(0, (best[0] + best[1]) / 2);
      if (t === iterations || gap <= target!) break;
      normalize('regrets');
    }
  }
  const oop = spot.pot / 2 + payoff(0, 'average');
  // Training vectors can be collected once the average strategy is fixed.
  for (const n of actions) {
    n.sums = n.regrets = new Float64Array(0);
    n.recent = undefined;
  }

  function physical(frame: Frame, suits: number[]) {
    return frame.children
      .flatMap((child) =>
        child.deals.map((deal) => ({
          child,
          deal,
          card: recolor(deal.card, suits),
        })),
      )
      .sort((a, b) => a.card - b.card);
  }

  function findDeal(frame: Frame, suits: number[], card: number) {
    for (const child of frame.children)
      for (const deal of child.deals)
        if (recolor(deal.card, suits) === card) return { child, deal };
    throw new Error('Invalid or blocked public card');
  }

  function follow(line: readonly string[]) {
    let suits = [0, 1, 2, 3],
      origin = flop.index;
    const board = spot.board.slice();
    let node = root,
      frame = flop,
      reach = both((p) => weights[p].slice()),
      pot = spot.pot;
    for (const step of line) {
      if (node.kind === 'chance') {
        const card = cardId(step);
        const { child, deal } = findDeal(frame, suits, card);
        board.push(card);
        suits = deal.suits.map((s) => suits[s]);
        origin = both((p) => Uint16Array.from(deal.index[p], (k) => origin[p][k]));
        const next = both((p) => new Float64Array(child.index[p].length));
        project(deal, reach, next);
        frame = child;
        pot = node.amount * 2;
        reach = next;
        node = node.next;
      } else if (node.kind === 'action') {
        const j = node.labels.indexOf(step);
        if (j < 0) throw new Error('Unknown action ' + step + '. Choose ' + node.labels.join(', '));
        const mass = reach[node.player],
          a = node.labels.length;
        const base = frame.offset[node.player] * a;
        if (a > 1) for (let k = 0; k < mass.length; k++) mass[k] *= node.policy[base + k * a + j];
        node = node.children[j];
      } else throw new Error('The path continues after a terminal action');
    }
    return { node, frame, reach, pot, board, origin, suits };
  }
  function describe(line: readonly string[] = []) {
    const { node, board, pot } = follow(line);
    const state = { kind: node.kind, board, pot };
    if (node.kind === 'chance') return { ...state, pot: 2 * node.amount, next: [node.next.kind] };
    if (node.kind === 'action') return { ...state, next: node.children.map((child) => child.kind) };
    if (node.kind === 'showdown') return { ...state, pot: 2 * node.amount };
    return state;
  }
  function streetLines(line: readonly string[] = []): Lines {
    const { node } = follow(line);
    if (node.kind !== 'action') throw new Error('Choose a betting decision');
    const paths: Lines = { lines: [], playableLines: [] };
    function visit(n: Node, path: string[]) {
      if (n.kind === 'action') n.children.forEach((c, i) => visit(c, [...path, n.labels[i]]));
      else if (n.kind !== 'fold') {
        paths.lines.push(path);
        if (n.kind === 'chance' && n.next.kind === 'action') paths.playableLines.push(path);
      }
    }
    visit(node, []);
    return paths;
  }
  function inspect(line: readonly string[] = []): TurnDecision {
    const { frame, reach, pot, node, origin, board } = follow(line);
    if (node.kind !== 'action') throw new Error('This line does not end at a decision');
    const p = node.player;
    const mass = support(frame, p, reach);
    const fold = node.children.find((c) => c.kind === 'fold');
    const offset = fold ? fold.loss : pot / 2;
    const values = node.children.map((c) => {
      const v = vector();
      walk(c, frame, p, reach, v, 'average');
      return v;
    });
    const rows: TurnDecision['rows'] = [];
    const a = node.labels.length;
    const prior = [1, 45, 45 * 44][frame.board.length - 3];
    const order = Array.from(origin[p].keys()).sort((a, b) => origin[p][a] - origin[p][b]);
    for (const k of order) {
      const w = mass[k] * reach[p][k];
      if (!(w > 0)) continue;
      const base = (frame.offset[p] + k) * a;
      rows.push({
        hand: hands[p][origin[p][k]],
        mix: a === 1 ? [1] : Array.from(node.policy.subarray(base, base + a)),
        ev: values.map((v) => offset + v[k] / mass[k]),
        mass: w / prior,
      });
    }
    return { board, player: p, actions: node.labels, rows };
  }
  function runouts(line: readonly string[], seat?: Seat, hand?: Hand): TurnRunout[] {
    const { node, frame, reach, origin, suits } = follow(line);
    if (node.kind !== 'chance')
      throw new Error('Choose a path immediately before a turn or river card');
    if (seat !== undefined && hand) {
      if (seat !== 0 && seat !== 1) throw new Error('Invalid seat');
      const k = origin[seat].findIndex(
        (i) => hands[seat][i].includes(hand[0]) && hands[seat][i].includes(hand[1]),
      );
      if (k < 0 || hand[0] === hand[1]) throw new Error('Expected a hand in the selected range');
      const w = reach[seat][k];
      reach[seat].fill(0);
      reach[seat][k] = w;
    } else if (seat !== undefined || hand) throw new Error('Supply both seat and hand');
    const pot = 2 * node.amount;
    const next = both(vector),
      v = vector(),
      rows: TurnRunout[] = [];
    let sum = 0;
    for (const { child, deal, card } of physical(frame, suits)) {
      project(deal, reach, next);
      const mass = support(child, 0, next);
      const w = mass.reduce((s, x, k) => s + x * next[0][k], 0);
      if (!(w > 0)) continue;
      walk(node.next, child, 0, next, v, hand ? 'conditional' : 'average');
      const oop = pot / 2 + mass.reduce((s, _, k) => s + v[k] * next[0][k], 0) / w;
      rows.push({ card, probability: w, pot, ev: [oop, pot - oop] });
      sum += w;
    }
    for (const row of rows) row.probability /= sum;
    return rows;
  }
  return {
    spot,
    decisionCount,
    storedDecisionCount,
    averageExponents,
    iterations: completed,
    exploitability: gap,
    ev: [oop, spot.pot - oop],
    ...streetLines(),
    describe,
    streetLines,
    inspect,
    runouts,
  };
}
