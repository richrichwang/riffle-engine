import { cardName } from '../../shared/analyzer.js';
import { solveRiverAuto } from './backend.js';
import { toSpot, type LabConfig } from './lab.js';
import {
  Matchups,
  buildTree,
  validateSpot,
  type DecisionNode,
  type Solution,
  type TreeNode,
} from './river.js';

export type SizingConfig = Omit<LabConfig, 'group' | 'interval' | 'hero' | 'addWagers'> & {
  /** Total chips committed this street after the observed bet or raise. */
  total: number;
};

export type SizingRow = {
  hand: string;
  /** Fraction of all visits to this line in the expanded game. */
  weight: number;
  actionEV: number[];
  exact: number[];
  nearest: number[] | null;
  mapped: number[] | null;
  exactEV: number;
  mappedEV: number | null;
  delta: number | null;
};

const totalOf = (action: string) => Number(action.split(' ').at(-1));
function nearestWager(actions: string[], total: number) {
  const distance = (s: string) => Math.abs(totalOf(s) - total);
  return actions
    .filter((s) => s.startsWith('bet ') || s.startsWith('raise to '))
    .sort((a, b) => distance(a) - distance(b) || totalOf(a) - totalOf(b))[0];
}

/** Joint reach with private card removal. Keep the two posteriors separate until
 * the selected action, including the probability that hero took the earlier line. */
function response(solution: Solution, line: string[], match: Matchups) {
  const { spot, root, iterations, ev, exploitability, decisions } = solution;
  const mass = spot.ranges.map((r) => Float64Array.from(r, (w) => w.weight));
  const reach = mass.map((v) => v.slice());
  let node = root;
  for (const label of line) {
    const a = node.actions.indexOf(label);
    const child: TreeNode | undefined = node.children[a];
    if (child?.kind !== 'decision') throw new RangeError('Unknown action ' + label);
    const policy = solution.strategy(node);
    const r = reach[node.player];
    for (let j = 0; j < r.length; j++) r[j] *= policy[j][a];
    node = child;
  }
  const p = node.player,
    q = 1 - p;
  // Subtracting blockers can leave roundoff for a fully blocked hand.
  // Recount tiny cells directly before interpreting any positive reach as evidence.
  function compatible(weights: Float64Array) {
    const threshold = weights.reduce((s, w) => s + w, 0) * 1e-10;
    return match.compatible(p, weights).map((w, i) => {
      if (w > threshold || threshold === 0) return w;
      const [a, b] = solution.hands[p][i];
      return weights.reduce((s, v, j) => {
        const [x, y] = solution.hands[q][j];
        return a === x || b === x || a === y || b === y ? s : s + v;
      }, 0);
    });
  }
  const prior = compatible(mass[q]);
  const other = compatible(reach[q]);
  const deals = prior.reduce((s, w, i) => s + Math.max(0, w) * mass[p][i], 0);
  const weight = other.map((w, i) => Math.max(0, w) * reach[p][i]);
  const visits = weight.reduce((s, w) => s + w, 0);
  const supported = (i: number) => prior[i] > 0 && weight[i] > 1e-10 * prior[i] * mass[p][i];
  return {
    node,
    supported,
    policy: solution.strategy(node),
    weights: reach[q],
    other,
    weight,
    visits,
    stats: { iterations, ev, exploitability, decisions: decisions.length, reach: visits / deals },
  };
}

// Value each response once against the expanded game's posterior and continuation.
// Future decisions for both players stay fixed across the two comparisons.
function priceResponses(solution: Solution, match: Matchups, at: ReturnType<typeof response>) {
  const { node, weights, other } = at;
  const p = node.player;
  function walk(child: TreeNode, reach: Float64Array): Float64Array {
    if (child.kind === 'fold')
      return match
        .compatible(p, reach)
        .map((w) => w * (child.folder === p ? -child.loss : child.loss));
    if (child.kind === 'showdown') return match.showdown(p, reach).map((w) => w * child.amount);
    const policy = solution.strategy(child);
    const out = new Float64Array(other.length);
    child.children.forEach((next, a) => {
      const values = walk(next, child.player === p ? reach : reach.map((w, j) => w * policy[j][a]));
      for (let i = 0; i < out.length; i++)
        out[i] += values[i] * (child.player === p ? policy[i][a] : 1);
    });
    return out;
  }
  const fold = node.children.find((c) => c.kind === 'fold')!;
  const values = node.children.map((c) => walk(c, weights));
  return (i: number) =>
    values.map((v, a) => (node.actions[a] === 'fold' ? 0 : v[i] / other[i] + fold.loss));
}

