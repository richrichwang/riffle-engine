import { RANKS, combosOf } from '../../shared/analyzer.js';
import { preflopPoints } from './preflopEquity.js';
import { preflopWeights } from './preflopWeights.js';

export type PreflopInput = {
  /** Effective stack in BB, including posted blinds (0.5 / 1). */
  stackBB: number;
  /** Alternating CFR+ rounds. Defaults to 1,000 in solve mode. */
  iterations?: number;
  /** Neural inference is trained for 2–20 BB. Its EV and gap are still evaluated exactly. */
  method?: 'solve' | 'neural';
};

export type PreflopHand = {
  hand: string;
  combos: number;
  /** Probability of open-shoving from the small blind. */
  jam: number;
  /** Probability of calling from the big blind when facing a shove. */
  call: number;
  /** Gain in BB over folding with this hand, against the other reported policy. */
  jamGainBB: number;
  /** Gain in BB over folding given this hand and a shove. Null when a shove is impossible. */
  callGainBB: number | null;
};

export type PreflopResult = {
  stackBB: number;
  method: 'solve' | 'neural';
  iterations: number;
  /** Small blind, big blind. Net profit in BB including blind costs. */
  ev: [number, number];
  /** Net profit against each opponent's best response. */
  floorEV: [number, number];
  exploitability: number;
  jamFrequency: number;
  /** Conditional on seeing a shove. */
  callFrequency: number | null;
  hands: PreflopHand[];
};

const N = 169;
const boards = 1712304;
const deals = 1326 * 1225;
const labels = Array.from({ length: N }, (_, i) => {
  const x = 12 - Math.floor(i / 13),
    y = 12 - (i % 13);
  return RANKS[Math.max(x, y)] + RANKS[Math.min(x, y)] + (x === y ? '' : x > y ? 's' : 'o');
});
const combos = labels.map((h) => combosOf(h));
const prior = combos.map((c) => c.length / 1326);

// For each private class pair count all compatible ordered deals. Fixing a
// representative of the first class is valid by suit symmetry. The equity
// numerator already includes all compatible deals and every five-card board.
function buildTable() {
  const weight = new Float64Array(N * N),
    edge = new Float64Array(N * N);
  for (let i = 0; i < N; i++) {
    const blocked = new Set(combos[i][0]);
    for (let j = 0; j <= i; j++) {
      const count =
        combos[i].length * combos[j].filter(([a, b]) => !blocked.has(a) && !blocked.has(b)).length;
      weight[i * N + j] = weight[j * N + i] = count / deals;
      if (i === j) continue;
      edge[i * N + j] = preflopPoints[(i * (i - 1)) / 2 + j] / (count * boards) - 1;
      edge[j * N + i] = -edge[i * N + j];
    }
  }
  return { weight, edge };
}
let table: ReturnType<typeof buildTable> | undefined;

/** Exact all-in showdown equity including half the ties, averaged over compatible suits. */
export function preflopEquity(hand: string, opponent: string): number {
  const i = labels.indexOf(hand),
    j = labels.indexOf(opponent);
  if (i < 0 || j < 0) throw new Error('Expected a starting hand class such as AKs, KQo or 77');
  return (1 + (table ??= buildTable()).edge[i * N + j]) / 2;
}

const vector = () => new Float64Array(N);

// Write the first action's advantage over folding in each information set.
// Jam advantage has intercept 1.5 BB from winning the blinds. The big blind
// acts only after a shove, so its counterfactual advantage includes jam reach.
function advantages(matrix: Float64Array, other: Float64Array, out: Float64Array, jam: boolean) {
  for (let i = 0; i < N; i++) {
    let value = jam ? 1.5 * prior[i] : 0;
    for (let j = 0; j < N; j++) value += matrix[i * N + j] * other[j];
    out[i] = value;
  }
}

function playerState() {
  return {
    policy: vector().fill(0.5),
    play: vector(),
    fold: vector(),
    gain: vector(),
    average: vector(),
  };
}

