// Verify the separately measured Lab sessions against the same physical games.
// The Rust endpoint exposes strategies on the starting street only.
// The older NumPy strategy files include every street and permit cross-play.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cpus } from 'node:os';
import { cases, budget, upstream } from './wide15lab-fixtures.mjs';
import { physical, auditLab, auditRust } from './wide15lab-audit.mjs';
import { solveWideTurn, solveWideFlop } from '../research/solver/wide.ts';

const [root, name] = process.argv.slice(2);
assert.ok(Object.hasOwn(cases, name));
const config = cases[name];
const rust = name.startsWith('rust-');
const target = budget(name);
const iterations = rust ? 1 : target.iterations;
const solver = config.turn ? solveWideFlop : solveWideTurn;
const game = solver({
  ...config,
  backend: 'wasm',
  iterations,
  ...(rust ? { openingPrior: 'uniform' } : {}),
});
assert.equal(game.runoutsEvaluated, config.turn ? 2352 : 48);
assert.equal(game.runoutsTrained, game.runoutsEvaluated);
assert.equal(game.iterations, iterations);
const { hands, ev, floorEV, exploitability, averaging, openingPrior, representatives, timingMs } =
  game;
const out = {
  name,
  config,
  upstream,
  node: process.version,
  cpu: cpus()[0].model,
  physical: physical(config),
  riffle: {
    hands,
    iterations,
    ev,
    floorEV,
    exploitability,
    averaging,
    openingPrior,
    representatives,
    timingMs,
  },
};
const input = (mode) => {
  const prefix = join(root, name + '-' + mode);
  const lab = JSON.parse(readFileSync(prefix + '.json', 'utf8'));
  assert.deepEqual(lab.config, config);
  if (mode === 'timed') {
    assert.equal(lab.stats.budgetMs, target.budgetMs);
    assert.ok(lab.stats.clockMs >= target.budgetMs);
  } else {
    assert.equal(lab.stats.budgetMs, null);
    assert.equal(lab.stats.iterations, mode === 'uniform' ? 1 : target.iterations);
  }
  if (rust) {
    assert.equal(lab.name, name);
    assert.equal(lab.mode, mode);
    assert.deepEqual(auditRust(config, lab, game).handCounts, hands);
  } else {
    out.crossPlay = auditLab(config, prefix, game);
  }
  return lab.stats;
};
out.fixed = input('fixed');
if (rust) {
  out.timed = input('timed');
  out.uniform = input('uniform');
} else {
  const prior = readFileSync(new URL('../research/solver/wide15lab.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map(JSON.parse)
    .find((r) => r.name === name && r.mode === 'fixed');
  for (const key of ['ev', 'floorEV', 'exploitability', 'nodes', 'iterations', 'policyBytes'])
    assert.deepEqual(out.fixed[key], prior.lab[key]);
}
console.log(JSON.stringify(out));
