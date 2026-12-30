// A heads-up no-limit hold'em river solver.
// Same algorithm as kuhn.ts. What changes: a "card" becomes a list of two-card hands, each
// reach probability becomes an array with one entry per hand, and showdowns need a real hand
// evaluator with card removal.
//
// Payoffs are zero-sum and measured from the start of the river: each player is treated as
// owning half of the starting pot, so the winner gains pot/2 plus what the loser put in.
import { riverClock, type RiverTiming } from './riverClock.js';
export { RiverTimeoutError, type RiverTiming } from './riverClock.js';

export type Hand = [number, number];
export type WeightedHand = { hand: Hand; weight: number };
export type RiverWager = { line: string[]; total: number };

export type RiverSpot = {
  /** Five card ids, 0 to 51, as produced by cardId in shared/analyzer. */
  board: number[];
  /** ranges[0] acts first (out of position). ranges[1] acts second. */
  ranges: [WeightedHand[], WeightedHand[]];
  pot: number;
  /** Chips each player has left behind. */
  stack: number;
  /** Bet sizes as fractions of the pot, for each player, when no bet has been made. */
  betSizes: [number[], number[]];
  /** Raise sizes as fractions of the pot after calling. */
  raiseSizes: number[];
  maxRaises: number;
  /** Additional chip totals at specific decision paths, in insertion order. River only. */
  addWagers?: RiverWager[];
};

export type TreeNode =
  | { kind: 'fold'; folder: 0 | 1; loss: number }
  | { kind: 'showdown'; amount: number }
  | { kind: 'decision'; id: number; player: 0 | 1; actions: string[]; children: TreeNode[] };
export type DecisionNode = Extract<TreeNode, { kind: 'decision' }>;

const handKey = ([a, b]: Hand) => (a < b ? a * 52 + b : b * 52 + a);
const validCard = (id: number) => Number.isInteger(id) && id >= 0 && id < 52;
const positive = (n: number) => Number.isFinite(n) && n > 0;

export function validateSpot(spot: RiverSpot, iterations: number, boardLength: 3 | 4 | 5 = 5) {
  const { board, ranges, pot, stack, betSizes, raiseSizes, maxRaises } = spot;
  if (!Number.isSafeInteger(iterations) || iterations < 1)
    throw new RangeError('Iterations must be a positive integer');
  if (!positive(pot) || !positive(stack) || !Number.isFinite(pot + 2 * stack))
    throw new RangeError('Pot and stack must be positive finite amounts');
  if (!Number.isSafeInteger(maxRaises) || maxRaises < 0)
    throw new RangeError('maxRaises must be a nonnegative integer');
  if (betSizes.length !== 2 || ![...betSizes, raiseSizes].every((sizes) => sizes.every(positive)))
    throw new RangeError('Bet and raise sizes must be positive finite fractions of the pot');
  const dead = new Set(board);
  if (board.length !== boardLength || dead.size !== boardLength || !board.every(validCard))
    throw new RangeError(
      `The board must contain ${boardLength === 5 ? 'five' : boardLength === 4 ? 'four' : 'three'} distinct cards with IDs 0–51`,
    );
  if (ranges.length !== 2) throw new RangeError('Two ranges are required');
  for (const range of ranges) {
    const seen = new Set<number>();
    let mass = 0;
    for (const { hand, weight } of range) {
      if (
        hand.length !== 2 ||
        hand[0] === hand[1] ||
        !hand.every((card) => validCard(card) && !dead.has(card))
      )
        throw new RangeError('Each hand needs two distinct cards outside the board');
      if (seen.has(handKey(hand))) throw new RangeError('Duplicate hand in range');
      seen.add(handKey(hand));
      if (!Number.isFinite(weight) || weight < 0)
        throw new RangeError('Weights must be finite and nonnegative');
      mass += weight;
    }
    if (!positive(mass)) throw new RangeError('Each range needs positive finite total weight');
  }
  // Do this in card space. Inclusion-exclusion on floating-point weights can leave a tiny
  // residual even when every possible deal is blocked.
  if (
    !ranges[0].some(
      ({ hand, weight }) =>
        weight > 0 &&
        ranges[1].some(
          (opp) => opp.weight > 0 && !hand.includes(opp.hand[0]) && !hand.includes(opp.hand[1]),
        ),
    )
  )
    throw new RangeError('No compatible pair of positive-weight hands');
}

export { rangeFromText } from './ranges.js';

