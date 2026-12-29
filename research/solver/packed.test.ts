import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  evaluateArena,
  packRiverPolicy,
  solveConfig,
  unpackRiverPolicy,
  solveRiverAuto,
  minimumEV,
} from './index.js';

const demo = JSON.parse(readFileSync(new URL('compress-example.json', import.meta.url), 'utf8'));

test('RFP1 binds the action tree and hand order, decodes on fresh data and meets each seat target', () => {
  const sol = solveConfig({ ...demo, iterations: 300 });
  assert.deepEqual(sol.averageExponents, [6, 6]);
  const packed = packRiverPolicy(sol);
  assert.ok(packed.bytes.length < packed.sourceTableBytes);
  assert.deepEqual(packed.passed, [true, true]);
  const copy = Buffer.from(packed.bytes);
  const policy = unpackRiverPolicy(structuredClone(sol.spot), copy);
  const report = evaluateArena(sol, [{ name: 'Source', strategy: sol.strategy }, policy]);
  assert.deepEqual(report.profiles[1].floorEV, packed.floorEV);
  assert.deepEqual(report.matrix[1][0].ev, packed.ev);
  assert.deepEqual(packRiverPolicy(sol).bytes, packed.bytes);
  for (const p of [0, 1]) {
    assert.ok(packed.ev[p] >= minimumEV(sol.ev[p], 0.99) - 1e-9);
    assert.ok(packed.floorEV[p] >= minimumEV(sol.floorEV[p], 0.99) - 1e-9);
  }
  const altered = structuredClone(sol.spot);
  altered.ranges[1].reverse();
  assert.throws(() => unpackRiverPolicy(altered, copy), /Invalid/);
  assert.throws(() => unpackRiverPolicy({ ...sol.spot, pot: 101 }, copy), /Invalid/);
  assert.throws(() => unpackRiverPolicy(sol.spot, copy.subarray(0, copy.length - 1)), /Invalid/);
  assert.throws(
    () => unpackRiverPolicy(sol.spot, Buffer.concat([copy, Buffer.alloc(1)])),
    /Invalid/,
  );
  copy[copy.length - 1] ^= 255;
  assert.throws(() => unpackRiverPolicy(sol.spot, copy), /Invalid/);
  assert.throws(() => packRiverPolicy(sol, 0), /Retention/);
});
test('100% retention uses dense fallback for unsafe quantization and supports dead hands', () => {
  const { spot } = solveConfig({
    ...demo,
    oop: 'AsAd,AcKc,QhJh,3s3c',
    ip: 'KhJs,AsKh,8h9h',
    iterations: 10,
  });
  spot.ranges[0][1].weight = 0;
  const s = solveRiverAuto(spot, 41);
  const packed = packRiverPolicy(s, 1);
  assert.ok(packed.seats.some((x) => x.encoding === 'float64'));
  assert.ok(packed.passed.every(Boolean));
  assert.deepEqual(
    solveConfig({ ...demo, recencyBudget: 0, iterations: 10 }).ev,
    solveConfig({ ...demo, averaging: 'adaptive', iterations: 10 }).ev,
  );
});

test('more than sixteen distinct weights use wide range identifiers and resist silent changes', () => {
  const { spot } = solveConfig({ ...demo, iterations: 2 });
  spot.ranges[0].forEach((r, i) => {
    r.weight = (1 + i) / 100;
  });
  const sol = solveRiverAuto(spot, 40, { averaging: 'accelerated' });
  const result = packRiverPolicy(sol);
  assert.deepEqual(result.passed, [true, true]);
  assert.deepEqual(
    unpackRiverPolicy(spot, result.bytes).strategy(sol.root).length,
    sol.hands[0].length,
  );
  spot.ranges[0][19].weight += 1e-5;
  assert.throws(() => unpackRiverPolicy(spot, result.bytes), /Invalid/);
});
