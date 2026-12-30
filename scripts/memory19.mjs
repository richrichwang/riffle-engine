// Run once per process with Node 24 --expose-gc. Sequential, single-threaded solvers.
// Instrument the compiled Riffle build at its existing timing markers, without
// rewriting the solver arithmetic or forcing any mid-solve collections.
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const [version, name, packagePath, stepCount = '3', repetition = '1'] = process.argv.slice(2);
assert.ok(['peer', '1.8.0', '1.9.0'].includes(version));
const panel = readFileSync(new URL('../research/solver/stable16.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((x) => JSON.parse(x));
const { config: c } = panel.find((x) => x.mode === 'fixed' && x.name === name);
const { board, pot, stack, oop, ip } = c;
const menus = c.turn ? [c, c.turn, c.river] : [c, c.river];
const steps = Number(stepCount),
  trial = Number(repetition);
assert.ok(Number.isInteger(trial) && trial > 0);
assert.ok(Number.isInteger(steps) && steps > 0);
const params = {
  board,
  pot,
  stack,
  oop,
  ip,
  betSizes: { oop: menus.map((m) => m.betSizes[0]), ip: menus.map((m) => m.betSizes[1]) },
  raiseSizes: menus.map((m) => m.raiseSizes),
  maxRaises: menus.map((m) => m.maxRaises + 1),
  maxBytes: 2 ** 31 - 1,
  allowAllIn: false,
  chipScale: 1,
  isomorphism: true,
};
const phases = {};
let bytes, policyBytes, trainingBytes, riverPolicyBytes;
function mark(when, kernel) {
  const { rss, heapUsed, arrayBuffers } = process.memoryUsage();
  phases[when] = [
    process.resourceUsage().maxRSS,
    Math.round(rss / 1024),
    Math.round(heapUsed / 1024),
    Math.round(arrayBuffers / 1024),
  ];
  if (kernel) {
    bytes = kernel.bytes;
    riverPolicyBytes = kernel.sumBytes;
  }
}
let startMs;
function start() {
  global.gc();
  mark('base');
  startMs = performance.now();
}
let held, root, ev, gap, representatives, timingMs;
if (version === 'peer') {
  const { defineSpot, createRun } = await import('poker-flopsolve');
  assert.equal(
    JSON.parse(readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve'))))
      .version,
    '0.5.0',
  );
  start();
  const run = createRun(defineSpot(params), {
    workers: 1,
    precision: 'f32',
    algorithm: 'dcfr',
    iterations: steps,
  });
  assert.equal(run.workers, 1);
  assert.equal(run.engine, 'wasm');
  const { regret, strategySum, layout } = run.solver.ctx;
  assert.ok(regret instanceof Float32Array && strategySum instanceof Float32Array);
  assert.equal(regret.buffer, strategySum.buffer);
  assert.equal(layout.shared, false);
  bytes = regret.buffer.byteLength;
  policyBytes = strategySum.byteLength;
  trainingBytes = policyBytes + regret.byteLength;
  mark('ready');
  while (run.completed < steps) run.step(1);
  mark('solved');
  held = run.snapshot();
  assert.equal(held.iterations, steps);
  ev = pot / 2 + held.evChips(0);
  gap = held.exploitability();
  mark('scored');
  representatives = held.spot.runouts.counts.at(-1);
  run.close();
  root = () => held.strategyAt(0, 0).probs;
} else {
  assert.equal(JSON.parse(readFileSync(resolve(packagePath, 'package.json'))).version, version);
  const url = pathToFileURL(resolve(packagePath, 'research/solver/wide.js')).href;
  globalThis.__riffleMemory19 = mark;
  const hooks = registerHooks({
    load(sourceURL, context, next) {
      const loaded = next(sourceURL, context);
      if (sourceURL !== url) return loaded;
      let source = Buffer.from(loaded.source).toString();
      for (const phase of ['ready', 'solved', 'scored']) {
        const marker = 'const ' + phase + ' = performance.now();';
        assert.equal(source.split(marker).length, 2);
        source = source.replace(
          marker,
          marker + ' globalThis.__riffleMemory19("' + phase + '",kernel);',
        );
      }
      // Read the raw final action sums only after measuring return and
      // live-policy memory. The export already holds these same arrays.
      const finish = 'kernel.finish();';
      assert.equal(source.split(finish).length, 2);
      source = source.replace(
        finish,
        finish +
          ' globalThis.__riffleRows = () => pending.map(({node}) => node.short ?? node.sums);',
      );
      return { ...loaded, source };
    },
  });
  const api = await import(url);
  hooks.deregister();
  start();
  held = (c.turn ? api.solveWideFlop : api.solveWideTurn)({
    ...c,
    backend: 'wasm',
    iterations: steps,
  });
  assert.equal(held.iterations, steps);
  assert.equal(held.runoutsTrained, c.turn ? 2352 : 48);
  assert.equal(held.backend, 'wasm');
  ({ policyBytes, trainingBytes, exploitability: gap, representatives } = held);
  ev = held.ev[0];
  timingMs = held.timingMs;
  root = () => held.inspect().rows.flatMap((r) => r.mix);
}
assert.ok(trainingBytes > 0 && policyBytes > 0 && bytes > 0);
assert.ok(Number.isFinite(gap) && Number.isFinite(ev));
assert.ok(root().length);
const elapsedMs = performance.now() - startMs;
mark('returned');
global.gc();
global.gc();
mark('held');
assert.ok(root().length); // Still queryable after releasing all other references.
let policySha256, pathSha256;
if (version !== 'peer') {
  const digest = createHash('sha256');
  let checked = 0;
  for (const view of globalThis.__riffleRows()) {
    checked += view.byteLength;
    digest.update(view);
  }
  assert.equal(checked, policyBytes);
  policySha256 = digest.digest('hex');
  delete globalThis.__riffleRows;
  const path = [];
  for (const card of ['2s', '3c', '4h', '5d', '6s', '7c', '8h', '9d']) {
    if (!board.includes(card)) path.push('check', 'check', card);
    if (path.length === 3 * (menus.length - 1)) break;
  }
  const river = held.inspect(path);
  pathSha256 = createHash('sha256').update(JSON.stringify(river)).digest('hex');
  mark('inspected');
  assert.equal(held.workspaceBytes, bytes);
  held.releaseWorkspace();
  assert.equal(held.workspaceBytes, 0);
  mark('released');
  global.gc();
  global.gc();
  mark('detached');
  assert.deepEqual(held.inspect(path), river);
  assert.ok(root().length);
}
console.log(
  JSON.stringify({
    version,
    name,
    board,
    steps,
    trial,
    phases,
    elapsedMs,
    policySha256,
    pathSha256,
    timingMs,
    bytes,
    policyBytes,
    trainingBytes,
    riverPolicyBytes,
    ev,
    gap,
    representatives,
    node: process.version,
    cpu: cpus()[0].model,
  }),
);