/** The betting tree for the chosen bet sizes. This menu is the abstraction: change it and the answer changes. */
export function buildTree(spot: RiverSpot): { root: DecisionNode; decisions: DecisionNode[] } {
  const decisions: DecisionNode[] = [];
  const half = spot.pot / 2;
  const decision = (player: 0 | 1): DecisionNode => {
    const node: DecisionNode = {
      kind: 'decision',
      id: decisions.length,
      player,
      actions: [],
      children: [],
    };
    decisions.push(node);
    return node;
  };
  // `player` faces a bet: the opponent has put in `owed`, the player has put in `paid`.
  const facingBet = (player: 0 | 1, paid: number, owed: number, raises: number): DecisionNode => {
    const node = decision(player);
    node.actions.push('fold');
    node.children.push({ kind: 'fold', folder: player, loss: half + paid });
    node.actions.push('call');
    node.children.push({ kind: 'showdown', amount: half + owed });
    if (raises < spot.maxRaises && owed < spot.stack) {
      const made = new Set<number>();
      for (const size of spot.raiseSizes) {
        // A full raise must repeat at least the previous increment.
        // A short raise is legal only when it puts the player all in.
        const requested = Math.round(owed + size * (spot.pot + 2 * owed));
        const total = Math.min(Math.max(requested, owed + (owed - paid)), spot.stack);
        if (total <= owed || made.has(total)) continue;
        made.add(total);
        node.actions.push(`raise to ${total}`);
        node.children.push(facingBet((1 - player) as 0 | 1, owed, total, raises + 1));
      }
    }
    return node;
  };
  const open = (player: 0 | 1): DecisionNode => {
    const node = decision(player);
    node.actions.push('check');
    node.children.push(player === 0 ? open(1) : { kind: 'showdown', amount: half });
    const made = new Set<number>();
    for (const size of spot.betSizes[player]) {
      const bet = Math.min(Math.round(size * spot.pot), spot.stack);
      if (bet <= 0 || made.has(bet)) continue;
      made.add(bet);
      node.actions.push(`bet ${bet}`);
      node.children.push(facingBet((1 - player) as 0 | 1, 0, bet, 0));
    }
    return node;
  };
  const root = open(0);
  if (spot.addWagers !== undefined) {
    if (spot.board.length !== 5 || !Array.isArray(spot.addWagers))
      throw new RangeError('addWagers requires a river board and an array of wagers');
    // Append to one public decision. Existing node ids and sibling menus stay unchanged.
    for (const { line, total } of spot.addWagers) {
      if (!Number.isSafeInteger(total) || total <= 0 || total > spot.stack)
        throw new RangeError('Wager total must be a positive integer within the effective stack');
      if (!Array.isArray(line)) throw new RangeError('Use an array of action names for line');
      let node = root,
        paid = 0,
        owed = 0,
        raises = 0;
      for (const action of line) {
        const child: TreeNode | undefined = node.children[node.actions.indexOf(action)];
        if (!child || child.kind !== 'decision')
          throw new RangeError('Invalid wager line at ' + action + '. Choose a nonterminal action');
        if (action !== 'check') {
          if (owed > 0) raises++;
          paid = owed;
          owed = Number(action.split(' ').at(-1));
        }
        node = child;
      }
      if (owed > 0) {
        if (raises >= spot.maxRaises) throw new RangeError('Raise cap reached');
        if (total <= owed || (total < owed + (owed - paid) && total !== spot.stack))
          throw new RangeError('Raise must be a full raise or a short all-in above the last bet');
        raises++;
      }
      const label = (owed > 0 ? 'raise to ' : 'bet ') + total;
      if (node.actions.includes(label)) continue;
      node.actions.push(label);
      node.children.push(facingBet(node.player === 0 ? 1 : 0, owed, total, raises));
    }
  }
  return { root, decisions };
}

