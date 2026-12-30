// Additional convergence check on the flop where full prediction won at 32 updates.
import { readFileSync } from 'node:fs';
import { solveWideFlop } from '../research/solver/wide.ts';
import assert from 'node:assert/strict';
const { config } = readFileSync(
  new URL('../research/solver/wide15.ndjson', import.meta.url),
  'utf8',
)
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l))
  .find((r) => r.name === 'flop' && r.mode === 'fixed');
const averaging = process.argv[2];
assert.ok(['compact', 'predictive', 'packedPredictive'].includes(averaging));
const game = solveWideFlop({ ...config, iterations: 256, backend: 'wasm', averaging });
const { iterations, trainingBytes, policyBytes, floorEV, exploitability, runoutsEvaluated } = game;
const replay = game.replay();
assert.ok(Math.abs(replay.exploitability - exploitability) < 1e-5);
console.log(
  JSON.stringify({
    board: config.board,
    averaging,
    iterations,
    trainingBytes,
    policyBytes,
    floorEV,
    exploitability,
    runoutsEvaluated,
    replay,
  }),
);
