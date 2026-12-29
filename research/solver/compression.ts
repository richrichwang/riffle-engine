import { cardName } from '../../shared/analyzer.js';
import { Matchups, type Solution, type Hand, type TreeNode } from './river.js';

type Seat = 0 | 1;
export type PlanStep = { line: string[]; action: string };
export type RangeRule = {
  /** Inclusive interval in showdown order, weak to strong. */
  hands: Hand[];
  plan: PlanStep[];
};
export type CompressionOptions = { seat?: Seat; retain?: number };
const code = ([a, b]: Hand) => Math.min(a, b) * 52 + Math.max(a, b);

export function minimumEV(ev: number, retain: number) {
  if (!Number.isFinite(retain) || retain <= 0 || retain > 1)
    throw new Error('Retention must be in (0, 1].');
  return ev - (1 - retain) * Math.abs(ev);
}

/** Find the fewest consecutive buckets in showdown order with a common
 * deterministic contingent plan per bucket. Ties use a fixed card order.
 * At an opponent node, sum over observed actions. At a hero node, choose
 * the best shared action for the WHOLE interval. Thus hero can never peek
 * at the opponent's private hand. Optimize across all interval boundaries.
 * Compare EV against the solved opponent and a fresh best response. */
export function compressStrategy(sol: Solution, options: CompressionOptions = {}) {
  const { seat: p = 0, retain = 0.99 } = options;
  if (p !== 0 && p !== 1) throw new Error('Expected seat 0 or 1.');
  const q: Seat = p === 0 ? 1 : 0;
  const { spot, hands, root } = sol;
  const baseEV = sol.ev[p],
    targetEV = minimumEV(baseEV, retain);
  const half = spot.pot / 2;
  const match = new Matchups(spot.board, hands);
  const strategies = sol.decisions.map((d) => sol.strategy(d));
  const weights = spot.ranges.map((r) => Float64Array.from(r, (x) => x.weight));
  const masses = match.compatible(p, weights[q]);
  const order = hands[p]
    .map((_, k) => k)
    .filter(
      (k) =>
        weights[p][k] > 0 &&
        masses[k] > 0 &&
        hands[q].some((h, j) => weights[q][j] > 0 && !h.some((c) => hands[p][k].includes(c))),
    )
    .sort(
      (i, j) =>
        match.strength[p][i] - match.strength[p][j] || code(hands[p][i]) - code(hands[p][j]),
    );
  const n = order.length;
  const deals = order.reduce((s, k) => s + weights[p][k] * masses[k], 0);
  if (!n || !(deals > 0 && Number.isFinite(deals))) throw new Error('No reachable hands.');
  const tol = 1e-10 * Math.max(1, Math.abs(baseEV), spot.pot);

  // Each leaf stores a prefix sum of unnormalized counterfactual chip
  // contributions. Reaching a hero branch does not multiply by the old
  // strategy. Those choices will be recomputed as part of the plan.
  type Score = (lo: number, hi: number, plan?: PlanStep[]) => number;
  function compile(node: TreeNode, reach: Float64Array, line: string[]): Score {
    if (node.kind !== 'decision') {
      const v = node.kind === 'showdown' ? match.showdown(p, reach) : match.compatible(p, reach);
      const factor =
        node.kind === 'showdown' ? node.amount : node.folder === p ? -node.loss : node.loss;
      const pref = new Float64Array(n + 1);
      for (let i = 0; i < n; i++) {
        const k = order[i];
        pref[i + 1] = pref[i] + (v[k] * factor * weights[p][k]) / deals;
      }
      return (l, r) => pref[r] - pref[l];
    }
    const children = node.children.map((ch, a) =>
      compile(ch, node.player === p ? reach : reach.map((w, k) => w * strategies[node.id][k][a]), [
        ...line,
        node.actions[a],
      ]),
    );
    if (node.player === q)
      return (l, r, plan) => {
        let value = 0;
        for (const branch of children) value += branch(l, r, plan);
        return value;
      };
    return (l, r, plan) => {
      let best = -Infinity,
        index = 0;
      for (let a = 0; a < children.length; a++) {
        const value = children[a](l, r);
        if (value > best) {
          best = value;
          index = a;
        }
      }
      if (plan) {
        plan.push({ line, action: node.actions[index] });
        children[index](l, r, plan);
      }
      return best;
    };
  }
  const score = compile(root, weights[q], []);
  const payoff = Array.from({ length: n + 1 }, (_, r) => {
    const values = new Float64Array(r);
    for (let l = 0; l < r; l++) values[l] = score(l, r);
    return values;
  });
  let prev = new Float64Array(n + 1).fill(-Infinity);
  prev[0] = 0;
  const cuts: Int32Array[] = [];
  const frontier: { count: number; ev: number }[] = [];
  for (let count = 1; count <= n; count++) {
    const next = new Float64Array(n + 1).fill(-Infinity),
      cut = new Int32Array(n + 1);
    for (let r = count; r <= n; r++) {
      for (let l = count - 1; l < (count === 1 ? 1 : r); l++) {
        const v = prev[l] + payoff[r][l];
        if (v > next[r]) {
          next[r] = v;
          cut[r] = l;
        }
      }
    }
    cuts.push(cut);
    prev = next;
    const ev = half + next[n];
    frontier.push({ count, ev });
    if (ev + tol >= targetEV) break;
  }
  const rules: RangeRule[] = [];
  const policy = Array.from({ length: hands[p].length }, () => new Map<number, number>());
  let r = n;
  for (let k = cuts.length - 1; k >= 0; k--) {
    const l = cuts[k][r],
      ids = order.slice(l, r),
      plan: PlanStep[] = [];
    score(l, r, plan);
    for (const step of plan) {
      let node: TreeNode = root;
      for (const action of step.line) {
        if (node.kind !== 'decision') throw new Error('Invalid plan.');
        node = node.children[node.actions.indexOf(action)];
      }
      if (node.kind !== 'decision') throw new Error('Missing plan action.');
      for (const i of ids) policy[i].set(node.id, node.actions.indexOf(step.action));
    }
    rules.unshift({ hands: ids.map((i) => hands[p][i]), plan });
    r = l;
  }
  // Independent replay from the OTHER seat. At its decisions sum
  // over hidden hero hands before maximizing, including off-policy lines.
  function replay(compressed: boolean | 'mixed', respond: boolean) {
    function visit(node: TreeNode, reach: Float64Array): Float64Array {
      if (node.kind !== 'decision') {
        const v = node.kind === 'showdown' ? match.showdown(q, reach) : match.compatible(q, reach);
        const factor =
          node.kind === 'showdown' ? node.amount : node.folder === q ? -node.loss : node.loss;
        return v.map((x) => x * factor);
      }
      const values = new Float64Array(hands[q].length);
      if (node.player === q && respond) values.fill(-Infinity);
      node.children.forEach((branch, a) => {
        const after =
          node.player === q
            ? reach
            : reach.map(
                (w, i) =>
                  w *
                  (compressed === 'mixed'
                    ? (mixed[i].get(node.id)?.[a] ?? 0)
                    : compressed
                      ? Number(policy[i].get(node.id) === a)
                      : strategies[node.id][i][a]),
              );
        const child = visit(branch, after);
        for (let j = 0; j < values.length; j++) {
          if (node.player === p) values[j] += child[j];
          else if (respond) values[j] = Math.max(values[j], child[j]);
          else values[j] += child[j] * strategies[node.id][j][a];
        }
      });
      return values;
    }
    return half - visit(root, weights[p]).reduce((s, x, j) => s + x * weights[q][j], 0) / deals;
  }
  const ev = replay(true, false);
  if (
    !Number.isFinite(ev) ||
    Math.abs(ev - frontier[frontier.length - 1].ev) > tol ||
    ev + tol < targetEV
  )
    throw new Error('The compressed plan failed its replay. Check range weights and payoffs.');
  const floorEV = replay(true, true),
    originalFloorEV = replay(false, true);
  // A very compact pure plan may reveal hand strength. Try a second,
  // mixed plan. Group adjacent hands by similarity of REALIZATION weights,
  // then conditionalize at each decision. Split the largest distortion
  // first and test both on-policy value and the best-response floor.
  const own = sol.decisions.filter((d) => d.player === p);
  const steps = new Map<number, string[]>();
  const realized = new Map<number, number[][]>();
  const features = Array.from({ length: n }, () => [] as number[]);
  function encode(node: TreeNode, line: string[], reach: number[]) {
    if (node.kind !== 'decision') return;
    if (node.player === p) {
      const m = order.map((k, i) => strategies[node.id][k].map((v) => v * reach[i]));
      steps.set(node.id, line);
      realized.set(node.id, m);
      m.forEach((v, i) => features[i].push(...v));
    }
    node.children.forEach((child, a) =>
      encode(
        child,
        [...line, node.actions[a]],
        node.player === p ? reach.map((v, i) => v * strategies[node.id][order[i]][a]) : reach,
      ),
    );
  }
  encode(
    root,
    [],
    order.map(() => 1),
  );
  const prior = order.map((k) => (weights[p][k] * masses[k]) / deals);
  const mixed: Array<Map<number, number[]>> = hands[p].map(() => new Map());
  function group(l: number, r: number) {
    const ids = order.slice(l, r);
    const plan = own.map((d) => {
      const freq = d.actions.map(() => 0);
      for (let i = l; i < r; i++) {
        const v = realized.get(d.id)![i];
        for (let a = 0; a < v.length; a++) freq[a] += prior[i] * v[a];
      }
      const sum = freq.reduce((s, v) => s + v, 0);
      const mix = sum > 0 ? freq.map((v) => v / sum) : strategies[d.id][ids[0]];
      ids.forEach((k) => mixed[k].set(d.id, mix));
      return { line: steps.get(d.id)!, actions: d.actions, mix };
    });
    let gain = -1,
      cut = l;
    if (r - l > 1) {
      const sum = features[l].map(() => 0),
        left = features[l].map(() => 0);
      let mass = 0,
        lm = 0;
      for (let i = l; i < r; i++) {
        mass += prior[i];
        for (let j = 0; j < sum.length; j++) sum[j] += prior[i] * features[i][j];
      }
      for (let i = l; i < r - 1; i++) {
        lm += prior[i];
        let score = 0;
        for (let j = 0; j < sum.length; j++) {
          left[j] += prior[i] * features[i][j];
          score += (left[j] - (lm / mass) * sum[j]) ** 2;
        }
        score *= mass / Math.max(Number.MIN_VALUE, lm * (mass - lm));
        if (score > gain) {
          gain = score;
          cut = i + 1;
        }
      }
      if (cut <= l || gain === 0) cut = (l + r) >> 1;
    }
    return { l, r, gain, cut, rule: { hands: ids.map((i) => hands[p][i]), plan } };
  }
  const groups = [group(0, n)];
  const targetFloorEV = minimumEV(originalFloorEV, retain);
  function certify() {
    const floorEV = replay('mixed', true);
    if (floorEV + tol < targetFloorEV) return;
    const ev = replay('mixed', false);
    if (ev + tol < targetEV || !Number.isFinite(floorEV) || !Number.isFinite(ev)) return;
    return {
      ev,
      floorEV,
      targetFloorEV,
      ruleCount: groups.length,
      rules: groups.map((g) => g.rule),
    };
  }
  let protectedPlan = certify();
  while (!protectedPlan && groups.length < n) {
    let i = 0;
    for (let j = 1; j < groups.length; j++) if (groups[j].gain > groups[i].gain) i = j;
    const { l, r, cut } = groups[i];
    groups.splice(i, 1, group(l, cut), group(cut, r));
    protectedPlan = certify();
  }
  if (!protectedPlan) throw new Error('Could not certify the mixed strategy.');
  return {
    seat: p,
    retain,
    baseEV,
    targetEV,
    ev,
    protectedPlan,
    retention: baseEV > tol ? ev / baseEV : null,
    originalFloorEV,
    floorEV,
    additionalRisk: originalFloorEV - floorEV,
    handCount: n,
    ruleCount: rules.length,
    rules,
    frontier,
  };
}
export type CompressedStrategy = ReturnType<typeof compressStrategy>;

/** Look up an action without the solver or either player's hidden range. */
export function compressedAction(result: CompressedStrategy, hand: Hand, line: string[] = []) {
  const bucket = result.rules.find((rule) => rule.hands.some((h) => code(h) === code(hand)));
  if (!bucket) throw new Error('No reachable rule for ' + hand.map(cardName).join(' '));
  const step = bucket.plan.find(
    (step) => step.line.length === line.length && step.line.every((a, i) => a === line[i]),
  );
  if (!step) throw new Error('This action path is outside the compressed plan.');
  return step.action;
}

/** Read an unrounded protected mix from a serialized plan. */
export function compressedMix(result: CompressedStrategy, hand: Hand, line: string[] = []) {
  const bucket = result.protectedPlan.rules.find((rule) =>
    rule.hands.some((h) => code(h) === code(hand)),
  );
  if (!bucket) throw new Error('No reachable rule for ' + hand.map(cardName).join(' '));
  const step = bucket.plan.find(
    (step) => step.line.length === line.length && step.line.every((a, i) => a === line[i]),
  );
  if (!step) throw new Error('This path is not a decision for the compressed seat.');
  return { actions: step.actions.slice(), mix: step.mix.slice() };
}