// Many private hands share a board. Compile its rank multiplicities once and
// add both private cards using the four rank masks. A board with up
// to five cards can have only one suit that could make a flush by showdown.
function boardRanker(board: number[]) {
  let singles = 0,
    doubles = 0,
    triples = 0,
    quads = 0,
    flushSuit = -1;
  const suits = [0, 0, 0, 0],
    counts = [0, 0, 0, 0];
  for (const id of board) {
    const bit = 1 << (id >> 2),
      suit = id & 3;
    quads |= triples & bit;
    triples |= doubles & bit;
    doubles |= singles & bit;
    singles |= bit;
    suits[suit] |= bit;
    if (++counts[suit] >= 3) flushSuit = suit;
  }
  const needed = flushSuit < 0 ? 3 : 5 - counts[flushSuit];
  const flushBoard = flushSuit < 0 ? 0 : suits[flushSuit];
  return (a: number, b: number) => {
    const x = 1 << (a >> 2),
      y = 1 << (b >> 2);
    const all = singles | x | y;
    const two = doubles | (singles & (x | y)) | (x & y);
    const three = triples | (doubles & (x | y)) | (singles & x & y);
    const four = quads | (triples & (x | y)) | (doubles & x & y);
    // Flush and full house/quads cannot coexist in at most seven cards.
    if (needed <= 2) {
      const matchA = (a & 3) === flushSuit,
        matchB = (b & 3) === flushSuit;
      if (+matchA + +matchB >= needed) {
        const flush = flushBoard | (matchA ? x : 0) | (matchB ? y : 0);
        const high = straight(flush);
        return high >= 0 ? (8 << 20) | (high << 16) : (5 << 20) | kickers(flush, 5);
      }
    }
    if (four) return (7 << 20) | (highest(four) << 16) | (highest(all ^ four) << 12);
    if (three) {
      const trip = highest(three),
        second = two & ~(1 << trip);
      if (second) return (6 << 20) | (trip << 16) | (highest(second) << 12);
    }
    const high = straight(all);
    if (high >= 0) return (4 << 20) | (high << 16);
    if (three) return (3 << 20) | (highest(three) << 16) | (kickers(all ^ three, 2) >>> 4);
    if (two) {
      const pair = highest(two),
        other = two ^ (1 << pair);
      if (other) {
        const lo = highest(other);
        return (
          (2 << 20) | (pair << 16) | (lo << 12) | (highest(all ^ (1 << pair) ^ (1 << lo)) << 8)
        );
      }
      return (1 << 20) | (pair << 16) | (kickers(all ^ two, 3) >>> 4);
    }
    return kickers(all, 5);
  };
}
function highest(bits: number) {
  return 31 - Math.clz32(bits);
}
function kickers(bits: number, n: number) {
  let value = 0;
  for (let i = 0; i < n; i++) {
    const rank = highest(bits);
    value |= rank << (16 - i * 4);
    bits ^= 1 << rank;
  }
  return value;
}
function straight(bits: number) {
  const consecutive = bits & (bits << 1);
  const runs = consecutive & (consecutive << 2) & (bits << 4);
  return runs ? highest(runs) : (bits & 0x100f) === 0x100f ? 3 : -1;
}

type SortedHands = {
  // One load per combo. Bits 12+ hold the original row, 6–11 and 0–5 the card ids.
  packed: Uint32Array;
  weakerEnd: Uint16Array;
  strongerStart: Uint16Array;
};

/**
 * Showdown and fold arithmetic for one player against the other's reach array.
 * "Compatible" means the two hands share no card, so they can both be dealt.
 */
export class Matchups {
  readonly hands: [Hand[], Hand[]];
  readonly strength: [Float64Array, Float64Array];
  // Card columns and cut points in hand-strength order. Each showdown uses
  // identical orderings. Only the reach vector changes between iterations.
  readonly sorted: [SortedHands, SortedHands];
  private readonly cards: [Uint8Array, Uint8Array];
  readonly same: [Int32Array, Int32Array];
  private readonly byCard = new Float64Array(52);

  constructor(board: number[], hands: [Hand[], Hand[]]) {
    this.hands = hands;
    this.cards = [new Uint8Array(2 * hands[0].length), new Uint8Array(2 * hands[1].length)];
    this.strength = [new Float64Array(hands[0].length), new Float64Array(hands[1].length)];
    this.same = [new Int32Array(hands[0].length), new Int32Array(hands[1].length)];
    // The direct index stores row+1 so that zero means no identical combo.
    const positions = new Uint16Array(52 * 52);
    const score = boardRanker(board);
    const order = (p: 0 | 1) => {
      const list = hands[p],
        cards = this.cards[p],
        strength = this.strength[p],
        twin = this.same[p];
      // The low eleven bits fit all 1,326 private combinations. Sorting the
      // decorated scores numerically preserves the original order of ties.
      const keys = new Float64Array(list.length);
      for (let i = 0; i < list.length; i++) {
        const h = list[i],
          a = h[0],
          b = h[1];
        cards[2 * i] = a;
        cards[2 * i + 1] = b;
        const key = handKey(h);
        const match = p === 0 ? -1 : positions[key] - 1;
        if (p === 0) positions[key] = i + 1;
        else twin[i] = match;
        strength[i] = match < 0 ? score(a, b) : this.strength[0][match];
        keys[i] = strength[i] * 2048 + i;
      }
      keys.sort();
      const rows = new Uint16Array(list.length);
      for (let i = 0; i < list.length; i++) rows[i] = keys[i] & 2047;
      return rows;
    };
    const indices = [order(0), order(1)];
    positions.fill(0);
    for (let i = 0; i < hands[1].length; i++) positions[handKey(hands[1][i])] = i + 1;
    for (let i = 0; i < hands[0].length; i++) this.same[0][i] = positions[handKey(hands[0][i])] - 1;
    const sorted = (p: 0 | 1): SortedHands => {
      const own = indices[p],
        opp = indices[1 - p],
        other = this.strength[1 - p];
      const packed = new Uint32Array(own.length);
      const weakerEnd = new Uint16Array(own.length),
        strongerStart = new Uint16Array(own.length);
      let lo = 0,
        hi = 0;
      for (let k = 0; k < own.length; k++) {
        const i = own[k],
          rank = this.strength[p][i];
        const [a, b] = hands[p][i];
        packed[k] = (i << 12) | (a << 6) | b;
        while (lo < opp.length && other[opp[lo]] < rank) lo++;
        while (hi < opp.length && other[opp[hi]] <= rank) hi++;
        weakerEnd[k] = lo;
        strongerStart[k] = hi;
      }
      return { packed, weakerEnd, strongerStart };
    };
    this.sorted = [sorted(0), sorted(1)];
  }