function step(
  state: ReturnType<typeof playerState>,
  matrix: Float64Array,
  opponent: Float64Array,
  jam: boolean,
  t: number,
) {
  const { policy, play, fold, gain, average } = state;
  advantages(matrix, opponent, gain, jam);
  for (let i = 0; i < N; i++) {
    const p = policy[i];
    play[i] = Math.max(0, play[i] + (1 - p) * gain[i]);
    fold[i] = Math.max(0, fold[i] - p * gain[i]);
    const sum = play[i] + fold[i];
    policy[i] = sum > 0 ? play[i] / sum : 0.5;
    average[i] += t * t * policy[i];
  }
}

function train(first: Float64Array, second: Float64Array, rounds: number) {
  const sb = playerState(),
    bb = playerState();
  for (let t = 1; t <= rounds; t++) {
    step(sb, first, bb.policy, true, t);
    step(bb, second, sb.policy, false, t);
  }
  const mass = (rounds * (rounds + 1) * (2 * rounds + 1)) / 6;
  return { jam: sb.average.map((p) => p / mass), call: bb.average.map((p) => p / mass) };
}

// One log-depth input, twelve learned tanh units, one sigmoid head per
// position and class. The training script uses independent maximin LP labels.
function predict(depth: number) {
  const width = 12,
    x = Math.log(depth / 6),
    w = preflopWeights;
  const logits = w.slice(2 * width + 2 * N * width);
  for (let k = 0; k < width; k++) {
    const h = Math.tanh(x * w[k] + w[width + k]);
    for (let j = 0; j < 2 * N; j++) logits[j] += h * w[2 * width + 2 * N * k + j];
  }
  const p = logits.map((z) => 1 / (1 + Math.exp(-z)));
  return { jam: p.slice(0, N), call: p.slice(N) };
}

function payoffs(stackBB: number) {
  const { weight, edge } = (table ??= buildTable());
  // V_SB = -0.5 + 1.5 E[jam] + jam^T first call. The BB gradient is -first^T.
  const first = new Float64Array(N * N),
    second = new Float64Array(N * N);
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      const k = i * N + j;
      first[k] = weight[k] * (stackBB * edge[k] - 1);
      second[j * N + i] = -first[k];
    }
  return { weight, first, second };
}

/** Two-player no-ante, no-rake push/fold game. Seat 0 is the button / small blind. */
export function solvePreflop(input: PreflopInput): PreflopResult {
  const { stackBB, method = 'solve', iterations = 1000 } = input;
  if (!Number.isFinite(stackBB) || stackBB <= 1 || stackBB > 1000)
    throw new Error('stackBB must be above 1 and at most 1000');
  if (method !== 'solve' && method !== 'neural') throw new Error('Expected solve or neural method');
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 100000)
    throw new Error('iterations must be an integer from 1 to 100000');
  if (method === 'neural' && (stackBB < 2 || stackBB > 20))
    throw new Error('Neural model is limited to 2–20 BB');
  const { weight, first, second } = payoffs(stackBB);
  const { jam, call } = method === 'solve' ? train(first, second, iterations) : predict(stackBB);
  const jamGain = vector(),
    callGain = vector(),
    reach = vector();
  advantages(first, call, jamGain, true);
  advantages(second, jam, callGain, false);
  advantages(weight, jam, reach, false);
  let value = -0.5,
    sbBest = -0.5,
    bbGain = 0,
    pushes = 0,
    calls = 0;
  const hands = labels.map((hand, i) => {
    value += jam[i] * jamGain[i];
    sbBest += Math.max(0, jamGain[i]);
    bbGain += Math.max(0, callGain[i]) - call[i] * callGain[i];
    pushes += prior[i] * jam[i];
    calls += reach[i] * call[i];
    return {
      hand,
      combos: combos[i].length,
      jam: jam[i],
      call: call[i],
      jamGainBB: jamGain[i] / prior[i],
      callGainBB: reach[i] ? callGain[i] / reach[i] : null,
    };
  });
  return {
    stackBB,
    method,
    iterations: method === 'solve' ? iterations : 0,
    ev: [value, -value],
    floorEV: [value - bbGain, -sbBest],
    exploitability: Math.max(0, (sbBest - value + bbGain) / 2),
    jamFrequency: pushes,
    callFrequency: pushes ? calls / pushes : null,
    hands,
  };
}

export type PreflopRule = {
  /** A human-readable interval. A trailing + continues through the strongest kicker. */
  range: string;
  /** Exact expansion of this interval for machine consumers. */
  hands: string[];
  /** Probability of the indicated action. All hands omitted from a chart fold. */
  probability: number;
};

