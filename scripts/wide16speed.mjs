// Compare identical work, one pinned CPU per game. A fresh process for
// each engine avoids retaining another engine's policy during peak RSS.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cpus } from 'node:os';
import { defineSpot, createRun } from 'poker-flopsolve';
const [legacy, name, version, round] = process.argv.slice(2);
const panel = readFileSync(new URL('../research/solver/wide15.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((x) => JSON.parse(x))
  .filter((x) => x.mode === 'fixed');
const row = panel.find((x) => x.name === name);
const c = row.config;
const { board, pot, stack, oop, ip } = c;
const menus = c.turn ? [c, c.turn, c.river] : [c, c.river];
const multiplier = Number(process.argv[6] ?? 1);
assert.ok([1, 4].includes(multiplier));
const steps =
  multiplier * Math.max(3, Math.round((2500 * row.predictive.iterations) / row.predictive.clock));
assert.equal(
  JSON.parse(readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve'))))
    .version,
  '0.5.0',
);
if (version === 'predictive')
  assert.equal(JSON.parse(readFileSync(resolve(legacy, 'package.json'))).version, '1.5.0');
const local = version === 'compact' || version === 'stable' || version === 'full';
assert.ok(local || version === 'predictive' || version === 'peer');
const api =
  version === 'peer'
    ? null
    : local
      ? await import('../research/solver/wide.ts')
      : await import(pathToFileURL(resolve(legacy, 'research/solver/index.js')).href);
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
let stats;
global.gc?.();
if (version === 'peer') {
  const start = performance.now();
  const run = createRun(defineSpot(params), {
    workers: 1,
    precision: 'f32',
    algorithm: 'dcfr',
    iterations: steps,
  });
  const setup = performance.now() - start;
  while (run.completed < steps) run.step(1);
  const training = performance.now() - start - setup;
  assert.equal(run.completed, steps);
  assert.equal(run.workers, 1);
  assert.equal(run.engine, 'wasm');
  stats = { setup, training };
  run.close();
} else {
  const game = (c.turn ? api.solveWideFlop : api.solveWideTurn)({
    ...c,
    iterations: steps,
    averaging: version === 'compact' ? 'compact' : version === 'full' ? 'predictive' : undefined,
    backend: 'wasm',
  });
  assert.equal(
    game.averaging,
    version === 'stable'
      ? c.turn || c.raiseSizes.length >= 5
        ? 'packedPredictive'
        : 'compact'
      : version === 'full'
        ? 'predictive'
        : version,
  );
  assert.equal(game.iterations, steps);
  assert.equal(game.runoutsTrained, c.turn ? 2352 : 48);
  const { setup, training, total } = game.timingMs;
  stats = {
    setup,
    training,
    total,
    averaging: game.averaging,
    trainingBytes: game.trainingBytes,
    policyBytes: game.policyBytes,
    gap: game.exploitability,
  };
}
console.log(
  JSON.stringify({
    name,
    version,
    round: +round,
    steps,
    board,
    ...stats,
    clock: stats.setup + stats.training,
    peakKiB: process.resourceUsage().maxRSS,
    node: process.version,
    cpu: cpus()[0].model,
  }),
);