  /** For each of player u's hands: the opponent's total reach over hands that can be dealt with it. */
  compatible(
    u: 0 | 1,
    reachOpp: Float64Array,
    out: Float64Array = new Float64Array(this.hands[u].length),
  ): Float64Array {
    const opp = this.cards[1 - u];
    const byCard = this.byCard.fill(0);
    let total = 0;
    for (let j = 0; j < opp.length; j += 2) {
      const w = reachOpp[j >> 1];
      total += w;
      byCard[opp[j]] += w;
      byCard[opp[j + 1]] += w;
    }
    const mine = this.cards[u],
      same = this.same[u];
    for (let k = 0; k < same.length; k++) {
      // The identical hand was removed twice, so add it back.
      const twin = same[k];
      out[k] =
        total - byCard[mine[2 * k]] - byCard[mine[2 * k + 1]] + (twin >= 0 ? reachOpp[twin] : 0);
    }
    return out;
  }

  /**
   * For each of player u's hands: reach of compatible opposing hands it beats, minus reach of those
   * it loses to. Two linear sweeps replace comparing every pair of hands.
   */
  showdown(
    u: 0 | 1,
    reachOpp: Float64Array,
    out: Float64Array = new Float64Array(this.hands[u].length),
  ): Float64Array {
    const { packed: own, weakerEnd, strongerStart } = this.sorted[u];
    const opp = this.sorted[1 - u].packed;
    const byCard = this.byCard.fill(0);
    // Accumulate strictly weaker opponent hands in ascending rank order.
    let total = 0,
      j = 0;
    for (let k = 0; k < own.length; k++) {
      const end = weakerEnd[k];
      for (; j < end; j++) {
        const hand = opp[j],
          w = reachOpp[hand >>> 12];
        total += w;
        byCard[(hand >>> 6) & 63] += w;
        byCard[hand & 63] += w;
      }
      const hand = own[k];
      out[hand >>> 12] = total - byCard[(hand >>> 6) & 63] - byCard[hand & 63];
    }
    // Subtract strictly stronger hands. Equal strengths cancel on a split pot.
    byCard.fill(0);
    total = 0;
    j = opp.length - 1;
    for (let k = own.length - 1; k >= 0; k--) {
      const start = strongerStart[k];
      for (; j >= start; j--) {
        const hand = opp[j],
          w = reachOpp[hand >>> 12];
        total += w;
        byCard[(hand >>> 6) & 63] += w;
        byCard[hand & 63] += w;
      }
      const hand = own[k];
      out[hand >>> 12] -= total - byCard[(hand >>> 6) & 63] - byCard[hand & 63];
    }
    return out;
  }

  /** The same result by comparing every pair. Slow and obviously correct: the reference for tests. */
  showdownSlow(u: 0 | 1, reachOpp: Float64Array): Float64Array {
    const o = 1 - u;
    const mine = this.hands[u];
    const theirs = this.hands[o];
    const out = new Float64Array(mine.length);
    for (let k = 0; k < mine.length; k++) {
      for (let j = 0; j < theirs.length; j++) {
        const [a, b] = mine[k];
        const [c, d] = theirs[j];
        if (a === c || a === d || b === c || b === d) continue;
        const diff = this.strength[u][k] - this.strength[o][j];
        if (diff > 0) out[k] += reachOpp[j];
        else if (diff < 0) out[k] -= reachOpp[j];
      }
    }
    return out;
  }
}

export type Solution = {
  spot: RiverSpot;
  root: DecisionNode;
  decisions: DecisionNode[];
  hands: [Hand[], Hand[]];
  /** Average strategy at a decision node: row k holds the action probabilities for hand k of the acting player. */
  strategy: (node: DecisionNode) => number[][];
  /** Each player's expected value in chips, measured as a share of the starting pot. They sum to the pot. */
  ev: [number, number];
  /** Chips per hand that a perfect opponent gains, averaged over the two players. */
  exploitability: number;
  /** Number of complete alternating updates performed, including any final partial checkpoint. */
  iterations: number;
  /** Refined, stable, predictive and tapered. Source of the returned strategy, which can precede iterations. */
  policyIteration?: number;
  /** Power exponents of the OOP and IP averages. A 6 includes a linear taper
   * towards the final update, using t^6 × (1 − t/(T+1)) at checkpoint T. */
  averageExponents: [number, number];
};

/** Value guaranteed to each seat against an exact best response in its tree. */
export type RiverResult = Solution & { floorEV: [number, number]; timingMs?: RiverTiming };

