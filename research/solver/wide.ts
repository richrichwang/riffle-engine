import { hasWideWasm, makeWideKernel } from './wideKernel.js';
import { suitSwaps, type Deal } from './symmetry.js';
import { cardId } from '../../shared/analyzer.js';
import { Matchups, buildTree, validateSpot, type Hand, type TreeNode } from './river.js';
import { rangeFromText } from './ranges.js';
import type { FlopConfig, FlopSpot } from './flop.js';

type Seat = 0 | 1;
type Pair<T> = [T, T];
const pair = <T>(f: (p: Seat) => T): Pair<T> => [f(0), f(1)];
const opp = (p: Seat): Seat => (p === 0 ? 1 : 0);

export type WideFlopConfig = Pick<
  FlopConfig,
  | 'board'
  | 'oop'
  | 'ip'
  | 'pot'
  | 'stack'
  | 'betSizes'
  | 'raiseSizes'
  | 'maxRaises'
  | 'turn'
  | 'river'
  | 'iterations'
> & {
  /** Training rivers per turn, from 1 to 48. Default 48 traverses the full tree. */
  samples?: number;
  /** Unsigned 32-bit seed for the shuffled sampling schedule. */
  seed?: number;
  /** First-pass policy on the initial street. Balanced by default on packed multi-action games. */
  openingPrior?: 'balanced' | 'uniform';
  averaging?: 'packedPredictive' | 'compact' | 'predictive' | 'refined' | 'accelerated' | 'cubic';
  /** Extrapolate the latest regret change in predictive mode. */
  prediction?: number;
  /** Power for own-reach strategy averaging in predictive mode. */
  averagePower?: number;
  /** Discount exponent for positive regrets in predictive mode. */
  positivePower?: number;
  /** Override the predictive ramp with fixed retention, or choose a fixed value in legacy modes. */
  negativeRetention?: number;
  backend?: 'auto' | 'typescript' | 'wasm';
  /** Include validation, construction and scoring. Stop only at a complete iteration. */
  timeBudgetMs?: number;
  /** Soft setup + training deadline. Excludes final scoring and export. */
  trainingBudgetMs?: number;
  /** Use exact suit permutations on full-tree WASM runs. Default true. */
  suitIsomorphism?: boolean;
  /** Store lossy 16-bit river averages in WASM. Automatic for large, short packed or compact solves. */
  smallSums?: boolean;
};
export type WideTurnConfig = Omit<WideFlopConfig, 'turn' | 'samples' | 'seed'>;
export type WideDecision = {
  board: number[];
  player: Seat;
  actions: string[];
  /** All unblocked combinations, including hands with zero reach on this line. */
  rows: { hand: Hand; mix: number[] }[];
};
/** Return one hand-major array of probabilities, or null to retain Riffle at this decision. */
export type WidePolicy = (state: {
  /** Betting actions only. Board contains the dealt cards in their original order. */
  line: readonly string[];
  board: readonly number[];
  player: Seat;
  actions: readonly string[];
  hands: readonly Hand[];
}) => ArrayLike<number> | null;
export type WideFlopResult = WideDecision & {
  iterations: number;
  backend: 'wasm' | 'typescript';
  openingPrior: 'balanced' | 'uniform';
  averaging: 'packedPredictive' | 'compact' | 'predictive' | 'refined' | 'accelerated' | 'cubic';
  /** Retention cap. When retentionRamp > 0 the rate at visit t is min(cap,t/(t+retentionRamp)). */
  negativeRetention: number;
  retentionRamp: number;
  positivePower: number;
  prediction: number;
  averagePower: number;
  /** Actual bytes reserved for cumulative regrets, averages and forecasts, with padding. */
  trainingBytes: number;
  smallSums: boolean;
  representatives: number;
  timingMs: { setup: number; training: number; scoring: number; export: number; total: number };
  samples: number;
  seed: number;
  hands: Pair<number>;
  /** Dense bytes for base regrets and averages, before suit equivalence, excluding forecasts. */
  strategyBytes: number;
  /** Bytes retained for raw action sums after export (excludes indices and board data). */
  policyBytes: number;
  /** Linear memory behind zero-copy river views, including policy data. */
  readonly workspaceBytes: number;
  /** Copy the live river policy to standalone arrays to let the workspace be collected. */
  releaseWorkspace(): void;
  runoutsTrained: number;
  runoutsEvaluated: number;
  ev: Pair<number>;
  floorEV: Pair<number>;
  exploitability: number;
  /** Re-evaluate the exported strategy in TypeScript with all physical boards. */
  replay: (profile?: WidePolicy) => {
    ev: Pair<number>;
    floorEV: Pair<number>;
    exploitability: number;
  };
  inspect: (line?: readonly string[]) => WideDecision;
  /** Return our EV by seat against a fixed external policy over every legal deal. */
  versus: (policy: WidePolicy) => Pair<number>;
};

