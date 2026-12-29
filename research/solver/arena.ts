import { riverBackend, solveRiverAuto } from './backend.js';
import { compressStrategy, type CompressedStrategy } from './compression.js';
import { toSpot, type LabConfig } from './lab.js';
import { Matchups, type Hand, type Solution, type TreeNode } from './river.js';

type Pair = [number, number];
type Game = Pick<Solution, 'spot' | 'root' | 'decisions' | 'hands'>;
export type ArenaConfig = Omit<LabConfig, 'group' | 'interval' | 'line' | 'hero'> & {
  retain?: number;
  averaging?:
    | 'tapered'
    | 'predictive'
    | 'stable'
    | 'refined'
    | 'accelerated'
    | 'balanced'
    | 'adaptive'
    | 'standard'
    | 'cubic'
    | 'recent';
  recencyBudget?: number;
};
export type ArenaPolicy = {
  name: string;
  /** One row per acting hand in game.hands order, one probability per legal action. */
  strategy: Solution['strategy'];
  /** Optional counts of strategic groups for OOP, IP. */
  groups?: Pair;
};

/** Replay each policy in both seats with exactly the same deal distribution.
 * Opponents know the policy, never the other player's private hand. */
export function evaluateArena(game: Game, policies: ArenaPolicy[]) {
  if (!policies.length) throw new Error('Provide at least one policy.');
  const { spot, hands, decisions, root } = game;
  const names = new Set<string>();
  // A callback is invoked once per node. All opponents see the same fixed policy.
  const tables = policies.map(({ name, strategy }) => {
    if (!name.trim() || names.has(name)) throw new Error('Use distinct, nonempty policy names.');
    names.add(name);
    return decisions.map((d) => {
      const rows = strategy(d);
      const invalid = () =>
        new Error('Invalid action probabilities for ' + name + ' at node ' + d.id);
      if (rows?.length !== hands[d.player].length) throw invalid();
      return Array.from(rows, (row) => {
        if (row?.length !== d.actions.length) throw invalid();
        const copy = Array.from(row);
        const sum = copy.reduce((s, p) => s + p, 0);
        if (copy.some((p) => !Number.isFinite(p) || p < 0 || p > 1) || Math.abs(sum - 1) > 1e-9)
          throw invalid();
        return copy.map((p) => p / sum);
      });
    });
  });
  const match = new Matchups(spot.board, hands);
  const weights = spot.ranges.map((r) => Float64Array.from(r, (h) => h.weight));
  const counts = weights.map((w) => w.map((x) => Number(x > 0)));
  const links = counts.map((w, p) => {
    const opponent = match.compatible(p === 0 ? 0 : 1, counts[1 - p]);
    return w.map((alive, i) => alive * opponent[i]);
  });
  const deals = links[0].reduce((s, n) => s + n, 0);
  const reachable: Pair = [links[0].filter(Boolean).length, links[1].filter(Boolean).length];
  const mass = match.compatible(0, weights[1]).reduce((s, w, i) => s + w * weights[0][i], 0);
  if (!(mass > 0 && Number.isFinite(mass))) throw new Error('Expected compatible weighted hands.');

  // Fix a policy for seat p. Every challenger and an unrestricted best
  // response share the terminal sweep. Only the fixed player's reach is
  // threaded downward. The challenger can then choose actions by private
  // hand after summing over all compatible hidden hands.
  function play(fixed: number, p: 0 | 1) {
    const q = p === 0 ? 1 : 0;
    const br = policies.length;
    function visit(d: TreeNode, reach: Float64Array): Float64Array[] {
      if (d.kind !== 'decision') {
        const value = d.kind === 'showdown' ? match.showdown(q, reach) : match.compatible(q, reach);
        const factor = d.kind === 'showdown' ? d.amount : d.folder === q ? -d.loss : d.loss;
        for (let k = 0; k < value.length; k++) value[k] *= factor;
        return Array<Float64Array>(br + 1).fill(value);
      }
      const scores = Array.from({ length: br + 1 }, () => new Float64Array(hands[q].length));
      if (d.player === q) scores[br].fill(-Infinity);
      d.children.forEach((child, a) => {
        const next = d.player === p ? reach.map((w, i) => w * tables[fixed][d.id][i][a]) : reach;
        const values = visit(child, next);
        scores.forEach((row, k) => {
          for (let i = 0; i < row.length; i++) {
            if (d.player === p) row[i] += values[k][i];
            else if (k === br) row[i] = Math.max(row[i], values[k][i]);
            else row[i] += values[k][i] * tables[k][d.id][i][a];
          }
        });
      });
      return scores;
    }
    const ev = visit(root, weights[p]).map(
      (row) => spot.pot / 2 + row.reduce((s, v, i) => s + weights[q][i] * v, 0) / mass,
    );
    return { floor: spot.pot - ev[br], ev };
  }

  const oop = policies.map((_, i) => play(i, 0));
  const ip = policies.map((_, i) => play(i, 1));
  const matrix = policies.map((_, i) =>
    policies.map((_, j) => {
      // Row i's earnings in each seat versus column j. Swapping strategies
      // leaves private ranges and their weights attached to their seats.
      const ev: Pair = [ip[j].ev[i], oop[j].ev[i]];
      const edge = (ev[0] + ev[1] - spot.pot) / 2;
      return { ev, edge: i === j ? 0 : edge };
    }),
  );
  const profiles = policies.map(({ name, groups }, i) => {
    const floorEV: Pair = [oop[i].floor, ip[i].floor];
    const exploitability = Math.max(0, (spot.pot - floorEV[0] - floorEV[1]) / 2);
    return { name, groups: groups ?? null, selfEV: matrix[i][i].ev, floorEV, exploitability };
  });
  return { deals, hands: reachable, profiles, matrix };
}