export type StopCriteria = {
  /** Absolute chips per deal in this tree, averaged over the two best responses. */
  targetExploitability: number;
  /** Check after this many complete iterations and at the budget limit. Defaults to 25. */
  checkEvery?: number;
};

export type SolveOptions = Partial<StopCriteria> & {
  /** Soft single-river clock. Includes setup and reserves time for scoring.
   * Check timingMs for overruns and catch RiverTimeoutError on a short solve. */
  timeBudgetMs?: number;
  /** If the clock (not a target or callback) stops training before this many
   * updates, throw rather than hand out a weak policy. Defaults to min(2, iterations).
   * Set to 1 to inspect an opening update even if clock setup exhausted the budget. */
  minIterations?: number;
  /** Weight by own reach and t^2 (standard), t^3 (cubic), or t^5 (recent).
   * Accelerated uses t^4, discounts at each seat update and reuses the resulting policy.
   * Refined uses the same fused update with alpha 1.4, negative retention 0.25 and t^5.
   * Predictive keeps a separate one-step regret forecast and weights by t^7.
   * Tapered also tests t^6 × (1 − t/(T+1)) for each seat on small trees.
   * Stable adds an equity-based first strategy and earlier best-response checks.
   * Balanced uses t^5 with a 1.35 positive regret exponent.
   * Adaptive compares t^2 and t^5 against a best response separately for each seat. */
  averaging?:
    | 'tapered'
    | 'predictive'
    | 'stable'
    | 'refined'
    | 'accelerated'
    | 'balanced'
    | 'standard'
    | 'adaptive'
    | 'cubic'
    | 'recent';
  /** Adaptive only. Permit this many extra chips of worst-case loss per seat
   * to prefer the more recent policy at the same training checkpoint. Default 0. */
  recencyBudget?: number;
};

// A second realization-plan accumulator costs at most 32 KiB. Count even-padded
// hand columns in all backends, so the chosen policy never depends on SIMD support.
export const taperCellLimit = 4096;

export function riverSchedule(options: SolveOptions = {}) {
  const { averaging = 'standard', recencyBudget = 0 } = options;
  if (
    ![
      'standard',
      'adaptive',
      'cubic',
      'recent',
      'balanced',
      'accelerated',
      'refined',
      'stable',
      'predictive',
      'tapered',
    ].includes(averaging)
  )
    throw new RangeError('Unknown averaging mode');
  const tapered = averaging === 'tapered';
  const predictive = averaging === 'predictive' || tapered;
  const stable = averaging === 'stable';
  const refined = stable || averaging === 'refined';
  const adaptive = averaging === 'adaptive';
  if (!Number.isFinite(recencyBudget) || recencyBudget < 0 || (!adaptive && recencyBudget !== 0))
    throw new RangeError('Use a finite nonnegative recencyBudget with adaptive averaging');
  return {
    adaptive,
    predictive,
    tapered,
    prediction: predictive ? 0.3 : 0,
    negativeRetention: predictive ? 0.95 : refined ? 0.25 : 0.5,
    accelerated: predictive || refined || averaging === 'accelerated',
    refined,
    stable,
    safeguard: predictive || refined,
    recencyBudget,
    alpha: refined ? 1.4 : averaging === 'balanced' ? 1.35 : 1.5,
    exponent: predictive
      ? 7
      : averaging === 'accelerated'
        ? 4
        : refined || averaging === 'balanced' || averaging === 'recent'
          ? 5
          : averaging === 'cubic'
            ? 3
            : 2,
  };
}

/** Keep the v1.2 schedule available for exact replays. */
export function guardIteration(t: number, stable: boolean) {
  const power = (n: number) => (n & (n - 1)) === 0;
  return stable ? t >= 64 && (power(t) || (t % 3 === 0 && power(t / 3))) : t >= 1024 && power(t);
}