export type Decision = {
  kind: 'decision';
  player: Seat;
  actions: string[];
  children: Node[];
  line: string[];
  regrets: Float32Array;
  forecast?: Float32Array;
  sums: Float32Array;
  inWorkspace?: boolean;
  short?: Uint16Array;
  depth: number;
};
export type Node =
  Decision | { kind: 'chance'; next: Node } | Exclude<TreeNode, { kind: 'decision' }>;
export type Frame = {
  loadRivers?: () => void;
  orbit?: Pair<Uint16Array>;
  groups?: { f: Frame; extra: Deal[] }[];
  kernelOffset?: Pair<number>;
  kernelStride?: Pair<number>;
  kernelIndex?: Pair<Uint16Array>;
  board: number[];
  index: Pair<Uint16Array>;
  offset: Pair<number>;
  match: Matchups;
  hands: Pair<Hand[]>;
  children: Frame[];
  deck: Frame[];
  visits: number;
  negative: number;
  positive: number;
  discount: number;
};

// All public frames have the same fields. In particular a single prototype
// getter handles lazy showdown lookup on all 2,352 ordered runouts.
class PublicFrame implements Frame {
  loadRivers?: () => void;
  children: Frame[] = [];
  deck: Frame[] = [];
  visits = 0;
  negative = 0;
  positive = 1;
  discount = 1;
  private cached?: Matchups;
  constructor(
    public board: number[],
    public hands: Pair<Hand[]>,
    public index: Pair<Uint16Array>,
    public offset: Pair<number>,
    private seen: (Matchups | undefined)[],
  ) {}
  get match(): Matchups {
    if (this.cached) return this.cached;
    const b = this.board;
    if (b.length < 5) return (this.cached = new Matchups(b, this.hands));
    // Reversing turn and river preserves showdown ranks and hand order.
    // Each history still has its own strategy and parent hand indices.
    const key = Math.min(b[3], b[4]) * 52 + Math.max(b[3], b[4]);
    return (this.cached = this.seen[key] ??= new Matchups(b, this.hands));
  }
}
function makeFrames(board: number[], hands: Pair<Hand[]>, lazy: boolean) {
  const seen: (Matchups | undefined)[] = [];
  const shared: (Pair<Hand[]> | undefined)[] = [];
  const offsets = [0, 1, 2].map(() => pair(() => 0));
  function make(cards: number[], list: Pair<Hand[]>, index: Pair<Uint16Array>): Frame {
    const street = cards.length - 3;
    const offset: Pair<number> = [offsets[street][0], offsets[street][1]];
    offsets[street][0] += list[0].length;
    offsets[street][1] += list[1].length;
    const frame = new PublicFrame(cards, list, index, offset, seen);
    // Suit-equivalent river tables are only needed for external replays.
    if (!lazy || street < 2) void frame.match;
    if (street === 2) return frame;
    // WASM traverses rivers in linear memory. Build physical child objects
    // for inspection and replay only on the first visit to this turn.
    function populate() {
      frame.loadRivers = undefined;
      for (let c = 0; c < 52; c++) {
        if (cards.includes(c)) continue;
        // Build the parent map and surviving hands together. Shared typed
        // array slices keep the survivor order stable without a second copy.
        // A reversed turn and river share the surviving combo order, but
        // need independent maps into their respective turn hands.
        const key = street === 1 ? Math.min(cards[3], c) * 52 + Math.max(cards[3], c) : -1;
        const cached = key < 0 ? undefined : shared[key];
        const subset: Pair<Hand[]> = cached ?? [[], []];
        const idx: Pair<Uint16Array> = [
          new Uint16Array(list[0].length),
          new Uint16Array(list[1].length),
        ];
        for (let p = 0; p < 2; p++) {
          const source = list[p],
            target = subset[p],
            ids = idx[p];
          let count = 0;
          for (let k = 0; k < source.length; k++) {
            const hand = source[k];
            if (hand[0] === c || hand[1] === c) continue;
            ids[count++] = k;
            if (!cached) target.push(hand);
          }
          if (target.length < ids.length) idx[p] = ids.subarray(0, target.length);
        }
        if (key >= 0 && !cached) shared[key] = subset;
        frame.children.push(make([...cards, c], subset, idx));
      }
      frame.deck = frame.children.slice();
    }
    if (lazy && street === 1) frame.loadRivers = populate;
    else populate();
    return frame;
  }
  return make(
    board,
    hands,
    pair((p) => Uint16Array.from(hands[p], (_, i) => i)),
  );
}

/** Compact alternating DCFR. Optional public-card minibatches affect training only.
 * Reports always integrate every legal remaining turn and river, with maximization
 * at the information set after summing future cards and hidden opposing hands. */
export function solveWideFlop(config: WideFlopConfig): WideFlopResult {
  return solveWide(config, 3);
}

/** Start on four public cards. All 48 physical rivers are integrated each iteration. */
export function solveWideTurn(config: WideTurnConfig): WideFlopResult {
  const { betSizes, raiseSizes, maxRaises } = config;
  return solveWide({ ...config, turn: { betSizes, raiseSizes, maxRaises }, samples: 48 }, 4);
}

