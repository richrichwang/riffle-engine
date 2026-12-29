// One stack per preset, 6 new boards per preset. Seat selection sees no peer.
import assert from 'node:assert/strict';
import { panel } from './panel.mjs';
import { equivalent, flopsolve, riffle } from './compare-river.mjs';
import { solveRiverPortfolio } from '../research/solver/portfolio.ts';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { evaluateArena } from '../research/solver/arena.ts';
const shard = Number(process.argv[2] ?? 0),
  total = Number(process.argv[3] ?? 1);
const seed = 235022980;
for (const [i, g] of panel(seed, 6).entries()) {
  if (i % total !== shard) continue;
  const c = {
    ...g,
    stack: [675, 450, 575][i % 3],
    bets: [0.25, 0.5, 0.75, 1, 1.5, 2],
    raises: [0.5, 1, 1.5],
    cap: 3,
  };
  const start = performance.now();
  const { sol: game } = riffle(c, 500, solveRiverPortfolio);
  const ms = performance.now() - start;
  const plans = ['refined', 'stable'].map((averaging) => ({
    name: averaging,
    strategy: solveRiverWasm(game.spot, 1000, { averaging }).strategy,
  }));
  const peers = [500, 1000].map((n) => {
    const rows = equivalent(game, flopsolve(c, n, 'f32').sol);
    return { name: 'f32-' + n, strategy: (d) => rows[d.id] };
  });
  const { profiles, matrix, deals } = evaluateArena(game, [
    { name: 'portfolio', strategy: game.strategy },
    ...plans,
    ...peers,
  ]);
  const { portfolio } = game;
  for (const p of [0, 1])
    for (const x of portfolio.candidates) assert.ok(game.floorEV[p] >= x.floorEV[p] - 1e-8);
  console.log(
    JSON.stringify({
      i,
      seed,
      board: c.board,
      name: c.name,
      deals,
      ms,
      portfolio,
      scores: profiles.map(({ name, floorEV, exploitability }, j) => ({
        name,
        floorEV,
        gap: exploitability,
        edges: matrix[j].map((r) => r.edge),
      })),
    }),
  );
}
