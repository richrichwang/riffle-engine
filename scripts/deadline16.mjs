// Compare prepared sessions on identical games. The optional contender is a
// compute-bound worker inheriting the process's one-core Linux affinity.
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cpus } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

const [preview, release, mode] = process.argv.slice(2);
assert.ok(['plain', 'loaded', 'stall'].includes(mode));
function mod(dir, name) {
  return import(pathToFileURL(resolve(dir, 'research/solver', name + '.js')));
}
const { toSpot, evaluateArena } = await mod(release, 'index');
const arms = {
  preview: (await mod(preview, 'clock16-worker')).prepareRiverDeadline,
  release: (await mod(release, 'clock16-worker')).prepareRiverDeadline,
};
const inputs = readFileSync(new URL('../research/solver/small15.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s))
  .filter((r) => r.seed !== null && (mode !== 'stall' || r.i === 42));
assert.equal(inputs.length, mode === 'stall' ? 1 : 36);
const budget = 50;
function verify(g, deals) {
  const arena = evaluateArena(g, [{ name: 'returned', strategy: g.strategy }]);
  assert.equal(arena.deals, deals);
  assert.ok(Math.abs(arena.profiles[0].exploitability - g.exploitability) < 1e-8);
}
async function exercise(arm, { spot, deals, budgets }) {
  const { board, oop, ip, pot, stack, bets, raises, cap } = spot;
  const game = toSpot({
    board,
    oop,
    ip,
    pot,
    stack,
    betSizes: [bets, bets],
    raiseSizes: raises,
    maxRaises: cap,
    iterations: 125,
  });
  const run = await arms[arm](game, 125);
  const { setupMs, baselineGap, baselineMs } = run;
  const calls = [];
  let bestGap = baselineGap;
  try {
    assert.ok(
      Math.abs(baselineGap - budgets.find((x) => x.iterations === 125).scores[2].exploitability) <
        1e-8,
    );
    for (let k = 0; k < 3; k++) {
      // Retrieve a strategy without waiting for this request's training.
      // It can only see the baseline and earlier successful calls.
      let instant, readMs;
      if (arm === 'release' && mode !== 'stall') {
        const t = performance.now();
        instant = run.best();
        readMs = performance.now() - t;
      }
      const start = performance.now();
      const pending = run.solve(budget);
      if (arm === 'release' && mode === 'stall') {
        const t = performance.now();
        instant = run.best();
        readMs = performance.now() - t;
      }
      const { solution: g, source, elapsedMs } = await pending;
      const elapsed = performance.now() - start;
      assert.ok(elapsed >= elapsedMs);
      if (instant) {
        assert.equal(instant.exploitability, bestGap);
        verify(instant, deals);
      }
      assert.ok(g.exploitability <= baselineGap);
      if (source !== 'worker') {
        assert.equal(g.iterations, 125);
        assert.equal(g.exploitability, baselineGap);
      }
      verify(g, deals);
      bestGap = Math.min(bestGap, g.exploitability);
      calls.push({
        source,
        elapsed,
        iterations: g.iterations,
        gap: g.exploitability,
        ...(instant && {
          readMs,
          priorGap: instant.exploitability,
          priorSteps: instant.iterations,
        }),
      });
      if (mode === 'stall' && k === 0) {
        assert.equal(source, 'deadline');
        await sleep(130);
      }
    }
  } finally {
    await run.close();
  }
  return { setupMs, baselineMs, baselineGap, calls };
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
  console.log(JSON.stringify({ mode, budget, node: process.version, cpu: cpus()[0].model }));
  for (const item of inputs) {
    const order = item.i % 2 ? ['preview', 'release'] : ['release', 'preview'];
    const record = { i: item.i };
    for (const arm of order) record[arm] = await exercise(arm, item);
    console.log(JSON.stringify(record));
  }
} finally {
  await contender?.terminate();
}
