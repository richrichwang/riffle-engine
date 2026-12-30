// Same weighted ranges, action menus and complete-iteration cutoff in both executables.
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import assert from 'node:assert/strict';
import { defineSpot, createRun } from 'poker-flopsolve';
const [engine, id, mode, binary] = process.argv.slice(2);
const load = (path) =>
  readFileSync(new URL('../research/solver/' + path, import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x));
const rows = [...load('stable18.ndjson'), ...load('unseen18.ndjson')].filter(
  (x) => (x.mode ?? x.trial) === mode,
);
const { config: c, peer, budget } = rows[+id];
const { board, pot, stack, oop, ip } = c;
const budgetMs = mode === 'timed' ? (budget ?? 4000) : 0;
const iterations = budgetMs ? 1000000 : peer.iterations;
const data = { engine, id: +id, board, mode, budgetMs, cpu: cpus()[0].model };
if (engine === 'peer') {
  const menus = c.turn ? [c, c.turn, c.river] : [c, c.river];
  const params = {
    board,
    oop,
    ip,
    pot,
    stack,
    betSizes: { oop: menus.map((m) => m.betSizes[0]), ip: menus.map((m) => m.betSizes[1]) },
    raiseSizes: menus.map((m) => m.raiseSizes),
    maxRaises: menus.map((m) => m.maxRaises + 1),
    chipScale: 1,
    allowAllIn: false,
    isomorphism: true,
    maxBytes: 2 ** 31 - 1,
  };
  data.version = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve'))),
  ).version;
  assert.equal(data.version, '0.5.0');
  const start = performance.now();
  const run = createRun(defineSpot(params), {
    workers: 1,
    precision: 'f32',
    algorithm: 'dcfr',
    iterations,
  });
  const setup = performance.now() - start;
  let clock;
  do {
    run.step(1);
    clock = performance.now() - start;
  } while (run.completed < iterations && (!budgetMs || clock < budgetMs));
  assert.equal(run.workers, 1);
  assert.equal(run.engine, 'wasm');
  const policy = run.snapshot();
  const ev = [0, 1].map((u) => pot / 2 + policy.evChips(u));
  assert.ok(Math.abs(ev[0] + ev[1] - pot) < 0.001);
  const exploitability = policy.exploitability();
  Object.assign(data, {
    iterations: run.completed,
    ev,
    exploitability,
    setup,
    clock,
    elapsed: performance.now() - start,
    peakKiB: process.resourceUsage().maxRSS,
  });
  run.close();
} else {
  assert.equal(engine, 'riffle');
  const { solveWideNative } = await import('../research/solver/native.ts');
  const { policies, ...rest } = solveWideNative({ ...c, iterations, budgetMs }, { binary });
  Object.assign(data, rest);
}
if (!budgetMs) assert.equal(data.iterations, iterations);
else assert.ok(data.clock >= budgetMs);
console.log(JSON.stringify(data));
