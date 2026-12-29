// Record the opening policy, whole-game EV and best responses for a no-rake public reference.
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { solveWideFlop } from '../research/solver/wide.ts';
import { cardName } from '../shared/analyzer.ts';
import assert from 'node:assert/strict';

const config = JSON.parse(
  readFileSync(new URL('../research/solver/external16.json', import.meta.url)),
);
const iterations = Number(process.argv[2] ?? 150);
const mode = process.argv[3] ?? 'compact';
assert.ok(['predictive', 'compact'].includes(mode));
const options = { backend: 'wasm', averaging: mode, iterations };
console.error('Starting', iterations, new Date().toISOString());
const g = solveWideFlop({ ...config, ...options });
const {
  backend,
  averaging,
  positivePower,
  negativeRetention,
  retentionRamp,
  averagePower,
  prediction,
  openingPrior,
  runoutsTrained,
  runoutsEvaluated,
  representatives,
  hands,
  trainingBytes,
  policyBytes,
  strategyBytes,
  timingMs,
  actions,
  ev,
  floorEV,
  exploitability,
} = g;
assert.equal(g.iterations, iterations);
assert.equal(averaging, mode);
assert.equal(runoutsTrained, 2352);
assert.equal(runoutsEvaluated, 2352);
assert.deepEqual(actions, ['check', 'bet 94']);
let line = [];
for (const label of ['bet 94', 'raise to 260', 'raise to 575', 'raise to 910']) {
  assert.ok(g.inspect(line).actions.includes(label));
  line.push(label);
}
assert.deepEqual(g.inspect(line).actions, ['fold', 'call']);
const root = Object.fromEntries(
  g.rows.map(({ hand, mix }) => [hand.map(cardName).join(''), mix[1]]),
);
console.log(
  JSON.stringify({
    engine: JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version,
    cpu: cpus()[0].model,
    node: process.version,
    config,
    iterations,
    backend,
    averaging,
    positivePower,
    negativeRetention,
    retentionRamp,
    averagePower,
    prediction,
    openingPrior,
    runoutsTrained,
    runoutsEvaluated,
    representatives,
    hands,
    trainingBytes,
    policyBytes,
    strategyBytes,
    timingMs,
    maxRSS: process.resourceUsage().maxRSS,
    actions,
    ev,
    floorEV,
    exploitability,
    root,
  }),
);
console.error({ ev, exploitability, timingMs });