export type PreflopChart = {
  action: 'jam' | 'call';
  rules: PreflopRule[];
  /** Whether every non-fold rule is a pure action. */
  pure: boolean;
  /** A proof for the pure, contiguous interval grammar only. */
  minimumProven: boolean;
  /** Proven lower bound for the pure, contiguous interval grammar. */
  lowerBound: number;
  /** Seat EV against the baseline opponent, in BB. */
  fixedEV: number;
  /** Seat EV against a best response, in BB. */
  floorEV: number;
  fixedLossBB: number;
  floorLossBB: number;
};

export type PreflopCompression = {
  stackBB: number;
  maxLossBB: number;
  baselineEV: [number, number];
  baselineFloorEV: [number, number];
  jam: PreflopChart;
  call: PreflopChart;
  /** EV if both players switch to their charts simultaneously. */
  pairedEV: [number, number];
  exploitability: number;
};

// Within a block, lower kickers precede higher kickers. A new block always
// starts a new interval, even when the preceding hand takes the same action.
const blocks = [Array.from(RANKS, (r) => labels.indexOf(r + r))];
for (let high = 12; high > 0; high--)
  for (const kind of ['s', 'o'])
    blocks.push(
      Array.from(RANKS.slice(0, high), (low) => labels.indexOf(RANKS[high] + low + kind)),
    );
const order = blocks.flat();
const firstInBlock = new Set(blocks.map((b) => b[0]));

function intervals(policy: Float64Array) {
  const rules: PreflopRule[] = [];
  for (const b of blocks) {
    for (let i = 0; i < b.length;) {
      const probability = policy[b[i]];
      let j = i + 1;
      while (j < b.length && policy[b[j]] === probability) j++;
      if (probability > 0) {
        const hands = b.slice(i, j).map((x) => labels[x]);
        const range =
          hands.length === 1
            ? hands[0]
            : j === b.length
              ? hands[0] + '+'
              : hands[0] + '-' + hands[hands.length - 1];
        rules.push({ range, hands, probability });
      }
      i = j;
    }
  }
  return rules;
}

// For every exact number of active intervals find the largest fixed-opponent
// value achievable by a binary chart. State = (interval count, previous bit).
// Reconstruction uses O(N^2) space. The best-response test is separate.
function candidates(gain: Float64Array, limit = N) {
  const size = 2 * (limit + 1);
  let last = new Float64Array(size).fill(-Infinity);
  last[0] = 0;
  const trace = new Uint16Array(size * N);
  for (let i = 0; i < N; i++) {
    const next = new Float64Array(size).fill(-Infinity);
    const newBlock = firstInBlock.has(order[i]);
    for (let prev = 0; prev < size; prev++) {
      if (last[prev] === -Infinity) continue;
      for (let bit = 0; bit <= 1; bit++) {
        const start = bit && (newBlock || !(prev & 1)) ? 1 : 0;
        const state = (prev & ~1) + start * 2 + bit;
        const value = last[prev] + bit * gain[order[i]];
        if (state < size && value > next[state]) {
          next[state] = value;
          trace[i * size + state] = prev;
        }
      }
    }
    last = next;
  }
  const plans: { score: number; policy: Float64Array }[] = [];
  for (let k = 0; k <= limit; k++) {
    let state = last[2 * k] >= last[2 * k + 1] ? 2 * k : 2 * k + 1;
    const score = last[state];
    if (score === -Infinity) break;
    const policy = vector();
    for (let i = N - 1; i >= 0; i--) {
      policy[order[i]] = state & 1;
      state = trace[i * size + state];
    }
    plans.push({ score, policy });
  }
  return plans;
}

function dot(a: Float64Array, b: Float64Array) {
  let sum = 0;
  for (let i = 0; i < N; i++) sum += a[i] * b[i];
  return sum;
}