/** With a target, iterations is a ceiling. Otherwise run exactly that many iterations. */
export function solveRiver(
  spot: RiverSpot,
  iterations: number,
  options?: SolveOptions,
): RiverResult {
  const clock = riverClock(options, iterations);
  validateSpot(spot, iterations);
  const { checkEvery = 25, targetExploitability: target } = options ?? {};
  const {
    adaptive,
    accelerated,
    safeguard,
    stable,
    predictive,
    tapered: allowTaper,
    prediction,
    negativeRetention,
    recencyBudget,
    exponent,
    alpha,
  } = riverSchedule(options);
  if (target !== undefined && (!Number.isFinite(target) || target < 0))
    throw new RangeError('targetExploitability must be finite and nonnegative');
  if (!Number.isSafeInteger(checkEvery) || checkEvery < 1)
    throw new RangeError('checkEvery must be a positive integer');
  const { root, decisions } = buildTree(spot);
  const hands: [Hand[], Hand[]] = [
    spot.ranges[0].map((w) => w.hand),
    spot.ranges[1].map((w) => w.hand),
  ];
  const tapered =
    allowTaper &&
    decisions.reduce((n, d) => n + ((hands[d.player].length + 1) & ~1) * d.actions.length, 0) <=
      taperCellLimit;
  const alternate = tapered ? 6 : 5;
  const weights = [
    Float64Array.from(spot.ranges[0], (w) => w.weight),
    Float64Array.from(spot.ranges[1], (w) => w.weight),
  ];
  const match = new Matchups(spot.board, hands);
  const deals = match
    .compatible(0, weights[1])
    .reduce((sum, mass, k) => sum + mass * weights[0][k], 0);
  if (!positive(deals)) throw new RangeError('Range weights are outside numerical precision');

  // The betting tree never changes. Allocate the vectors once for the entire solve.
  // Every node needs its own policies. Intermediate values only need to live until
  // their parent has finished walking its children, so siblings reuse the same layer.
  const policies = decisions.map((node) => {
    const length = hands[node.player].length * node.actions.length;
    return {
      regrets: new Float64Array(length),
      sums: new Float64Array(length),
      forecast: predictive ? new Float64Array(length) : undefined,
      recent: adaptive || tapered ? new Float64Array(length) : undefined,
      strategy: new Float64Array(length),
    };
  });
  // Blocker-corrected equity shapes just the first strategy. Never add
  // artificial regret or reach. The opponent sees the normal alternating update.
  let opening = stable;
  if (stable)
    for (const u of [0, 1] as const) {
      const z = match.compatible(u, weights[1 - u]);
      const payoff = match.showdown(u, weights[1 - u]);
      for (const d of decisions)
        if (d.player === u) {
          const a = d.actions.length,
            row = policies[d.id].strategy;
          const facing = d.actions[0] === 'fold';
          if (a === 1) {
            row.fill(1);
            continue;
          }
          for (let j = 0; j < z.length; j++) {
            const e = z[j] > 0 ? Math.max(0, Math.min(1, 0.5 * (1 + payoff[j] / z[j]))) : 0.5;
            const tail = Math.abs(e - 0.38) * 1.8;
            const bet = Math.min(0.99, 0.45 * (0.25 + 1.5 * tail));
            const raise = a === 2 ? 0 : 0.2 * (0.2 + 2 * tail * tail);
            const fold = (1 - raise) * Math.max(0.01, 0.9 - 1.2 * e);
            row[j * a] = facing ? fold : 1 - bet;
            for (let k = 1; k < a; k++)
              row[j * a + k] = facing
                ? k === 1
                  ? 1 - fold - raise
                  : raise / (a - 2)
                : bet / (a - 1);
          }
        }
    }
  const width = Math.max(hands[0].length, hands[1].length);
  const layers: { next: Float64Array; children: Float64Array[] }[] = [];
  function prepare(node: TreeNode, depth: number) {
    if (node.kind !== 'decision') return;
    const layer = (layers[depth] ??= { next: new Float64Array(width), children: [] });
    while (layer.children.length < node.actions.length)
      layer.children.push(new Float64Array(width));
    for (const child of node.children) prepare(child, depth + 1);
  }
  prepare(root, 0);

  /** Normalize regrets for the current strategy, or cumulative frequencies for the final one. */
  const normalize = (node: DecisionNode, source: Float64Array) => {
    const out = policies[node.id].strategy;
    const A = node.actions.length;
    // Fold/call and fold/call/raise account for nearly all rows. Unroll these
    // to keep each positive regret in a register through normalization.
    if (A === 2) {
      for (let i = 0; i < out.length; i += 2) {
        const a = Math.max(source[i], 0),
          b = Math.max(source[i + 1], 0),
          sum = a + b;
        out[i] = sum > 0 ? a / sum : 0.5;
        out[i + 1] = sum > 0 ? b / sum : 0.5;
      }
      return;
    }
    if (A === 3) {
      for (let i = 0; i < out.length; i += 3) {
        const a = Math.max(source[i], 0),
          b = Math.max(source[i + 1], 0),
          c = Math.max(source[i + 2], 0),
          sum = a + b + c;
        out[i] = sum > 0 ? a / sum : 1 / 3;
        out[i + 1] = sum > 0 ? b / sum : 1 / 3;
        out[i + 2] = sum > 0 ? c / sum : 1 / 3;
      }
      return;
    }
    for (let base = 0; base < out.length; base += A) {
      let total = 0;
      for (let i = base; i < base + A; i++) total += Math.max(source[i], 0);
      for (let i = base; i < base + A; i++)
        out[i] = total > 0 ? Math.max(source[i], 0) / total : 1 / A;
    }
  };

  let positiveDiscount = 1,
    averageDiscount = 1,
    recentDiscount = 1;
  /**
   * Write player u's counterfactual payoffs, weighted by opposing reach, into out.
   * Only the first hands[u].length cells are live. The same traversal evaluates
   * both the average strategy and a best response, without modifying regrets.
   */
  const walk = (
    node: TreeNode,
    u: 0 | 1,
    reachOwn: Float64Array,
    reachOpp: Float64Array,
    out: Float64Array,
    depth: number,
    mode: 'train' | 'average' | 'best',
  ): void => {
    const n = hands[u].length;
    if (node.kind !== 'decision') {
      if (node.kind === 'fold') match.compatible(u, reachOpp, out);
      else match.showdown(u, reachOpp, out);
      const amount =
        node.kind === 'showdown' ? node.amount : node.folder === u ? -node.loss : node.loss;
      for (let k = 0; k < n; k++) out[k] *= amount;
      return;
    }
    const { next, children } = layers[depth];
    const { regrets, sums, recent, strategy, forecast } = policies[node.id];
    const A = node.actions.length;
    // Player 0 updates first. Player 1 has unchanged regrets for both walks.
    if (mode === 'train' && !(opening && u === 0) && (u === 0 || node.player === 0))
      normalize(node, forecast ?? regrets);

    if (node.player !== u) {
      const child = children[0];
      const m = hands[node.player].length;
      for (let a = 0; a < A; a++) {
        for (let j = 0; j < m; j++) next[j] = reachOpp[j] * strategy[j * A + a];
        // The first child initializes the sum in place.
        walk(node.children[a], u, reachOwn, next, a === 0 ? out : child, depth + 1, mode);
        if (a !== 0) for (let k = 0; k < n; k++) out[k] += child[k];
      }
      return;
    }
    out.fill(mode === 'best' ? -Infinity : 0, 0, n);
    for (let a = 0; a < A; a++) {
      const child = children[a];
      const branch = node.children[a];
      // Own reach only matters for averaging at our next decision.
      if (mode === 'train' && branch.kind === 'decision') {
        for (let k = 0; k < n; k++) next[k] = reachOwn[k] * strategy[k * A + a];
      }
      walk(branch, u, next, reachOpp, child, depth + 1, mode);
      if (mode === 'best') {
        for (let k = 0; k < n; k++) out[k] = Math.max(out[k], child[k]);
      } else {
        for (let k = 0; k < n; k++) out[k] += strategy[k * A + a] * child[k];
      }
    }
    if (mode === 'train') {
      for (let a = 0; a < A; a++) {
        const child = children[a];
        for (let k = 0; k < n; k++) {
          const i = k * A + a;
          // Opponent reach is already included in child payoffs. Own reach weights the average.
          const delta = child[k] - out[k];
          regrets[i] += delta;
          if (accelerated) regrets[i] *= regrets[i] > 0 ? positiveDiscount : negativeRetention;
          // Predict the next regret using the latest observation. This extra
          // term only proposes play. Never feed the prediction into cumulative regret.
          if (forecast) forecast[i] = regrets[i] + prediction * delta;
          const mass = reachOwn[k] * strategy[i];
          const accumulated = sums[i] + mass;
          sums[i] = accumulated * averageDiscount;
          if (recent) {
            // Taper = sixth-power sum minus seventh-power sum. Accumulate
            // their positive difference directly, avoiding cancellation.
            recent[i] = tapered
              ? recent[i] * recentDiscount + accumulated * (recentDiscount - averageDiscount)
              : (recent[i] + mass) * recentDiscount;
          }
        }
      }
    }
  };

  const values = new Float64Array(width);
  const total = (u: 0 | 1, best: boolean) => {
    walk(root, u, weights[u], weights[1 - u], values, 0, best ? 'best' : 'average');
    return weights[u].reduce((sum, w, k) => sum + values[k] * w, 0) / deals;
  };

  let best:
    | {
        t: number;
        gap: number;
        floor: [number, number];
        powers: [number, number];
        rows: Float64Array[];
      }
    | undefined;
  let completed = 0;
  let exploitability = Infinity;
  const floorEV: [number, number] = [0, 0];
  const averageExponents: [number, number] = [exponent, exponent];
  clock?.ready();
  for (let t = 1; t <= iterations; t++) {
    // Average discounts can be fused into the single update of each row.
    averageDiscount = Math.pow(t / (t + 1), exponent);
    recentDiscount = adaptive || tapered ? Math.pow(t / (t + 1), alternate) : 0;
    const power = Math.pow(t, alpha);
    positiveDiscount = power / (power + 1);
    walk(root, 0, weights[0], weights[1], values, 0, 'train');
    walk(root, 1, weights[1], weights[0], values, 0, 'train');
    opening = false;
    // Discounted CFR (Brown and Sandholm 2019) with configurable positive, negative and averaging discounts.
    if (!accelerated)
      for (const { regrets } of policies) {
        for (let i = 0; i < regrets.length; i++) {
          regrets[i] *= regrets[i] > 0 ? positiveDiscount : 0.5;
        }
      }

    const timedOut = clock?.tick(t);
    const checkpoint = safeguard && guardIteration(t, stable || predictive);
    const test = target !== undefined && t % checkEvery === 0;
    if (timedOut || t === iterations || test || checkpoint) {
      // Check the same average policy we would return at this iteration.
      // The next training walk refreshes every policy from regrets before use.
      for (const node of decisions) normalize(node, policies[node.id].sums);
      let br0 = total(0, true);
      let br1 = total(1, true);
      if (adaptive || tapered) {
        for (const node of decisions) normalize(node, policies[node.id].recent!);
        const recentBr0 = total(0, true);
        const recentBr1 = total(1, true);
        // BR0 only faces player 1's policy, and BR1 only faces player 0's.
        // Select an entire policy per seat. Mixing individual nodes would invalidate the bound.
        averageExponents[0] = recentBr1 - br1 < recencyBudget ? alternate : exponent;
        averageExponents[1] = recentBr0 - br0 < recencyBudget ? alternate : exponent;
        for (const node of decisions) {
          if (averageExponents[node.player] === exponent) normalize(node, policies[node.id].sums);
        }
        if (averageExponents[1] === alternate) br0 = recentBr0;
        if (averageExponents[0] === alternate) br1 = recentBr1;
      }
      exploitability = (br0 + br1) / 2;
      floorEV[0] = spot.pot / 2 - br1;
      floorEV[1] = spot.pot / 2 - br0;
      completed = t;
      if (
        timedOut ||
        t === iterations ||
        (test && Math.min(exploitability, best?.gap ?? Infinity) <= target!)
      )
        break;
      if (checkpoint && (!best || exploitability < best.gap)) {
        const rows: Float64Array[] =
          best?.rows ?? policies.map((p) => new Float64Array(p.strategy.length));
        policies.forEach((p, i) => rows[i].set(p.strategy));
        best = { t, gap: exploitability, floor: [...floorEV], powers: [...averageExponents], rows };
      }
    }
  }

  let policyIteration = completed;
  if (best && best.gap < exploitability) {
    const saved = best;
    policies.forEach((p, i) => p.strategy.set(saved.rows[i]));
    exploitability = best.gap;
    [floorEV[0], floorEV[1]] = best.floor;
    [averageExponents[0], averageExponents[1]] = best.powers;
    policyIteration = best.t;
  }
  const value0 = total(0, false);
  const averages = policies.map((policy) => policy.strategy);
  return {
    spot,
    root,
    decisions,
    hands,
    strategy: (node) => {
      const A = node.actions.length;
      return hands[node.player].map((_, k) =>
        Array.from(averages[node.id].subarray(k * A, k * A + A)),
      );
    },
    ev: [value0 + spot.pot / 2, spot.pot / 2 - value0],
    exploitability,
    floorEV,
    iterations: completed,
    ...(clock ? { timingMs: clock.finish(completed, iterations) } : {}),
    ...(safeguard ? { policyIteration } : {}),
    averageExponents,
  };
}

