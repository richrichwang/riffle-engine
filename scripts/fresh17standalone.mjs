// Isolate one consumer from benchmark setup, other solves and verification
// allocations. Keep all solutions until after the last request, then replay.
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cpus } from 'node:os';
const [release, mode, arm = 'direct'] = process.argv.slice(2);
assert.ok(['direct', 'prepared'].includes(arm));
assert.ok(['plain', 'loaded'].includes(mode));
function mod(name) {
  return import(pathToFileURL(resolve(release, 'research/solver', name + '.js')));
}
const { solveFreshRiver, prepareFreshRiver } = await mod('fresh17');
const { evaluateArena } = await mod('index');
const all = readFileSync(new URL('../research/solver/small15.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s));
const games = all.filter((g) => g.seed !== null);
const warm = all.find((g) => g.i === 0);
assert.equal(games.length, 36);
assert.equal(warm.seed, null);
const round = (t) => +t.toFixed(5);
const budget = 50;
const iterations = 256;
const cases = [
  warm,
  ...games,
  ...games.slice().reverse(),
  ...games.slice(18),
  ...games.slice(0, 18),
];
const result = [];
const sessions = new Map();
function run(row) {
  const { board, oop, ip, pot, stack, bets, raises, cap } = row.spot;
  const input = {
    board,
    oop,
    ip,
    pot,
    stack,
    betSizes: [bets, bets],
    raiseSizes: raises,
    maxRaises: cap,
  };
  let prep;
  if (arm === 'prepared' && !sessions.has(row.i)) {
    const start = performance.now();
    sessions.set(row.i, prepareFreshRiver(input));
    prep = round(performance.now() - start);
  }
  const usage = process.threadCpuUsage();
  const start = performance.now();
  let response;
  try {
    const options = {
      timeBudgetMs: budget,
      iterations,
      minIterations: iterations,
    };
    response =
      arm === 'prepared' ? sessions.get(row.i).solve(options) : solveFreshRiver(input, options);
  } catch (e) {
    if (e.name !== 'RiverTimeoutError') throw e;
    response = e;
  }
  const elapsed = performance.now() - start;
  const cpu = process.threadCpuUsage(usage);
  result.push({ row, prep, response, elapsed, cpu: (cpu.user + cpu.system) / 1000 });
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
  for (const row of cases) run(row);
} finally {
  await contender?.terminate();
}
console.log(
  JSON.stringify({ mode, arm, budget, iterations, node: process.version, cpu: cpus()[0].model }),
);
for (const { row, prep, response, elapsed, cpu } of result) {
  const out = { i: row.i, arm, prep, mode, elapsed: round(elapsed), cpu };
  if (response.name === 'RiverTimeoutError') {
    console.log(
      JSON.stringify({
        ...out,
        source: 'timeout',
        iterations: response.iterations,
        setup: round(response.setupMs),
      }),
    );
    continue;
  }
  const { solution: g, opening, source } = response;
  assert.equal(source, 'fresh');
  assert.equal(g.iterations, iterations);
  assert.deepEqual(opening, g.strategy(g.root));
  const arena = evaluateArena(g, [{ name: 'returned', strategy: g.strategy }]);
  assert.equal(arena.deals, row.deals);
  assert.ok(Math.abs(arena.profiles[0].exploitability - g.exploitability) < 1e-8);
  console.log(
    JSON.stringify({
      ...out,
      source,
      iterations: g.iterations,
      policy: g.policyIteration,
      setup: round(g.timingMs.setup),
      gap: round((10000 * g.exploitability) / g.spot.pot),
    }),
  );
}