function solveWide(config: WideFlopConfig, boardLength: 3 | 4): WideFlopResult {
  const started = performance.now();
  const { timeBudgetMs, trainingBudgetMs, backend = 'auto', suitIsomorphism = true } = config;
  if (timeBudgetMs !== undefined && !(Number.isFinite(timeBudgetMs) && timeBudgetMs > 0))
    throw new RangeError('timeBudgetMs must be positive and finite');
  if (
    trainingBudgetMs !== undefined &&
    (!(Number.isFinite(trainingBudgetMs) && trainingBudgetMs > 0) || timeBudgetMs !== undefined)
  )
    throw new RangeError('Use a positive finite trainingBudgetMs without timeBudgetMs');
  if (!['auto', 'typescript', 'wasm'].includes(backend))
    throw new RangeError('Unknown wide backend');
  if (typeof suitIsomorphism !== 'boolean') throw new RangeError('suitIsomorphism must be boolean');
  const {
    iterations,
    samples = 48,
    seed = 1947,
    pot,
    stack,
    turn,
    river,
    betSizes,
    raiseSizes,
    maxRaises,
  } = config;
  if (!Number.isInteger(samples) || samples < 1 || samples > 48)
    throw new RangeError('samples must be an integer from 1 to 48');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new RangeError('seed must be an unsigned 32-bit integer');
  if (backend === 'wasm' && samples !== 48)
    throw new RangeError('Wide WebAssembly requires samples: 48');
  const useWasm = backend === 'wasm' || (backend === 'auto' && samples === 48 && hasWideWasm());
  const requestedSums = config.smallSums ?? false;
  if (typeof requestedSums !== 'boolean' || (requestedSums && !useWasm))
    throw new RangeError('smallSums requires full WebAssembly training and a boolean');
  const board = config.board.trim().split(/\s+/).map(cardId);
  const ranges: FlopSpot['ranges'] = [
    rangeFromText(config.oop, board),
    rangeFromText(config.ip, board),
  ];
  const spot: FlopSpot = {
    board,
    pot,
    stack,
    betSizes,
    raiseSizes,
    maxRaises,
    turn,
    river,
    ranges,
  };
  const menus = [spot, turn, river];
  const tooBig = () => new RangeError('Wide tree exceeds limits. Reduce sizes, raises or hands.');
  for (const menu of menus.slice(boardLength - 3)) {
    if (!menu) throw new RangeError('Supply flop, turn and river menus');
    const { betSizes, raiseSizes, maxRaises } = menu;
    validateSpot({ ...spot, betSizes, raiseSizes, maxRaises }, iterations, boardLength);
    let width = betSizes[0].length + betSizes[1].length,
      nodes = 2;
    for (let r = 0; r <= maxRaises && width; r++) {
      nodes += width;
      if (nodes > 2000 || r > 64) throw tooBig();
      width *= raiseSizes.length;
    }
  }
  if (
    iterations > 1_000_000 ||
    pot + 2 * stack > 1e12 ||
    pot < 1e-12 ||
    ranges.some((r) => r.some((x) => x.weight < 1e-12))
  )
    throw new RangeError('Amounts, iterations or weights outside compact solver limits');
  // Preserve v1.1 on single-size, no-raise games and on sampled traversals.
  const multi = menus
    .slice(boardLength - 3)
    .some(
      (m) => m.betSizes.some((b) => b.length > 1) || (m.maxRaises > 0 && m.raiseSizes.length > 0),
    );
  // Preserve v1.5 when a caller has customized the forecast schedule.
  const customized =
    config.prediction !== undefined ||
    config.averagePower !== undefined ||
    config.positivePower !== undefined ||
    config.negativeRetention !== undefined;
  const averaging =
    config.averaging ??
    (samples < 48
      ? 'cubic'
      : !multi
        ? 'accelerated'
        : customized
          ? 'predictive'
          : boardLength === 3 || (maxRaises > 0 && raiseSizes.length >= 5)
            ? 'packedPredictive'
            : 'compact');
  const packed = averaging === 'packedPredictive';
  const compact = averaging === 'compact' || packed;
  const predictive = averaging === 'predictive';
  if (
    !predictive &&
    !compact &&
    averaging !== 'refined' &&
    averaging !== 'accelerated' &&
    averaging !== 'cubic'
  )
    throw new RangeError('Unknown wide averaging mode');
  const openingPrior =
    config.openingPrior ??
    (multi && (packed || (boardLength === 4 && (compact || predictive || averaging === 'refined')))
      ? 'balanced'
      : 'uniform');
  if (openingPrior !== 'balanced' && openingPrior !== 'uniform')
    throw new RangeError('Unknown wide opening prior');
  const negativeRetention =
    config.negativeRetention ??
    (compact || predictive
      ? 0.95
      : averaging === 'refined'
        ? 0.25
        : averaging === 'accelerated'
          ? 0.5
          : 0.2);
  if (!Number.isFinite(negativeRetention) || negativeRetention < 0 || negativeRetention > 1)
    throw new RangeError('negativeRetention must be between zero and one');
  // Pre-river counterfactual values move as downstream strategies are learned.
  // Grow negative memory gradually, using local visits for sampled rivers.
  const retentionRamp =
    (compact || predictive) && config.negativeRetention === undefined
      ? boardLength === 3
        ? 16
        : 32
      : 0;
  const alpha = predictive
    ? (config.positivePower ?? (boardLength === 3 ? 1.4 : 1.2))
    : packed && boardLength === 3
      ? 1.5
      : compact || averaging === 'refined'
        ? 1.4
        : 1.5;
  if (
    !predictive &&
    (config.prediction !== undefined ||
      config.averagePower !== undefined ||
      config.positivePower !== undefined)
  )
    throw new RangeError('prediction, positivePower and averagePower require predictive averaging');
  const prediction = packed
    ? boardLength === 3
      ? 0.2
      : 0.25
    : predictive
      ? (config.prediction ?? (boardLength === 3 ? 0.2 : 0.25))
      : 0;
  const exponent = predictive
    ? (config.averagePower ?? 5)
    : compact || averaging === 'refined'
      ? 5
      : averaging === 'accelerated'
        ? 4
        : 3;
  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 3)
    throw new RangeError('positivePower must be between 0 and 3');
  if (!Number.isFinite(prediction) || prediction < 0 || prediction > 1)
    throw new RangeError('prediction must be between 0 and 1');
  if (!Number.isFinite(exponent) || exponent < 1 || exponent > 12)
    throw new RangeError('averagePower must be between 1 and 12');
  const hands = pair((p) => ranges[p].map((x) => x.hand));
  const weights = pair((p) => Float64Array.from(ranges[p], (x) => x.weight));
  const width = Math.max(hands[0].length, hands[1].length);
  const vector = () => new Float64Array(width);
  const scratch: {
    next: Float64Array;
    second: Float64Array;
    policy: Float64Array;
    values: Float64Array[];
  }[] = [];
  const pending: { node: Decision; cells: number }[] = [];
  let bytes = 0,
    nodeCount = 0;
  // A single private hand blocks two cards. The opponent's blockers
  // are accounted for in the chance payoff, not the storage layout.
  const copies = boardLength === 3 ? [1, 47, 47 * 46] : [0, 1, 46];
  function compile(t: TreeNode, street: number, line: string[]): Node {
    if (++nodeCount > 50000) throw tooBig();
    if (t.kind === 'fold') return t;
    if (t.kind === 'showdown') {
      if (street === 2) return t;
      const remaining = stack - (t.amount - pot / 2);
      const after =
        remaining > 0
          ? buildTree({ ...spot, ...menus[street + 1], pot: 2 * t.amount, stack: remaining }).root
          : t;
      return { kind: 'chance', next: compile(after, street + 1, line) };
    }
    const a = t.actions.length;
    const cells = a === 1 ? 0 : hands[t.player].length * a * copies[street];
    bytes += cells * 8;
    // WebAssembly allocates only canonical rivers. Apply its physical limit in
    // the kernel planner, before growing linear memory.
    const limit = useWasm && multi ? 4 : 1;
    if (bytes * (!useWasm && !packed && prediction ? 1.5 : 1) > limit * 1024 ** 3) throw tooBig();
    const depth = line.length;
    const node: Decision = {
      kind: 'decision',
      player: t.player,
      actions: t.actions,
      line,
      children: [],
      depth,
      regrets: new Float32Array(0),
      sums: new Float32Array(0),
    };
    pending.push({ node, cells });
    const layer = (scratch[depth] ??= {
      next: vector(),
      second: vector(),
      policy: new Float64Array(0),
      values: [],
    });
    if (layer.policy.length < a * width) layer.policy = new Float64Array(a * width);
    while (layer.values.length < a) layer.values.push(vector());
    node.children = t.children.map((c, j) => compile(c, street, [...line, t.actions[j]]));
    return node;
  }
  const root = compile(buildTree(spot).root, boardLength - 3, []);
  // Reduce the large river tables on short solves. Preserve full accumulators
  // for long fixed-step jobs, where repeated rounding can bias the mean.
  const smallSums =
    config.smallSums ??
    (useWasm &&
      compact &&
      bytes >= 32 * 1024 ** 2 &&
      (iterations <= 512 || (trainingBudgetMs ?? timeBudgetMs ?? Infinity) <= 60_000));
  const initial = makeFrames(board, hands, useWasm);
  const legal = initial.match.compatible(0, weights[1]);
  const mass = weights[0].reduce((s, w, k) => s + w * legal[k], 0);
  if (!(mass > 0)) throw new RangeError('Range weights outside numerical precision');
  let kernel = useWasm
    ? makeWideKernel(
        root,
        initial,
        suitIsomorphism ? suitSwaps(spot) : [],
        width,
        prediction,
        compact,
        smallSums,
      )
    : undefined;
  const turns = boardLength === 3 ? initial.children : [initial];
  const runoutsEvaluated = turns.length * 48;
  const representatives = kernel?.representatives ?? runoutsEvaluated;
  for (const { node, cells } of pending) {
    if (kernel?.holds(node)) continue;
    node.regrets = new Float32Array(cells);
    node.sums = new Float32Array(cells);
    if (!packed && prediction) node.forecast = new Float32Array(cells);
  }
  const trainingBytes =
    (!packed && prediction ? 3 : 2) *
      (pending.reduce((s, { node }) => s + node.sums.byteLength, 0) + (kernel?.sumBytes ?? 0)) -
    (smallSums ? kernel!.sumBytes / 2 : 0);
  let rng = seed;
  const random = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 2 ** 32;
  };
  function visit(frame: Frame) {
    const t = ++frame.visits;
    const power = t ** alpha;
    frame.negative = retentionRamp
      ? Math.min(negativeRetention, t / (t + retentionRamp))
      : negativeRetention;
    frame.positive = power / (power + 1);
    frame.discount = (t / (t + 1)) ** exponent;
  }

  // One word holds two bfloat16 values, preserving float32's exponent range.
  // Low half: discounted regret. High half: optimistic score. The average
  // is a separate float32. Match the SIMD half-up magnitude rounding rule.
  const bits = new Uint32Array(1),
    fv = new Float32Array(bits.buffer);
  function previous(x: number) {
    fv[0] = x;
    bits[0] <<= 16;
    return fv[0];
  }
  function compose(acc: number, delta: number) {
    fv[0] = acc;
    const lo = (bits[0] + 0x8000) >>> 16;
    fv[0] = acc + delta * prediction;
    bits[0] = ((bits[0] + 0x8000) & 0xffff0000) | lo;
    return fv[0];
  }
  function forecast(x: number) {
    fv[0] = x;
    bits[0] &= 0xffff0000;
    return fv[0];
  }

  // On the first pass both seats see the same initial-street strategy. A uniform choice
  // over actions otherwise assigns extra mass to aggression for each size.
  // River kernels (including the TypeScript reference) stay unchanged.
  function usePrior(frame: Frame) {
    return openingPrior === 'balanced' && frame.visits === 1 && frame.board.length === boardLength;
  }

  function shortSum(table: Uint16Array, index: number) {
    bits[0] = table[index] << 15;
    return fv[0];
  }
  function policyAt(
    frame: Frame,
    node: Decision,
    dest: Float64Array,
    train: boolean,
    external?: WidePolicy,
  ) {
    const p = node.player,
      n = frame.index[p].length,
      a = node.actions.length;
    if (a === 1) {
      dest.fill(1, 0, n);
      return;
    }
    const mix = external
      ? external({
          line: node.line,
          board: frame.board,
          player: p,
          actions: node.actions,
          hands: frame.hands[p],
        })
      : null;
    if (mix !== null) {
      if (!mix || mix.length !== a * n) throw new RangeError('Wrong external policy length');
      for (let k = 0; k < n * a; k += a) {
        let sum = 0;
        for (let j = k; j < k + a; j++) {
          const v = mix[j];
          if (!(v >= 0 && v <= 1)) throw new RangeError('Invalid external probability');
          sum += v;
        }
        if (Math.abs(sum - 1) > 1e-5)
          throw new RangeError('External probabilities must sum to one');
        for (let j = k; j < k + a; j++) dest[j] = mix[j] / sum;
      }
      return;
    }
    if (train && usePrior(frame)) {
      const facingBet = node.actions[0] === 'fold';
      const first = facingBet ? 0.35 : 0.5;
      const second = facingBet ? 1 - first - (a > 2 ? 0.2 : 0) : (1 - first) / (a - 1);
      for (let i = 0; i < n * a; i += a) {
        dest[i] = first;
        dest[i + 1] = second;
        for (let j = 2; j < a; ++j) dest[i + j] = (1 - first - second) / (a - 2);
      }
      return;
    }
    const source = train ? (node.forecast ?? node.regrets) : node.sums;
    if (useWasm && frame.board.length === 5) {
      // The kernel stores actions as sorted columns, with a single
      // mapping per physical river. Expand the requested row on read.
      const index = frame.kernelIndex?.[p];
      if (!index) {
        // A chance group with an empty opposing range was omitted.
        dest.fill(1 / a, 0, a * n);
        return;
      }
      const start = frame.kernelOffset![p] * a;
      const stride = frame.kernelStride![p];
      const short = node.short;
      for (let k = 0; k < n; ++k) {
        const base = start + index[k],
          row = k * a;
        if (a === 2) {
          const x = short ? shortSum(short, base) : source[base],
            y = short ? shortSum(short, base + stride) : source[base + stride];
          dest[row] = x + y > 0 ? x / (x + y) : 0.5;
          dest[row + 1] = 1 - dest[row];
        } else {
          let sum = 0;
          for (let j = 0; j < a; ++j)
            sum += dest[row + j] = short
              ? shortSum(short, base + j * stride)
              : source[base + j * stride];
          for (let j = 0; j < a; ++j) dest[row + j] = sum > 0 ? dest[row + j] / sum : 1 / a;
        }
      }
      return;
    }
    const start = frame.offset[p] * a;
    if (a === 2) {
      for (let k = 0; k < 2 * n; k += 2) {
        const x = Math.max(train && packed ? forecast(source[start + k]) : source[start + k], 0),
          y = Math.max(
            train && packed ? forecast(source[start + k + 1]) : source[start + k + 1],
            0,
          );
        dest[k] = x + y > 0 ? x / (x + y) : 0.5;
        dest[k + 1] = 1 - dest[k];
      }
    } else
      for (let k = 0; k < n * a; k += a) {
        let sum = 0;
        for (let j = k; j < k + a; j++)
          sum += dest[j] = Math.max(
            train && packed ? forecast(source[start + j]) : source[start + j],
            0,
          );
        for (let j = k; j < k + a; j++) dest[j] = sum > 0 ? dest[j] / sum : 1 / a;
      }
  }
  const chance = [0, 1].map(() => ({ own: vector(), other: vector(), values: vector() }));
  function walk(
    node: Node,
    frame: Frame,
    p: Seat,
    own: Float64Array,
    other: Float64Array,
    out: Float64Array,
    mode: 'train' | 'average' | 'best' | 'profile',
    external?: WidePolicy,
  ) {
    const q = opp(p),
      n = frame.index[p].length,
      m = frame.index[q].length,
      train = mode === 'train';
    if (node.kind === 'chance') {
      const s = frame.board.length - 3,
        c = chance[s];
      if (kernel && s === 1) {
        if (mode === 'profile') throw new Error('External profile requires exported policy');
        kernel.run(node.next, frame, p, own, other, out, mode);
        return;
      }
      if (kernel && frame.groups) {
        out.fill(0, 0, n);
        for (const { f, extra } of frame.groups) {
          const mine = f.index[p],
            theirs = f.index[q];
          for (let k = 0; k < theirs.length; k++) c.other[k] = other[theirs[k]];
          if (train) for (let k = 0; k < mine.length; k++) c.own[k] = own[mine[k]];
          walk(node.next, f, p, c.own, c.other, c.values, mode);
          for (let k = 0; k < mine.length; k++) out[mine[k]] += c.values[k];
          for (const deal of extra)
            for (let k = 0; k < mine.length; k++) out[deal.index[p][k]] += c.values[k];
        }
        for (let k = 0; k < n; k++) out[k] *= 1 / 45;
        return;
      }
      frame.loadRivers?.();
      const sample = train && s === 1 && samples < 48;
      const deck = sample ? frame.deck : frame.children;
      const count = sample ? samples : deck.length;
      out.fill(0, 0, n);
      for (let i = 0; i < count; i++) {
        const child = deck[i],
          mine = child.index[p],
          theirs = child.index[q];
        for (let k = 0; k < theirs.length; k++) c.other[k] = other[theirs[k]];
        if (train) for (let k = 0; k < mine.length; k++) c.own[k] = own[mine[k]];
        walk(node.next, child, p, c.own, c.other, c.values, mode, external);
        for (let k = 0; k < mine.length; k++) out[mine[k]] += c.values[k];
      }
      // Correct for the probability that the sampled public river occurs
      // in the batch. A particular pair of private hands leaves 44 rivers.
      const factor = deck.length / count / (45 - s);
      for (let k = 0; k < n; k++) out[k] *= factor;
      return;
    }
    if (node.kind !== 'decision') {
      const fold = node.kind === 'fold';
      if (fold) frame.match.compatible(p, other, out);
      else frame.match.showdown(p, other, out);
      const amount = fold ? (node.folder === p ? -node.loss : node.loss) : node.amount;
      for (let k = 0; k < n; k++) out[k] *= amount;
      return;
    }
    const a = node.actions.length;
    if (a === 1) {
      walk(node.children[0], frame, p, own, other, out, mode, external);
      return;
    }
    const { next, second, policy, values } = scratch[node.depth];
    // Binary decisions dominate one-size trees. Accumulate both child
    // reaches in one pass. Leaf children need no reach for the updating seat.
    if (train && a === 2 && !usePrior(frame)) {
      const { regrets, sums, children, player } = node;
      const source = node.forecast ?? regrets;
      const start = frame.offset[player] * 2;
      const mine = player === p;
      const reach = mine ? own : other;
      const size = mine ? n : m;
      const leaf = mine && children[0].kind === 'fold' && children[1].kind === 'showdown';
      if (!leaf)
        for (let k = 0; k < size; k++) {
          const i = start + 2 * k;
          const x = Math.max(0, packed ? forecast(source[i]) : source[i]),
            y = Math.max(0, packed ? forecast(source[i + 1]) : source[i + 1]);
          const w = x + y > 0 ? x / (x + y) : 0.5;
          if (mine) policy[k] = w;
          next[k] = reach[k] * w;
          second[k] = reach[k] * (1 - w);
        }
      const lhs = values[0],
        rhs = values[1];
      if (!mine) {
        walk(children[0], frame, p, own, next, out, mode);
        walk(children[1], frame, p, own, second, rhs, mode);
        for (let k = 0; k < n; k++) out[k] += rhs[k];
        return;
      }
      walk(children[0], frame, p, next, other, lhs, mode);
      walk(children[1], frame, p, second, other, rhs, mode);
      const { positive, discount } = frame;
      const orbit = frame.orbit?.[p];
      for (let k = 0; k < n; k++) {
        const i = start + 2 * k;
        let w = policy[k];
        if (leaf) {
          const x = Math.max(0, packed ? forecast(source[i]) : source[i]),
            y = Math.max(0, packed ? forecast(source[i + 1]) : source[i + 1]);
          w = x + y > 0 ? x / (x + y) : 0.5;
        }
        const id = orbit ? orbit[k] : k;
        const left = lhs[id],
          right = rhs[id],
          v = left * w + right * (1 - w);
        out[k] = v;
        const dl = left - v,
          dr = right - v,
          abs = Math.abs(v);
        const x = Math.abs(dl) <= 256 * Number.EPSILON * Math.max(Math.abs(left), abs) ? 0 : dl;
        const y = Math.abs(dr) <= 256 * Number.EPSILON * Math.max(Math.abs(right), abs) ? 0 : dr;
        const l = (packed ? previous(regrets[i]) : regrets[i]) + x,
          r = (packed ? previous(regrets[i + 1]) : regrets[i + 1]) + y;
        const leftRegret = l * (l > 0 ? positive : frame.negative);
        const rightRegret = r * (r > 0 ? positive : frame.negative);
        regrets[i] = packed ? compose(leftRegret, x) : leftRegret;
        regrets[i + 1] = packed ? compose(rightRegret, y) : rightRegret;
        if (node.forecast) {
          node.forecast[i] = leftRegret + prediction * x;
          node.forecast[i + 1] = rightRegret + prediction * y;
        }
        sums[i] = (sums[i] + own[k] * w) * discount;
        sums[i + 1] = (sums[i + 1] + own[k] * (1 - w)) * discount;
      }
      return;
    }
    const best = mode === 'best' && node.player === p;
    if (!best)
      policyAt(
        frame,
        node,
        policy,
        train,
        mode === 'profile' || node.player === q ? external : undefined,
      );
    out.fill(best ? -Infinity : 0, 0, n);
    if (node.player === q) {
      const v = values[0];
      for (let j = 0; j < a; j++) {
        for (let k = 0; k < m; k++) next[k] = other[k] * policy[k * a + j];
        walk(node.children[j], frame, p, own, next, v, mode, external);
        for (let k = 0; k < n; k++) out[k] += v[k];
      }
      return;
    }
    for (let j = 0; j < a; j++) {
      const v = values[j];
      if (train) for (let k = 0; k < n; k++) next[k] = own[k] * policy[k * a + j];
      walk(node.children[j], frame, p, next, other, v, mode, external);
      if (best) for (let k = 0; k < n; k++) out[k] = Math.max(out[k], v[k]);
      else for (let k = 0; k < n; k++) out[k] += policy[k * a + j] * v[k];
    }
    if (!train) return;
    if (frame.orbit) {
      for (let k = 0; k < n; k++) {
        const id = frame.orbit[p][k];
        out[k] = out[id];
        for (let j = 0; j < a; j++) values[j][k] = values[j][id];
      }
    }
    const { regrets, sums } = node,
      start = frame.offset[p] * a;
    for (let k = 0; k < n; k++)
      for (let j = 0; j < a; j++) {
        const i = start + k * a + j;
        let d = values[j][k] - out[k];
        if (
          Math.abs(d) <=
          256 * Number.EPSILON * Math.max(Math.abs(values[j][k]), Math.abs(out[k]))
        )
          d = 0;
        const r = (packed ? previous(regrets[i]) : regrets[i]) + d;
        const discounted = r * (r > 0 ? frame.positive : frame.negative);
        regrets[i] = packed ? compose(discounted, d) : discounted;
        if (node.forecast) node.forecast[i] = discounted + prediction * d;
        sums[i] = (sums[i] + own[k] * policy[k * a + j]) * frame.discount;
      }
  }
  const value = vector();
  const score = (
    p: Seat,
    mode: 'train' | 'average' | 'best' | 'profile',
    external?: WidePolicy,
  ) => {
    walk(root, initial, p, weights[p], weights[opp(p)], value, mode, external);
    return pot / 2 + weights[p].reduce((s, w, k) => s + w * value[k], 0) / mass;
  };
  const ready = performance.now();
  let trained = kernel ? runoutsEvaluated : 0,
    completed = 0,
    mean = 0,
    last = ready;
  for (let t = 0; t < iterations; t++) {
    if (boardLength === 3) visit(initial);
    for (const frame of turns) {
      visit(frame);
      if (kernel) continue;
      const deck = frame.deck;
      // Shuffle independently for each turn, then rotate through the deck.
      // Every batch has distinct cards. Visit counts differ by at most one,
      // including when the batch size does not divide 48.
      if (samples < 48) {
        if ((t * samples) % 48 === 0) {
          for (let j = 0; j < 47; j++) {
            const i = j + Math.floor(random() * (48 - j));
            const tmp = deck[j];
            deck[j] = deck[i];
            deck[i] = tmp;
          }
        } else deck.push(...deck.splice(0, samples));
      }
      for (let j = 0; j < samples; j++) {
        if (!deck[j].visits) trained++;
        visit(deck[j]);
      }
    }
    score(0, 'train');
    score(1, 'train');
    completed++;
    if (trainingBudgetMs !== undefined && performance.now() - started >= trainingBudgetMs) break;
    if (timeBudgetMs !== undefined) {
      const now = performance.now();
      const dt = now - last;
      mean = completed < 3 ? dt : 0.7 * mean + 0.3 * dt;
      last = now;
      // Reserve one average profile traversal, two best responses and
      // the compact policy copy. Base this soft estimate on the actual
      // kernel footprint. Export uses views with a small index expansion.
      const reserve =
        mean * (kernel ? 1.3 : (1.2 * 48) / samples) +
        (kernel ? kernel.bytes / (boardLength === 3 ? 5e6 : 2e7) : 0);
      if (now - started + reserve + 0.5 * mean >= timeBudgetMs) break;
    }
  }
  const solved = performance.now();
  for (const { node } of pending) {
    node.regrets = new Float32Array(0);
    node.forecast = undefined;
  }
  const ev = score(0, 'average');
  const floors = pair((p) => pot - score(opp(p), 'best'));
  const scored = performance.now();
  let workspaceBytes = kernel?.bytes ?? 0;
  if (kernel) {
    kernel.finish();
    kernel = undefined;
  }
  function inspect(line: readonly string[] = []): WideDecision {
    if (!Array.isArray(line) || !line.every((step) => typeof step === 'string'))
      throw new RangeError('Use an array of actions and card names');
    let node: Node = root,
      frame = initial;
    for (const step of line) {
      if (node.kind === 'chance') {
        const id = cardId(step);
        frame.loadRivers?.();
        const child = frame.children.find((c) => c.board.at(-1) === id);
        if (!child) throw new RangeError('Blocked public card ' + step);
        frame = child;
        node = node.next;
      } else if (node.kind === 'decision') {
        const j = node.actions.indexOf(step);
        if (j < 0) throw new RangeError('Choose ' + node.actions.join(', '));
        node = node.children[j];
      } else throw new RangeError('Line continues beyond a terminal');
    }
    if (node.kind !== 'decision') throw new RangeError('Choose a line ending at a decision');
    const { player, actions } = node;
    // Keep inspection independent of traversal buffers, including when
    // an external policy callback inspects a different path.
    const a = actions.length,
      policy = new Float64Array(a * frame.index[player].length);
    policyAt(frame, node, policy, false);
    const rows = frame.hands[player].map((hand, k) => ({
      hand: [...hand] as Hand,
      mix: Array.from(policy.subarray(k * a, k * a + a)),
    }));
    return { board: frame.board.slice(), player, actions: actions.slice(), rows };
  }
  return {
    ...inspect(),
    averaging,
    openingPrior,
    negativeRetention,
    retentionRamp,
    positivePower: alpha,
    prediction,
    averagePower: exponent,
    trainingBytes,
    smallSums,
    backend: useWasm ? 'wasm' : 'typescript',
    representatives,
    timingMs: {
      setup: ready - started,
      training: solved - ready,
      scoring: scored - solved,
      export: performance.now() - scored,
      total: performance.now() - started,
    },
    iterations: completed,
    samples,
    seed,
    hands: pair((p) => hands[p].length),
    strategyBytes: bytes,
    policyBytes: pending.reduce((s, item) => s + (item.node.short ?? item.node.sums).byteLength, 0),
    get workspaceBytes() {
      return workspaceBytes;
    },
    releaseWorkspace() {
      if (!workspaceBytes) return;
      for (const { node } of pending) {
        if (node.inWorkspace) {
          if (node.short) node.short = node.short.slice();
          else node.sums = node.sums.slice();
          node.inWorkspace = false;
        }
      }
      workspaceBytes = 0;
    },
    runoutsTrained: trained,
    runoutsEvaluated,
    ev: [ev, pot - ev],
    floorEV: floors,
    exploitability: Math.max(0, (pot - floors[0] - floors[1]) / 2),
    inspect,
    replay: (profile) => {
      if (profile !== undefined && typeof profile !== 'function')
        throw new TypeError('Supply a policy callback');
      const oop = score(0, 'profile', profile);
      const floorEV = pair((p) => pot - score(opp(p), 'best', profile));
      return {
        ev: [oop, pot - oop],
        floorEV,
        exploitability: Math.max(0, (pot - floorEV[0] - floorEV[1]) / 2),
      };
    },
    versus: (external) => {
      if (typeof external !== 'function') throw new TypeError('Supply a policy callback');
      return pair((p) => score(p, 'average', external));
    },
  };
}
