// node --import tsx scripts/wide15lab.mjs CACHE {turn|flop|rust-turn|rust-flop} {fixed|timed|uniform|input}
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { solveWideTurn, solveWideFlop } from '../research/solver/wide.ts';
import { cases, budget, upstream } from './wide15lab-fixtures.mjs';
import { physical, auditLab, auditRust } from './wide15lab-audit.mjs';

const [root, name, mode] = process.argv.slice(2);
assert.ok(Object.hasOwn(cases, name));
const config = cases[name];
if (mode === 'input') {
  console.log(JSON.stringify(config));
  process.exit(0);
}
const rust = name.startsWith('rust-');
const uniform = mode === 'uniform';
assert.ok(mode === 'fixed' || mode === 'timed' || (uniform && rust));
const limit = budget(name);
const budgetMs = mode === 'timed' ? limit.budgetMs : null;
const iterations = uniform ? 1 : limit.iterations;
const prefix = join(root, name + '-' + mode);
const lab = JSON.parse(readFileSync(prefix + '.json', 'utf8'));
assert.deepEqual(config, lab.config);
assert.equal(lab.stats.budgetMs, budgetMs);
if (budgetMs) assert.ok(lab.stats.clockMs >= budgetMs);
else assert.equal(lab.stats.iterations, iterations);
const solve = config.turn ? solveWideFlop : solveWideTurn;
const mark = process.cpuUsage();
const game = solve({
  ...config,
  averaging: 'predictive',
  backend: 'wasm',
  ...(uniform ? { openingPrior: 'uniform' } : {}),
  ...(budgetMs ? { iterations: 1000000, trainingBudgetMs: budgetMs } : { iterations }),
});
const cpu = process.cpuUsage(mark);
const {
  averaging,
  openingPrior,
  backend,
  retentionRamp,
  negativeRetention,
  prediction,
  averagePower,
  positivePower,
  ev,
  floorEV,
  exploitability,
  timingMs,
  hands,
  strategyBytes,
  policyBytes,
  trainingBytes,
  runoutsTrained,
  runoutsEvaluated,
  representatives,
} = game;
assert.equal(averaging, 'predictive');
assert.equal(retentionRamp, config.turn ? 16 : 32);
assert.equal(runoutsTrained, config.turn ? 2352 : 48);
assert.equal(runoutsTrained, runoutsEvaluated);
const clockMs = timingMs.setup + timingMs.training;
if (budgetMs) assert.ok(clockMs >= budgetMs);
else assert.equal(game.iterations, iterations);
const riffle = {
  averaging,
  openingPrior,
  backend,
  retentionRamp,
  negativeRetention,
  prediction,
  averagePower,
  positivePower,
  iterations: game.iterations,
  clockMs,
  timingMs,
  cpuIncludingScoringMs: (cpu.user + cpu.system) / 1000,
  ev,
  floorEV,
  exploitability,
  hands,
  strategyBytes,
  policyBytes,
  trainingBytes,
  runoutsTrained,
  runoutsEvaluated,
  representatives,
  maxRSS: process.resourceUsage().maxRSS,
};
const validation = rust ? auditRust(config, lab, game) : auditLab(config, prefix, game);
console.log(
  JSON.stringify({
    name,
    mode,
    budgetMs,
    upstream,
    config,
    cpu: cpus()[0].model,
    node: process.version,
    labBackend: rust ? 'Rust WASM (single worker)' : 'NumPy',
    physical: physical(config),
    lab: lab.stats,
    riffle,
    validation,
  }),
);