function chart(
  seat: 0 | 1,
  baseline: PreflopResult,
  ours: Float64Array,
  other: Float64Array,
  ownMatrix: Float64Array,
  otherMatrix: Float64Array,
  budget: number,
) {
  const gain = vector(),
    scratch = vector();
  advantages(ownMatrix, other, gain, seat === 0);
  const base = dot(gain, ours);
  const plans = candidates(gain);
  const slack = budget + 1e-12;
  let lowerBound = plans.findIndex((p) => p.score >= base - slack);
  if (lowerBound < 0) throw new Error('No admissible fixed-opponent chart');
  for (let k = lowerBound; k < plans.length; k++) {
    // Any admissible chart must also clear EVERY convex combination of
    // the fixed and best-response constraints. DP provides a valid upper
    // bound on that mixture, occasionally eliminating an entire rule count.
    const mix = gain.slice();
    let intercept = -base;
    let plan = plans[k];
    for (let iteration = 1; iteration <= 24; iteration++) {
      const { policy, score } = plan;
      if (score + intercept < -slack) {
        if (k === lowerBound) lowerBound++;
        break;
      }
      advantages(otherMatrix, policy, scratch, seat === 1);
      let floorEV = seat === 0 ? -0.5 + 1.5 * policy.reduce((s, p, i) => s + prior[i] * p, 0) : 0.5;
      for (const g of scratch) floorEV -= Math.max(0, g);
      const floorLossBB = baseline.floorEV[seat] - floorEV;
      const fixedLossBB = base - dot(gain, policy);
      if (floorLossBB <= slack && fixedLossBB <= slack) {
        const rules = intervals(policy);
        const result: PreflopChart = {
          action: seat === 0 ? 'jam' : 'call',
          rules,
          pure: true,
          minimumProven: k === lowerBound,
          lowerBound,
          fixedEV: baseline.ev[seat] - fixedLossBB,
          floorEV,
          fixedLossBB,
          floorLossBB,
        };
        return { policy, result };
      }
      // Mix in the most violated constraint and optimize again. A search
      // timeout alone never proves a rule count impossible.
      const eta = 0.25 / Math.sqrt(iteration);
      let update = gain,
        offset = -base;
      if (floorLossBB >= fixedLossBB) {
        const response = scratch.map((x) => Number(x > 0));
        update = vector();
        advantages(ownMatrix, response, update, seat === 0);
        offset =
          (seat === 0 ? -0.5 : 0.5 - 1.5 * response.reduce((s, p, i) => s + prior[i] * p, 0)) -
          baseline.floorEV[seat];
      }
      for (let i = 0; i < N; i++) mix[i] += eta * (update[i] - mix[i]);
      intercept += eta * (offset - intercept);
      plan = candidates(mix, k)[k];
    }
  }
  // A mixed policy can be required at very small budgets. Preserve it exactly
  // instead of silently shipping a pure chart that failed a seat's audit.
  const rules = intervals(ours);
  const result: PreflopChart = {
    action: seat === 0 ? 'jam' : 'call',
    rules,
    pure: rules.every((r) => r.probability === 1),
    minimumProven: false,
    lowerBound,
    fixedEV: baseline.ev[seat],
    floorEV: baseline.floorEV[seat],
    fixedLossBB: 0,
    floorLossBB: 0,
  };
  return { policy: ours, result };
}

/**
 * Compress jam and call policies independently. Both the EV against the original
 * opponent and the worst-case EV must pass the requested per-seat loss budget.
 */
export function compressPreflop(input: PreflopInput & { maxLossBB?: number }): PreflopCompression {
  const { maxLossBB = 0.005 } = input;
  if (!Number.isFinite(maxLossBB) || maxLossBB < 0)
    throw new Error('maxLossBB must be finite and nonnegative');
  const baseline = solvePreflop(input);
  const { first, second } = payoffs(input.stackBB);
  const jam = Float64Array.from(baseline.hands.map((h) => h.jam)),
    call = Float64Array.from(baseline.hands.map((h) => h.call));
  const x = chart(0, baseline, jam, call, first, second, maxLossBB);
  const y = chart(1, baseline, call, jam, second, first, maxLossBB);
  const gain = vector();
  advantages(first, y.policy, gain, true);
  const ev = dot(gain, x.policy) - 0.5;
  return {
    stackBB: input.stackBB,
    maxLossBB,
    baselineEV: baseline.ev,
    baselineFloorEV: baseline.floorEV,
    jam: x.result,
    call: y.result,
    pairedEV: [ev, -ev],
    exploitability: Math.max(0, -(x.result.floorEV + y.result.floorEV) / 2),
  };
}
