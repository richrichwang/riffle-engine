import { cardId } from '../../shared/analyzer.js';
import {
  Matchups,
  solveRiver,
  type DecisionNode,
  type Hand,
  type Solution,
  type TreeNode,
} from './river.js';
import { toSpot, type LabConfig } from './lab.js';
import {
  parseOpponentHistory,
  sizeBand,
  wagerContext,
  type Observation,
  type OpponentHistory,
} from './opponentHistory.js';
export {
  parseOpponentHistory,
  type CompletedHand,
  type Observation,
  type OpponentHistory,
} from './opponentHistory.js';

type Seat = 0 | 1;
type Policy = number[][][];
export type OpponentOptions = {
  opponent: string;
  history: OpponentHistory;
  line: string[];
  hero?: string;
  /** Number of opportunities assigned to the baseline frequency. Default 24. */
  priorWeight?: number;
  /** Require this many distinct opportunities before an adjustment. Default 10. */
  minSamples?: number;
  /** Allowed deterioration in expected chips against a perfect response
   * across all original deals. Default 1% of the starting pot. */
  riskBudget?: number;
};
export type OpponentConfig = Omit<LabConfig, 'group' | 'interval'> & OpponentOptions;

function indexHistory(history: OpponentHistory, name: string, seat: Seat) {
  const hands = new Set<string>();
  const buckets = new Map<string, Map<string, Observation>>();
  const position = seat === 0 ? 'oop' : 'ip';
  for (const row of parseOpponentHistory(history)) {
    if (row.player !== name) continue;
    hands.add(row.handId);
    if (row.street !== 'river' || row.position !== position) continue;
    const key = row.facing + '-' + sizeBand(row.facingSize);
    let bucket = buckets.get(key);
    if (!bucket) buckets.set(key, (bucket = new Map()));
    // One opportunity per hand per context. Prevent importing the same hand
    // twice, or a sequence of repeated raises, from inflating the evidence.
    if (!bucket.has(row.handId)) bucket.set(row.handId, row);
  }
  return { historyCount: hands.size, buckets };
}

function interval(count: number, n: number): [number, number] {
  if (!n) return [0, 1];
  // Wilson score interval on the raw observation rate, before shrinkage.
  const z = 1.959963984540054,
    p = count / n,
    half = z * Math.sqrt(n * p * (1 - p) + (z * z) / 4);
  const center = count + (z * z) / 2,
    scale = n + z * z;
  return [Math.max(0, (center - half) / scale), Math.min(1, (center + half) / scale)];
}

/** Keep all probability that can remain on its original action. Move only
 * surplus to actions with a deficit, in proportion to their deficits.
 * This reaches the learned aggregate without flattening every combo. */
function shift(rows: number[][], baseline: number[], target: number[]) {
  const remove = baseline.map((q, i) => (q > target[i] ? (q - target[i]) / q : 0));
  const add = baseline.map((q, i) => Math.max(0, target[i] - q));
  const deficit = add.reduce((s, v) => s + v, 0);
  if (!deficit) return rows;
  return rows.map((row) => {
    const moved = row.reduce((s, p, i) => s + p * remove[i], 0);
    return row.map((p, i) => p * (1 - remove[i]) + moved * (add[i] / deficit));
  });
}

type NodeEstimate = {
  line: string[];
  actions: string[];
  samples: number;
  counts: number[];
  intervals: [number, number][];
  baseline: number[];
  posterior: number[];
  active: boolean;
  usedStartingHeroRange: boolean;
};

