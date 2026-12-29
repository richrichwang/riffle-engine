// node scripts/flop11profile.mjs > research/solver/flop11-profile.json
import assert from 'node:assert/strict';
import { Session } from 'node:inspector/promises';
import { cpus } from 'node:os';
import { loadLegacy, legacyHash } from './flop11legacy.mjs';
import example from '../research/solver/wide-example.json' with { type: 'json' };

const solve = await loadLegacy(true);
const iterations = 12;
const profiler = new Session();
profiler.connect();
await profiler.post('Profiler.enable');
await profiler.post('Profiler.setSamplingInterval', { interval: 1000 });
await profiler.post('Profiler.start');
const passMs = [];
let setupMs, last;
function phase(name) {
  const now = performance.now();
  if (name === 'setup') setupMs = now - start;
  else passMs.push(now - last);
  last = now;
}
const start = performance.now();
const result = solve({ ...example, iterations, phase });
const end = performance.now();
const { profile } = await profiler.post('Profiler.stop');
profiler.disconnect();
assert.equal(passMs.length, iterations);
const self = new Map();
for (const { callFrame, hitCount = 0 } of profile.nodes) {
  const key = callFrame.functionName || '(anonymous)';
  self.set(key, (self.get(key) ?? 0) + hitCount);
}
const samples = [...self.values()].reduce((a, b) => a + b, 0);
const top = [...self].sort(([, a], [, b]) => b - a).slice(0, 16);
console.log(
  JSON.stringify(
    {
      version: '1.0.0',
      legacyHash,
      cpu: cpus()[0].model,
      node: process.version,
      board: example.board,
      iterations,
      hands: result.hands,
      runouts: result.runoutsEvaluated,
      strategyBytes: result.strategyBytes,
      setupMs,
      passMs,
      scoringMs: end - last,
      elapsedMs: end - start,
      ev: result.ev,
      exploitability: result.exploitability,
      intervalMicroseconds: 1000,
      samples,
      topSelfSamples: Object.fromEntries(top),
    },
    null,
    2,
  ),
);
