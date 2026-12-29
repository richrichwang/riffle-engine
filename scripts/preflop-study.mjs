// Re-evaluate all held-out depths. Timings go to stderr, reproducible values to stdout.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { compressPreflop, solvePreflop } from '../research/solver/preflop.ts';

const rows = readFileSync(new URL('../research/solver/preflop-lp.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((x) => JSON.parse(x));
const elapsed = { solve: [], neural: [] };
const all = [];
function run(stackBB, method) {
  const n = method === 'neural' ? 25 : 1;
  const start = performance.now();
  let value;
  for (let i = 0; i < n; i++) value = solvePreflop({ stackBB, method });
  elapsed[method].push((performance.now() - start) / n);
  return value;
}
for (const method of ['solve', 'neural']) solvePreflop({ stackBB: 10, method });
for (const { stackBB, lpEV } of rows) {
  const a = run(stackBB, 'solve'),
    b = run(stackBB, 'neural');
  const c = compressPreflop({ stackBB, maxLossBB: 0.005 });
  for (const v of [a, b]) assert.ok(v.floorEV[0] <= lpEV + 1e-8 && lpEV <= -v.floorEV[1] + 1e-8);
  for (const chart of [c.jam, c.call]) {
    assert.ok(chart.floorLossBB <= 0.005 + 1e-12 && chart.fixedLossBB <= 0.005 + 1e-12);
  }
  const handError =
    a.hands.reduce(
      (s, h, i) =>
        s + h.combos * (Math.abs(h.jam - b.hands[i].jam) + Math.abs(h.call - b.hands[i].call)),
      0,
    ) /
    (2 * 1326);
  const line = {
    stackBB,
    lpEV,
    solveEV: a.ev[0],
    neuralEV: b.ev[0],
    solveGap: a.exploitability,
    neuralGap: b.exploitability,
    neuralFloorLoss: Math.max(lpEV - b.floorEV[0], -lpEV - b.floorEV[1]),
    handError,
    jamRules: c.jam.rules.length,
    callRules: c.call.rules.length,
    proofs: Number(c.jam.minimumProven) + Number(c.call.minimumProven),
    maxFixedLoss: Math.max(c.jam.fixedLossBB, c.call.fixedLossBB),
    maxFloorLoss: Math.max(c.jam.floorLossBB, c.call.floorLossBB),
  };
  all.push(line);
  console.log(JSON.stringify(line));
}
for (const [method, times] of Object.entries(elapsed)) {
  times.sort((a, b) => a - b);
  console.error(method, 'median ms per call', (times[8] + times[9]) / 2);
}
for (const key of [
  'solveGap',
  'neuralGap',
  'neuralFloorLoss',
  'handError',
  'jamRules',
  'callRules',
  'proofs',
  'maxFloorLoss',
  'maxFixedLoss',
]) {
  const values = all.map((row) => row[key]);
  console.error(
    key,
    'mean',
    values.reduce((s, x) => s + x, 0) / values.length,
    'max',
    Math.max(...values),
  );
}
