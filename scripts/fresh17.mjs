// One logical CPU. Time each entire call through opening materialization.
// A separate arena replays every policy after the timer stops.
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cpus } from 'node:os';

const [previous, release, mode, cold] = process.argv.slice(2);
assert.ok(['plain', 'loaded'].includes(mode));
function mod(dir, name) {
  return import(pathToFileURL(resolve(dir, 'research/solver', name + '.js')));
}
assert.equal(JSON.parse(readFileSync(resolve(previous, 'package.json'))).version, '1.6.0');
const { solveConfig, toSpot } = await mod(previous, 'index');
const { prepareRiverDeadline } = await mod(previous, 'clock16-worker');
const { solveFreshRiver } = await mod(release, 'fresh17');
const { evaluateArena } = await mod(release, 'index');
const inputs = readFileSync(new URL('../research/solver/small15.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s))
  .filter((r) => r.seed !== null);
assert.equal(inputs.length, 36);
const budget = 50;
const config = ({ spot: { board, oop, ip, pot, stack, bets, raises, cap } }) => ({
  board,
  oop,
  ip,
  pot,
  stack,
  betSizes: [bets, bets],
  raiseSizes: raises,
  maxRaises: cap,
  iterations: 1_000_000,
});
const round = (t) => +t.toFixed(5);
async function run(arm, row, repeats) {
  const game = config(row);
  if (arm === 'fresh') delete game.iterations;
  const start = performance.now();
  const session = arm === 'worker' ? await prepareRiverDeadline(toSpot(game), 125) : null;
  const prepare = session ? round(performance.now() - start) : 0;
  const calls = [];
  try {
    for (let rep = 0; rep < repeats; ++rep) {
      const t = performance.now();
      let g, source, opening;
      try {
        if (arm === 'worker') {
          ({ solution: g, source } = await session.solve(budget));
          opening = g.strategy(g.root);
        } else if (arm === 'inclusive') {
          g = solveConfig({ ...game, timeBudgetMs: budget });
          opening = g.strategy(g.root);
          source = 'fresh';
        } else {
          ({ solution: g, source, opening } = solveFreshRiver(game, { timeBudgetMs: budget }));
        }
      } catch (e) {
        if (e.name !== 'RiverTimeoutError') throw e;
        calls.push({
          elapsed: round(performance.now() - t),
          source: 'timeout',
          iterations: e.iterations,
        });
        continue;
      }
      const elapsed = performance.now() - t;
      assert.ok(g.iterations >= 2);
      assert.deepEqual(opening, g.strategy(g.root));
      const arena = evaluateArena(g, [{ name: 'returned', strategy: g.strategy }]);
      assert.equal(arena.deals, row.deals);
      assert.ok(Math.abs(arena.profiles[0].exploitability - g.exploitability) < 1e-8);
      calls.push({
        elapsed: round(elapsed),
        source,
        iterations: g.iterations,
        policy: g.policyIteration,
        gap: round((10000 * g.exploitability) / game.pot),
        ...(arm !== 'worker' && {
          setup: round(g.timingMs.setup),
          train: round(g.timingMs.training),
          finish: round(elapsed - g.timingMs.setup - g.timingMs.training),
          stop: g.timingMs.stop,
        }),
      });
    }
  } finally {
    await session?.close();
  }
  return { prepare, calls };
}
let contender;
if (mode === 'loaded') {
  contender = new Worker(
    "require('node:worker_threads').parentPort.postMessage('ready'); for(;;){}",
    { eval: true },
  );
  await once(contender, 'message');
}
try {
  if (cold !== undefined) {
    const row = inputs.find((x) => x.i === +cold);
    assert.ok(row);
    console.log(JSON.stringify({ mode, cold: row.i, budget, ...(await run('fresh', row, 1)) }));
  } else {
    console.log(JSON.stringify({ mode, budget, node: process.version, cpu: cpus()[0].model }));
    const orders = [
      ['worker', 'inclusive', 'fresh'],
      ['fresh', 'worker', 'inclusive'],
      ['inclusive', 'fresh', 'worker'],
      ['fresh', 'inclusive', 'worker'],
      ['worker', 'fresh', 'inclusive'],
      ['inclusive', 'worker', 'fresh'],
    ];
    for (const [index, row] of inputs.entries()) {
      const result = { mode, i: row.i };
      for (const arm of orders[index % 6]) result[arm] = await run(arm, row, 3);
      console.log(JSON.stringify(result));
    }
  }
} finally {
  await contender?.terminate();
}