/**
 * Unnormalized deal mass for each acting hand. Condition on both players'
 * earlier choices, then remove conflicting private cards for each combo.
 */
export function handMasses(solution: Solution, target: DecisionNode): Float64Array {
  const path: [DecisionNode, number][] = [];
  function find(node: TreeNode): boolean {
    if (node.kind !== 'decision') return false;
    if (node === target) return true;
    for (const [a, child] of node.children.entries()) {
      path.push([node, a]);
      if (find(child)) return true;
      path.pop();
    }
    return false;
  }
  if (!find(solution.root)) throw new Error('Unknown decision node');
  const mass = solution.spot.ranges.map((range) => Float64Array.from(range, (h) => h.weight));
  for (const [node, a] of path) {
    const strategy = solution.strategy(node);
    const own = mass[node.player];
    for (let k = 0; k < own.length; k++) own[k] *= strategy[k][a];
  }
  const player = target.player;
  const match = new Matchups(solution.spot.board, solution.hands);
  const opp = match.compatible(player, mass[1 - player]);
  return mass[player].map((w, i) => w * Math.max(0, opp[i]));
}

/** Frequencies conditional on reaching this node and the optional hand selection. */
export function actionFrequencies(
  solution: Solution,
  node: DecisionNode,
  include: (hand: Hand) => boolean = () => true,
) {
  const rows = solution.strategy(node);
  const range = solution.spot.ranges[node.player];
  const mass = handMasses(solution, node);
  const out = node.actions.map(() => 0);
  let total = 0;
  rows.forEach((row, k) => {
    if (!include(range[k].hand)) return;
    total += mass[k];
    row.forEach((p, a) => (out[a] += mass[k] * p));
  });
  return Object.fromEntries(node.actions.map((name, a) => [name, total > 0 ? out[a] / total : 0]));
}
