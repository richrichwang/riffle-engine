// Compare small-game policies at fixed work and against the same soft clock.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { createRun, defineSpot } from 'poker-flopsolve';
import { riffle, equivalent } from './compare-river.mjs';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { evaluateArena } from '../research/solver/arena.ts';

const [warm, ...oldAndNew] = readFileSync(
  new URL('../research/solver/small15.ndjson', import.meta.url),
  'utf8',
)
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s));
const games = oldAndNew.filter((row) => row.seed !== null);
const names = ['predictive', 'tapered', 'f32'];
const pot = 100,
  steps = 500,
  ms = Number(process.argv[2] ?? 50);
assert.ok(ms === 50 || ms === 200);
assert.equal(games.length, 36);

function run(spot, name, timed) {
  const limit = timed ? 1_000_000 : steps;
  const start = performance.now();
  let clockMs;
  if (name === 'f32') {
    const { board, stack, oop, ip, bets, raises, cap } = spot;
    const game = defineSpot({
      board,
      stack,
      pot,
      oop,
      ip,
      betSizes: [bets],
      raiseSizes: raises,
      maxRaises: cap + 1,
      allowAllIn: false,
    });
    const r = createRun(game, {
      iterations: limit,
      workers: 1,
      precision: 'f32',
      algorithm: 'dcfr',
    });
    try {
      do {
        r.step(timed ? 1 : limit);
        clockMs = performance.now() - start;
      } while (timed && clockMs < ms && r.completed < limit);
      const sol = r.snapshot();
      return { sol, clockMs, iterations: r.completed, ev: sol.ev(0), gap: sol.exploitability() };
    } finally {
      r.close();
    }
  }
  const result = riffle(spot, limit, (s, n) =>
    solveRiverWasm(s, n, {
      averaging: name,
      stopAfterIteration: (t) => {
        if (!timed && t !== n) return false;
        clockMs = performance.now() - start;
        return timed && clockMs >= ms;
      },
    }),
  );
  return { ...result, clockMs, iterations: result.sol.iterations };
}
for (const name of names) run(warm.spot, name, true);
console.log(
  JSON.stringify({
    names,
    ms,
    steps,
    rounds: 3,
    cpu: cpus()[0].model,
    node: process.version,
    peer: 'poker-flopsolve@0.5.0',
  }),
);
for (let round = 0; round <= 3; round++)
  for (const [k, { spot, i, deals, budgets }] of games.entries()) {
    assert.equal(spot.pot, pot);
    const order = names.map((_, j) => names[(j + round + k) % names.length]);
    const runs = {};
    for (const name of order) runs[name] = run(spot, name, round > 0);
    const g = runs.tapered.sol;
    const rival = equivalent(g, runs.f32.sol);
    const arena = evaluateArena(
      g,
      names.map((name) => ({
        name,
        strategy: name === 'f32' ? (d) => rival[d.id] : runs[name].sol.strategy,
      })),
    );
    assert.equal(arena.deals, deals);
    const scores = arena.profiles.map(({ name, exploitability: gap, selfEV }, j) => {
      const r = runs[name];
      const error = Math.max(Math.abs(r.ev - selfEV[0]), Math.abs(r.gap - gap));
      assert.ok(error < (name === 'f32' ? 1e-5 : 1e-8));
      if (!round) {
        assert.equal(r.iterations, steps);
        if (name !== 'f32')
          assert.equal(
            gap,
            budgets.find((z) => z.iterations === steps).scores[j + 1].exploitability,
          );
      } else assert.ok(r.clockMs >= ms);
      return {
        name,
        iterations: r.iterations,
        clockMs: r.clockMs,
        gap,
        error,
        edgeVsPeer: arena.matrix[j][2].edge,
      };
    });
    console.log(
      JSON.stringify({
        i,
        board: spot.board,
        round,
        order,
        scores,
        edgeVsPredictive: arena.matrix[1][0].edge,
      }),
    );
  }
