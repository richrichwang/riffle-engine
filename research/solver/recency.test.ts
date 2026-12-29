import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { solveRiver } from './river.js';
import { solveRiverWasm } from './wasm.js';
import { evaluateArena } from './arena.js';
import { toSpot } from './lab.js';

const spot = toSpot(
  JSON.parse(readFileSync(new URL('arena-example.json', import.meta.url), 'utf8')),
);
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-9, x + ' vs ' + y);
test('both backends return the same policies for each schedule and reprice the chosen strategy', () => {
  for (const averaging of ['standard', 'adaptive', 'cubic', 'recent'] as const) {
    for (const recencyBudget of averaging === 'adaptive' ? [0, 0.02, 10] : [0]) {
      const opts = { averaging, recencyBudget, checkEvery: 5, targetExploitability: 0.1 };
      const ts = solveRiver(spot, 80, opts),
        w = solveRiverWasm(spot, 80, opts);
      assert.equal(ts.iterations, w.iterations);
      assert.deepEqual(ts.floorEV, w.floorEV);
      assert.deepEqual(ts.averageExponents, w.averageExponents);
      if (averaging === 'cubic') assert.deepEqual(w.averageExponents, [3, 3]);
      if (averaging === 'recent') assert.deepEqual(w.averageExponents, [5, 5]);
      for (const n of ts.decisions) assert.deepEqual(ts.strategy(n), w.strategy(w.decisions[n.id]));
      const arena = evaluateArena(w, [{ name: 'check', strategy: w.strategy }]).profiles[0];
      near(arena.exploitability, w.exploitability);
      for (const p of [0, 1]) near(arena.floorEV[p], w.floorEV[p]);
    }
  }
});
test('the risk budget is relative to the safer policy at the same checkpoint, per seat', () => {
  let changed = 0;
  for (const t of [7, 22, 48, 120]) {
    const baseline = solveRiverWasm(spot, t, { averaging: 'adaptive' });
    const recent = solveRiverWasm(spot, t, { averaging: 'recent' });
    for (const recencyBudget of [0, 0.0025, 0.05, 1]) {
      const r = solveRiverWasm(spot, t, { averaging: 'adaptive', recencyBudget });
      for (const p of [0, 1]) {
        assert.ok(baseline.floorEV[p] - r.floorEV[p] <= recencyBudget + 1e-9);
        const useRecent = baseline.floorEV[p] - recent.floorEV[p] < recencyBudget;
        const selected = useRecent ? recent : baseline;
        near(selected.floorEV[p], r.floorEV[p]);
        assert.equal(r.averageExponents[p], selected.averageExponents[p]);
        changed += Number(r.averageExponents[p] !== baseline.averageExponents[p]);
      }
    }
  }
  assert.ok(changed > 0);
});
test('both backends reject malformed budgets and a nonzero budget on a fixed schedule', () => {
  for (const solve of [solveRiver, solveRiverWasm]) {
    for (const recencyBudget of [-1, NaN, Infinity])
      assert.throws(
        () => solve(spot, 10, { averaging: 'adaptive', recencyBudget }),
        /recencyBudget/,
      );
    assert.throws(
      () => solve(spot, 10, { averaging: 'standard', recencyBudget: 1 }),
      /recencyBudget/,
    );
  }
});