// Convert human-readable plans to the common policy interface, keyed by
// actual hand, not its index in showdown order. The first legal action
// fills unreachable rows (dead hands and prior zero-probability own plays).
function planPolicy(sol: Solution, plans: CompressedStrategy[], mixed: boolean): ArenaPolicy {
  const key = ([a, b]: Hand) => Math.min(a, b) * 52 + Math.max(a, b);
  const counts: Pair = [0, 0];
  const rows = sol.decisions.map((d) =>
    sol.hands[d.player].map(() => d.actions.map((_, a): number => Number(a === 0))),
  );
  for (const plan of plans) {
    const ids = new Map(sol.hands[plan.seat].map((h, i) => [key(h), i]));
    const { ruleCount, rules } = mixed ? plan.protectedPlan : plan;
    counts[plan.seat] = ruleCount;
    for (const rule of rules) {
      for (const step of rule.plan) {
        let node: TreeNode = sol.root;
        for (const action of step.line) {
          if (node.kind !== 'decision') throw new Error('Invalid plan path.');
          node = node.children[node.actions.indexOf(action)];
        }
        if (node.kind !== 'decision' || node.player !== plan.seat)
          throw new Error('Invalid plan seat.');
        const mix = 'mix' in step ? step.mix : node.actions.map((a) => Number(a === step.action));
        for (const hand of rule.hands) rows[node.id][ids.get(key(hand))!] = mix;
      }
    }
  }
  return {
    name: mixed ? 'Protected mix' : 'Fewest groups',
    groups: counts,
    strategy: (d) => rows[d.id],
  };
}

/** Solve once, compress both seats and compare all nine two-seat matchups. */
export function runArena(config: ArenaConfig) {
  const sol = solveRiverAuto(toSpot(config), config.iterations, {
    averaging: config.averaging ?? 'adaptive',
    recencyBudget: config.recencyBudget,
    targetExploitability: config.targetExploitability,
  });
  const retain = config.retain ?? 0.99;
  const plans = ([0, 1] as const).map((seat) => compressStrategy(sol, { seat, retain }));
  const comparison = evaluateArena(sol, [
    { name: 'Solver', strategy: sol.strategy },
    planPolicy(sol, plans, false),
    planPolicy(sol, plans, true),
  ]);
  return {
    config,
    board: sol.spot.board,
    backend: riverBackend(),
    exploitability: sol.exploitability,
    iterations: sol.iterations,
    retain,
    averageExponents: sol.averageExponents,
    ...comparison,
  };
}
export type ArenaReport = ReturnType<typeof runArena>;
