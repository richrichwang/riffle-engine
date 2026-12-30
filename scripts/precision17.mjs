// Measure accuracy at fixed work. The 256-step follow-up uses the flop
// with a residual high-precision advantage in v1.6.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { solveWideFlop } from '../research/solver/wide.ts';

const [name, version, n] = process.argv.slice(2);
const row = readFileSync(new URL('../research/solver/stable16.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((x) => JSON.parse(x))
  .find((x) => x.name === name && x.mode === 'fixed');
const iterations = Number(n);
assert.ok(row.config.turn && (iterations === 32 || (name === 'flop' && iterations === 256)));
assert.ok(['predictive', 'packedPredictive', 'small', 'compact', 'uniform'].includes(version));
const g = solveWideFlop({
  ...row.config,
  backend: 'wasm',
  iterations,
  averaging: ['small', 'uniform'].includes(version) ? 'packedPredictive' : version,
  openingPrior: version === 'uniform' ? 'uniform' : undefined,
  smallSums: version === 'small',
});
const {
  averaging,
  openingPrior,
  trainingBytes,
  policyBytes,
  workspaceBytes,
  ev,
  floorEV,
  exploitability,
  runoutsTrained,
} = g;
const replay = g.replay();
for (const p of [0, 1]) {
  assert.ok(Math.abs(replay.ev[p] - ev[p]) < 1e-5);
  assert.ok(Math.abs(replay.floorEV[p] - floorEV[p]) < 1e-5);
}
console.log(
  JSON.stringify({
    name,
    board: row.config.board,
    version,
    iterations,
    averaging,
    openingPrior,
    trainingBytes,
    policyBytes,
    workspaceBytes,
    ev,
    floorEV,
    exploitability,
    runoutsTrained,
    replay,
  }),
);