function estimate(
  node: DecisionNode,
  line: string[],
  pot: number,
  index: ReturnType<typeof indexHistory>,
  strategy: number[][],
  mass: Float64Array,
  weight: number,
  minSamples: number,
) {
  const { facing, facingSize, committed } = wagerContext(line, pot);
  const bucket = index.buckets.get(facing + '-' + sizeBand(facingSize));
  const total = mass.reduce((s, v) => s + v, 0);
  const actions = node.actions;
  const counts = actions.map(() => 0);
  const baseline = actions.map((_, i) =>
    total > 0 ? mass.reduce((sum, m, j) => sum + (m / total) * strategy[j][i], 0) : 0,
  );
  const sizes = actions.map((a) =>
    a.startsWith('bet ') || a.startsWith('raise ')
      ? (Number(a.split(' ').at(-1)) - committed) / (pot + 2 * committed)
      : 0,
  );
  if (bucket && actions.length > 1) {
    for (const row of bucket.values()) {
      let i = actions.indexOf(row.action);
      if (row.size > 0) {
        let nearest = Infinity;
        sizes.forEach((size, k) => {
          if (size > 0 && Math.abs(size - row.size) < nearest) {
            nearest = Math.abs(size - row.size);
            i = k;
          }
        });
        // Where the tree disallows a further raise, retain that continuing
        // hand as a call. Dropping raises would overestimate fold equity.
        if (i < 0 && row.action === 'raise') i = actions.indexOf('call');
      }
      if (i >= 0) counts[i]++;
    }
  }
  const samples = counts.reduce((s, v) => s + v, 0);
  const intervals = counts.map((n) => interval(n, samples));
  const active =
    total > 0 &&
    samples >= minSamples &&
    intervals.some(([lo, hi], i) => baseline[i] < lo - 1e-12 || baseline[i] > hi + 1e-12);
  const posterior = active
    ? baseline.map((q, i) => (q * weight + counts[i]) / (weight + samples))
    : baseline.slice();
  return { line, actions, samples, counts, intervals, baseline, posterior, active };
}

function locate(root: DecisionNode, line: string[]) {
  let node: TreeNode = root;
  if (!Array.isArray(line)) throw new Error('Supply a river line, or [] to act first.');
  for (const step of line) {
    if (node.kind !== 'decision' || !node.actions.includes(step))
      throw new Error('Unknown river action ' + step);
    node = node.children[node.actions.indexOf(step)];
  }
  if (node.kind !== 'decision') throw new Error('Choose a decision before the hand ends.');
  return node;
}
const key = (hand: number[]) =>
  hand
    .slice()
    .sort((a, b) => a - b)
    .join(',');
const bestIndex = (values: number[]) => values.indexOf(Math.max(...values));

/** Condition a fixed river model on observed tendencies. The best response
 * averages over hidden opposing hands before optimizing each hero decision.
 * The supplied solution remains untouched. */
