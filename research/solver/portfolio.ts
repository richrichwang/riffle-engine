import { evaluateArena } from './arena.js';
import { solveRiverAuto } from './backend.js';
import type { RiverResult, RiverSpot } from './river.js';
import { mixture } from './realization.js';

/** The budget is per solve. Each side can choose a different mixture.
 * The chosen policy is audited against an unrestricted best response. */
export function solveRiverPortfolio(spot: RiverSpot, perSolveIterations: number) {
  const plans = (['refined', 'stable'] as const).map((averaging) =>
    solveRiverAuto(spot, perSolveIterations, { averaging }),
  );
  const g = plans[0];
  const [base, fresh] = plans.map((sol) =>
    g.decisions.map((d) => Float64Array.from(sol.strategy(d).flat())),
  );
  const weights = [0, 0.25, 0.5, 0.75, 1];
  const candidates = weights.map((w) => {
    const tables = ([0, 1] as const).map((p) => mixture(g, base, fresh, p, w));
    const strategy: RiverResult['strategy'] = (d) => {
      const row = tables[d.player][d.id],
        n = d.actions.length;
      return Array.from({ length: g.hands[d.player].length }, (_, k) =>
        Array.from(row.subarray(k * n, k * n + n)),
      );
    };
    return { name: 'weight ' + w, strategy };
  });
  const { profiles } = evaluateArena(g, candidates);
  function best(seat: 0 | 1) {
    return profiles.reduce((j, v, i) => (v.floorEV[seat] > profiles[j].floorEV[seat] ? i : j), 0);
  }
  const picks = [best(0), best(1)];
  // Materialize only the chosen rows, freeing both training solutions and all candidates.
  const rows = g.decisions.map((d) => candidates[picks[d.player]].strategy(d));
  const strategy: RiverResult['strategy'] = (d) => rows[d.id].map((r) => r.slice());
  const [check] = evaluateArena(g, [{ name: 'selected', strategy }]).profiles;
  for (const p of [0, 1] as const)
    if (Math.abs(check.floorEV[p] - profiles[picks[p]].floorEV[p]) > 1e-9 * Math.max(1, spot.pot))
      throw new Error('Portfolio replay failed');
  const result: RiverResult = {
    spot,
    root: g.root,
    decisions: g.decisions,
    hands: g.hands,
    strategy,
    ev: check.selfEV,
    exploitability: check.exploitability,
    floorEV: check.floorEV,
    averageExponents: [5, 5],
    iterations: 2 * perSolveIterations,
  };
  return {
    ...result,
    portfolio: {
      perSolveIterations,
      stableWeight: picks.map((i) => weights[i]),
      policyIterations: plans.map((s) => s.policyIteration),
      candidates: profiles.map((p, i) => ({
        stableWeight: weights[i],
        floorEV: p.floorEV,
        exploitability: p.exploitability,
      })),
    },
  };
}