const dot = (p: number[], v: number[]) => p.reduce((s, x, i) => s + x * v[i], 0);

/** Compare the policy from the closest abstraction with the policy after
 * adding one observed wager at this path. Both are priced at the observed size. */
export function runSizingAudit(
  config: SizingConfig,
  solve: (...args: Parameters<typeof solveRiverAuto>) => Solution = solveRiverAuto,
) {
  if ('addWagers' in config && config.addWagers !== undefined)
    throw new RangeError('Use line and total for one wager, or addWagers with a numeric river spot');
  const spot = toSpot(config);
  const { iterations, targetExploitability, line, total } = config;
  const expanded = { ...spot, addWagers: [{ line, total }] };
  validateSpot(spot, iterations);
  buildTree(expanded); // Validate the entire path and raise legality before either solve.
  let parent: DecisionNode = buildTree(spot).root;
  for (const label of line) parent = parent.children[parent.actions.indexOf(label)] as DecisionNode;
  const nearest = nearestWager(parent.actions, total);
  if (!nearest)
    throw new RangeError('The original menu needs a wager to compare with at this line');
  const observed = (nearest.startsWith('bet ') ? 'bet ' : 'raise to ') + total;
  const options = { averaging: 'adaptive', targetExploitability } as const;
  const original = solve(spot, iterations, options);
  const solution = observed === nearest ? original : solve(expanded, iterations, options);
  const match = new Matchups(spot.board, solution.hands);
  const base = response(original, [...line, nearest], match);
  const exact = response(solution, [...line, observed], match);
  const player = exact.node.player;
  const actions = exact.node.actions,
    baseActions = base.node.actions;
  // When the observed bet puts the bettor all in, the largest legal commitment
  // is a call. Multiple raises can collapse onto one legal response.
  const responseMap = baseActions.map((label) =>
    label.startsWith('raise to ') ? (nearestWager(actions, totalOf(label)) ?? 'call') : label,
  );
  const prices = priceResponses(solution, match, exact);
  const rows: SizingRow[] = [];
  let covered = 0,
    exactSum = 0,
    mappedSum = 0;
  solution.hands[player].forEach((h, i) => {
    if (!exact.supported(i)) return;
    const actionEV = prices(i);
    const policy = exact.policy[i];
    const exactEV = dot(policy, actionEV);
    const weight = exact.weight[i] / exact.visits;
    const row: SizingRow = {
      hand: h.map(cardName).join(''),
      weight,
      actionEV,
      exact: policy,
      exactEV,
      nearest: null,
      mapped: null,
      mappedEV: null,
      delta: null,
    };
    if (base.supported(i)) {
      const mapped = actions.map(() => 0);
      base.policy[i].forEach((x, a) => {
        mapped[actions.indexOf(responseMap[a])] += x;
      });
      const mappedEV = dot(mapped, actionEV);
      Object.assign(row, { nearest: base.policy[i], mapped, mappedEV, delta: exactEV - mappedEV });
      covered += weight;
      exactSum += weight * exactEV;
      mappedSum += weight * mappedEV;
    }
    rows.push(row);
  });
  const impact = (r: SizingRow) => (r.delta === null ? -1 : Math.abs(r.delta) * r.weight);
  rows.sort((a, b) => impact(b) - impact(a));
  return {
    config,
    player,
    observed,
    nearest,
    actions,
    baseActions,
    responseMap,
    base: base.stats,
    exact: exact.stats,
    coverage: Math.min(1, covered),
    exactEV: covered > 0 ? exactSum / covered : null,
    mappedEV: covered > 0 ? mappedSum / covered : null,
    delta: covered > 0 ? (exactSum - mappedSum) / covered : null,
    rows,
  };
}

export type SizingReport = ReturnType<typeof runSizingAudit>;
