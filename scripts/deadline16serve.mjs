// Time service through the full opening matrix. Refreshes finish separately,
// after returning the observed strategy and before the next measurement.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
const [dir, mode, initial] = process.argv.slice(2);
const steps = Number(initial);
assert.ok(['plain', 'loaded', 'stall'].includes(mode));
assert.ok([125, 2048].includes(steps));
const mod = (name) => import(pathToFileURL(resolve(dir, 'research/solver', name + '.js')));
const { prepareRiverDeadline } = await mod('clock16-worker');
const { toSpot, evaluateArena } = await mod('index');
const rows = readFileSync(new URL('../research/solver/small15.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l))
  .filter((r) => r.seed !== null && (mode !== 'stall' || r.i === 42));
assert.equal(rows.length, mode === 'stall' ? 1 : 36);
let contender;
if (mode === 'loaded') {
  contender = new Worker(
    "require('node:worker_threads').parentPort.postMessage('ready'); for(;;){}",
    { eval: true },
  );
  await once(contender, 'message');
}
try {
  console.log(
    JSON.stringify({
      mode,
      steps,
      node: process.version,
      cpu: cpus()[0].model,
      refreshBudget: 50,
      fields: [
        'source',
        'elapsed',
        'priorSteps',
        'priorGap',
        'refresh',
        'outcome',
        'refreshMs',
        'newSteps',
        'newGap',
        'accepted',
      ],
    }),
  );
  for (const { i, spot, deals } of rows) {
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
      iterations: steps,
    });
    const run = await prepareRiverDeadline(game, steps);
    try {
      const { setupMs, baselineMs, baselineGap } = run;
      const calls = [];
      let expected = baselineGap,
        iterations = steps;
      for (let k = 0; k < 3; k++) {
        const start = performance.now();
        const { source, solution: g, opening, refresh, refreshDone } = run.serve(50);
        const elapsed = performance.now() - start;
        assert.equal(g.exploitability, expected);
        assert.equal(g.iterations, iterations);
        assert.equal(source, expected === baselineGap ? 'baseline' : 'cached');
        assert.equal(opening.length, game.ranges[0].length);
        assert.ok(opening.every((row) => Math.abs(row.reduce((a, b) => a + b, 0) - 1) < 1e-8));
        const done = await refreshDone;
        assert.notEqual(done.source, 'error');
        if (done.accepted) {
          assert.ok(done.exploitability < expected);
          expected = done.exploitability;
          iterations = done.iterations;
        }
        calls.push([
          source,
          elapsed,
          g.iterations,
          g.exploitability,
          refresh,
          done.source,
          done.elapsedMs,
          done.iterations,
          done.exploitability,
          done.accepted,
        ]);
        if (mode === 'stall' && k === 0) {
          assert.equal(done.source, 'deadline');
          await sleep(130);
        }
        // Re-score every served strategy after training had a chance to change the cache.
        assert.deepEqual(opening, g.strategy(g.root));
        const check = evaluateArena(g, [{ name: 'prepared', strategy: g.strategy }]);
        assert.equal(check.deals, deals);
        assert.ok(Math.abs(check.profiles[0].exploitability - g.exploitability) < 1e-8);
        assert.equal(run.best().exploitability, expected);
      }
      console.log(JSON.stringify({ i, setupMs, baselineMs, baselineGap, calls }));
    } finally {
      await run.close();
    }
  }
} finally {
  await contender?.terminate();
}
