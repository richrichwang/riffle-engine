// Check a mandatory amount of work and bit-exact policy parity. Each
// process records a separate first call on a board outside the panel.
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cpus } from 'node:os';

const [previous, release, mode] = process.argv.slice(2);
assert.ok(['plain', 'loaded'].includes(mode));
function mod(dir, name) {
  return import(pathToFileURL(resolve(dir, 'research/solver', name + '.js')));
}
assert.equal(JSON.parse(readFileSync(resolve(previous, 'package.json'))).version, '1.6.0');
const { solveConfig } = await mod(previous, 'index');
const { solveFreshRiver } = await mod(release, 'fresh17');
const inputs = readFileSync(new URL('../research/solver/small15.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s));
const games = inputs.filter((r) => r.seed !== null);
const warm = inputs.find((r) => r.i === 0);
assert.equal(games.length, 36);
assert.equal(warm.seed, null);
const budget = 50;
const round = (t) => +t.toFixed(5);

function trial({ spot: { board, oop, ip, pot, stack, bets, raises, cap } }, iterations, order) {
  const game = {
    board,
    oop,
    ip,
    pot,
    stack,
    betSizes: [bets, bets],
    raiseSizes: raises,
    maxRaises: cap,
    iterations,
  };
  let old, current;
  const stats = {};
  for (const arm of order) {
    const t = performance.now();
    try {
      let s;
      if (arm === 'current') {
        const { solution, opening } = solveFreshRiver(game, {
          minIterations: iterations,
          timeBudgetMs: budget,
        });
        current = s = solution;
        stats[arm] = [round(performance.now() - t), round(s.timingMs.setup)];
        assert.deepEqual(opening, s.strategy(s.root));
      } else {
        old = s = solveConfig({ ...game, timeBudgetMs: budget, minIterations: iterations });
        const opening = s.strategy(s.root);
        stats[arm] = [round(performance.now() - t), round(s.timingMs.setup)];
        assert.ok(opening.length);
      }
      assert.equal(s.iterations, iterations);
    } catch (e) {
      if (e.name !== 'RiverTimeoutError') throw e;
      stats[arm] = [round(performance.now() - t), round(e.setupMs), e.iterations];
    }
  }
  if (old && current) {
    assert.deepEqual(old.ev, current.ev);
    assert.deepEqual(old.floorEV, current.floorEV);
    assert.equal(old.exploitability, current.exploitability);
    assert.equal(old.decisions.length, current.decisions.length);
    for (const d of old.decisions)
      assert.deepEqual(old.strategy(d), current.strategy(current.decisions[d.id]));
  }
  return { ...stats, gap: current ? round((10000 * current.exploitability) / pot) : null };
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
  console.log(
    JSON.stringify({
      mode,
      budget,
      node: process.version,
      cpu: cpus()[0].model,
      warm: trial(warm, 125, ['current', 'old']),
    }),
  );
  for (const n of [125, 500]) {
    for (const [i, g] of games.entries()) {
      const calls = [];
      for (let rep = 0; rep < 3; rep++)
        calls.push(trial(g, n, (i + rep) % 2 ? ['old', 'current'] : ['current', 'old']));
      console.log(JSON.stringify({ mode, i: g.i, n, calls }));
    }
  }
} finally {
  await contender?.terminate();
}
