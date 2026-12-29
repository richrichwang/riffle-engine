import { solveRiverAuto } from './backend.js';
import { evaluateArena } from './arena.js';
import type { RiverSpot, RiverResult } from './river.js';

/** Split an explicit total update budget over two regret schedules. Pick
 * each seat solely by its own best-response floor, before observing peers.
 * The union of two strong seats may have a new self-play EV. Replay it. */
export function solveRiverEnsemble(spot: RiverSpot, iterations: number) {
  if (!Number.isSafeInteger(iterations) || iterations < 2)
    throw new Error('Ensemble requires at least two total iterations.');
  const split = Math.ceil(iterations / 2);
  const a = solveRiverAuto(spot, split, { averaging: 'adaptive' });
  const b = solveRiverAuto(spot, iterations - split, { averaging: 'balanced' });
  const engines = [a, b];
  const pick = (p: 0 | 1) => (b.floorEV[p] > a.floorEV[p] ? 1 : 0);
  const selected = [pick(0), pick(1)];
  const strategy: RiverResult['strategy'] = (d) => engines[selected[d.player]].strategy(d);
  const {
    profiles: [replay],
  } = evaluateArena(a, [{ name: 'ensemble', strategy }]);
  for (const p of [0, 1] as const)
    if (
      Math.abs(replay.floorEV[p] - Math.max(a.floorEV[p], b.floorEV[p])) >
      1e-9 * Math.max(1, spot.pot)
    )
      throw new Error('Seat selection failed independent replay.');
  const result: RiverResult = {
    ...a,
    strategy,
    ev: replay.selfEV,
    iterations,
    exploitability: replay.exploitability,
    floorEV: replay.floorEV,
    averageExponents: [
      engines[selected[0]].averageExponents[0],
      engines[selected[1]].averageExponents[1],
    ],
  };
  return {
    ...result,
    selected: selected.map((i) => (i ? 'balanced' : 'adaptive')),
    components: engines.map((g) => ({
      iterations: g.iterations,
      floorEV: g.floorEV,
      gap: g.exploitability,
    })),
  };
}