export function adaptRiver(sol: Solution, options: OpponentOptions) {
  const {
    line,
    hero,
    history,
    priorWeight = 24,
    minSamples = 10,
    riskBudget = sol.spot.pot * 0.01,
  } = options;
  const opponent = options.opponent?.trim();
  if (!opponent) throw new Error('Supply an opponent alias.');
  if (
    !Number.isFinite(priorWeight) ||
    priorWeight <= 0 ||
    !Number.isSafeInteger(minSamples) ||
    minSamples < 1
  )
    throw new Error('Use a positive prior weight and a positive integer sample minimum.');
  if (!Number.isFinite(riskBudget) || riskBudget < 0)
    throw new Error('Risk budget must be a nonnegative chip amount.');
  const target = locate(sol.root, line),
    player = target.player,
    villain = player === 0 ? 1 : 0;
  const index = indexHistory(history, opponent, villain);
  const { spot, hands } = sol;
  const match = new Matchups(spot.board, hands);
  // Subtracting blocked weights can leave a roundoff residue when a
  // hand blocks every possible opponent. Recount near-zero denominators
  // directly before conditioning or reporting an observation.
  function support(p: Seat, reach: Float64Array) {
    const mass = match.compatible(p, reach);
    const total = reach.reduce((sum, w) => sum + w, 0);
    if (!total) return mass;
    for (let k = 0; k < mass.length; k++) {
      if (mass[k] > total * 1e-12) continue;
      const hand = hands[p][k];
      mass[k] = 0;
      for (const [j, [a, b]] of hands[1 - p].entries())
        if (!hand.includes(a) && !hand.includes(b)) mass[k] += reach[j];
    }
    return mass;
  }
  const weights = spot.ranges.map((range) => Float64Array.from(range, (r) => r.weight));
  const base = sol.decisions.map((n) => sol.strategy(n));
  const model = base.slice(),
    response = base.slice();
  const nodes: NodeEstimate[] = [];
  let targetReach: Float64Array[] = weights;

  // Fit one public model for all hero hands. The selected hero combo cannot
  // affect which hands the modeled opponent would choose to bluff or fold.
  function learn(node: TreeNode, path: string[], reach: Float64Array[]) {
    if (node.kind !== 'decision') return;
    if (node === target) targetReach = reach;
    const p = node.player;
    if (p === villain) {
      // A profitable change may require betting when the original hero
      // never bets. The responding range is then undefined under the old
      // policy. For that branch only, back off to hero's starting range.
      const compatible = (own: Float64Array) =>
        support(villain, own).map((w, j) => w * reach[villain][j]);
      let mass = compatible(reach[player]);
      const usedStartingHeroRange = !mass.some((w) => w > 0);
      if (usedStartingHeroRange) mass = compatible(weights[player]);
      const stats = estimate(
        node,
        path,
        spot.pot,
        index,
        base[node.id],
        mass,
        priorWeight,
        minSamples,
      );
      nodes.push({ ...stats, usedStartingHeroRange });
      if (stats.active) model[node.id] = shift(base[node.id], stats.baseline, stats.posterior);
    }
    for (const [a, action] of node.actions.entries()) {
      if (path.length < line.length && action !== line[path.length]) continue;
      const child = reach.slice();
      child[p] = reach[p].map((w, j) => w * model[node.id][j][a]);
      learn(node.children[a], [...path, action], child);
    }
  }
  learn(sol.root, [], weights);
  const matchedNodes = nodes.filter((x) => x.active).length;

  const modelMass = support(player, targetReach[villain]);
  const prior = support(player, weights[villain]);
  const participation = prior.map((m, k) =>
    m > 0 && weights[player][k] > 0
      ? (targetReach[player][k] / weights[player][k]) * (modelMass[k] / m)
      : 0,
  );
  const decisionValues: Float64Array[] = [];
  function walk(
    node: TreeNode,
    p: Seat,
    oppReach: Float64Array,
    policy: Policy,
    mode: 'fixed' | 'adapt' | 'best',
  ): Float64Array {
    if (node.kind === 'showdown') return match.showdown(p, oppReach).map((x) => x * node.amount);
    if (node.kind === 'fold')
      return match
        .compatible(p, oppReach)
        .map((x) => x * (node.folder === p ? -node.loss : node.loss));
    const rows = policy[node.id];
    const own = p === node.player;
    const values = node.children.map((c, a) =>
      walk(c, p, own ? oppReach : oppReach.map((w, j) => w * rows[j][a]), policy, mode),
    );
    if (own && mode === 'adapt') {
      if (node === target) decisionValues.push(...values);
      response[node.id] = rows.map((row, k) => {
        if (!matchedNodes || participation[k] <= 1e-10) return row;
        const ev = values.map((v) => v[k]),
          best = bestIndex(ev);
        // Leave indifferent decisions in their original mix.
        if (ev[best] - ev.reduce((s, v, a) => s + row[a] * v, 0) <= modelMass[k] * spot.pot * 1e-12)
          return row;
        return row.map((_, a) => Number(a === best));
      });
    }
    const mix = mode === 'adapt' ? response[node.id] : rows;
    const result = new Float64Array(hands[p].length);
    for (let k = 0; k < result.length; k++) {
      if (own && mode === 'best') result[k] = Math.max(...values.map((v) => v[k]));
      else
        for (let a = 0; a < values.length; a++) result[k] += values[a][k] * (own ? mix[k][a] : 1);
    }
    return result;
  }
  const before = walk(target, player, targetReach[villain], model, 'fixed');
  const after = walk(target, player, targetReach[villain], model, 'adapt');

  // How much can the new policy lose against the unmodified solver?
  let root: TreeNode = sol.root;
  let originalReach = weights[villain];
  for (const step of line) {
    const d = root as DecisionNode;
    const i = d.actions.indexOf(step);
    if (d.player === villain) originalReach = originalReach.map((w, k) => w * base[d.id][k][i]);
    root = d.children[i];
  }
  const originalMass = support(player, originalReach);
  const oldUnchanged = walk(target, player, originalReach, base, 'fixed');
  const newUnchanged = walk(target, player, originalReach, response, 'fixed');
  const fold = target.children.find((c) => c.kind === 'fold');
  const offset = fold ? fold.loss : spot.pot / 2;
  // One-sided safety check over the ENTIRE river tree, including off-path
  // decisions. The adversary may ignore the fitted model completely.
  const deals = prior.reduce((sum, m, k) => sum + m * weights[player][k], 0);
  function floor(policy: Policy) {
    const best = walk(sol.root, villain, weights[player], policy, 'best');
    return spot.pot / 2 - best.reduce((s, v, k) => s + v * weights[villain][k], 0) / deals;
  }
  const baselineFloor = floor(base);

  const adaptedFloor = matchedNodes ? floor(response) : baselineFloor;

  // A single coin chooses a complete strategy, not a fresh plan at each
  // node. Condition the coin's probability on our earlier actions to make
  // the exported behavioral policy realization-equivalent to that lottery.
  function mixPlan(lambda: number) {
    const mixed = base.slice();
    function visit(d: TreeNode, prob: Float64Array) {
      if (d.kind !== 'decision') return;
      if (d.player !== player) {
        for (const c of d.children) visit(c, prob);
        return;
      }
      const old = base[d.id],
        fresh = response[d.id];
      const policy = (mixed[d.id] = old.map((row, k) =>
        row.map((p, a) => (1 - prob[k]) * p + prob[k] * fresh[k][a]),
      ));
      d.children.forEach((c, a) => {
        if (c.kind === 'decision')
          visit(
            c,
            prob.map((w, k) => (policy[k][a] > 0 ? (w * fresh[k][a]) / policy[k][a] : 0)),
          );
      });
    }
    visit(target, new Float64Array(hands[player].length).fill(lambda));
    return mixed;
  }
  // Worst-case EV is the minimum of affine functions of lambda, hence
  // concave. Feasible weights form an interval containing the baseline.
  let guarded = matchedNodes ? response : base,
    guardedFloor = adaptedFloor,
    adaptationWeight = matchedNodes ? 1 : 0;
  if (adaptedFloor < baselineFloor - riskBudget) {
    let upper = 1;
    adaptationWeight = 0;
    guardedFloor = baselineFloor;
    guarded = base;
    for (let iteration = 0; iteration < 24; iteration++) {
      const mid = (adaptationWeight + upper) / 2,
        candidate = mixPlan(mid),
        value = floor(candidate);
      if (value >= baselineFloor - riskBudget) {
        adaptationWeight = mid;
        guardedFloor = value;
        guarded = candidate;
      } else upper = mid;
    }
  }
  const safety = { baselineFloor, adaptedFloor, guardedFloor, adaptationWeight, riskBudget };
  const continuations: {
    line: string[];
    actions: string[];
    rows: { hand: Hand; adaptedMix: number[]; guardedMix: number[] }[];
  }[] = [];
  function collect(d: TreeNode, path: string[]) {
    if (d.kind !== 'decision') return;
    if (d.player === player && d !== target)
      continuations.push({
        line: path,
        actions: d.actions,
        rows: hands[player].map((hand, k) => ({
          hand,
          adaptedMix: response[d.id][k],
          guardedMix: guarded[d.id][k],
        })),
      });
    d.children.forEach((c, a) => collect(c, [...path, d.actions[a]]));
  }
  collect(target, line);
  const rows = hands[player].flatMap((hand: Hand, k) => {
    if (!(participation[k] > 1e-10)) return [];
    const mass = modelMass[k];
    const actionEV = decisionValues.map((v) => v[k] / mass + offset);
    const baselineEV = before[k] / mass + offset,
      adaptedEV = after[k] / mass + offset;
    const costIfWrong =
      originalMass[k] > prior[k] * 1e-10
        ? (oldUnchanged[k] - newUnchanged[k]) / originalMass[k]
        : null;
    const guardedGain = adaptationWeight * (adaptedEV - baselineEV);
    return [
      {
        hand,
        baselineMix: base[target.id][k],
        adaptedMix: response[target.id][k],
        baselineEV,
        adaptedEV,
        gain: adaptedEV - baselineEV,
        actionEV,
        best: bestIndex(actionEV),
        lineProbability: participation[k],
        costIfWrong,
        guardedMix: guarded[target.id][k],
        guardedEV: baselineEV + guardedGain,
        guardedGain,
        guardedCostIfWrong: costIfWrong === null ? null : adaptationWeight * costIfWrong,
      },
    ];
  });
  const wanted = hero?.trim() ? key(hero.trim().split(/\s+/).map(cardId)) : undefined;
  const initial = wanted ? rows.findIndex((r) => key(r.hand) === wanted) : 0;
  if (initial < 0 || !rows.length)
    throw new Error('No matching hand reaches the selected decision. Check the range and actions.');

  return {
    opponent,
    player,
    actions: target.actions,
    historyCount: index.historyCount,
    matchedNodes,
    iterations: sol.iterations,
    exploitability: sol.exploitability,
    rows,
    initial,
    nodes,
    safety,
    continuations,
    priorWeight,
    minSamples,
  };
}
export function runOpponentLab(
  config: OpponentConfig,
  solver: (...args: Parameters<typeof solveRiver>) => Solution = solveRiver,
) {
  const sol = solver(toSpot(config), config.iterations, {
    averaging: 'adaptive',
    targetExploitability: config.targetExploitability,
  });
  return adaptRiver(sol, config);
}
export type OpponentReport = ReturnType<typeof runOpponentLab>;
