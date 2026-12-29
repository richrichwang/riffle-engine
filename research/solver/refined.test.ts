import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { riverSchedule, solveRiver } from './river.js';
import { solveRiverWasm, runRiverSchedule } from './wasm.js';
import { toSpot } from './lab.js';
import { evaluateArena } from './arena.js';
import { solveWideTurn } from './wide.js';

test('A late spike restores a complete policy with matching EVs and an accurate iteration count', () => {
  const [header] = readFileSync(new URL('river12-old-fixed.ndjson', import.meta.url), 'utf8').split(
    '\n',
    1,
  );
  const c = JSON.parse(header).templates[1];
  const spot = toSpot({
    ...c,
    board: 'Ks 7c 3c Ah 4c',
    iterations: 2000,
    betSizes: [c.bets, c.bets],
    raiseSizes: c.raises,
    maxRaises: c.cap,
  });
  const options = { averaging: 'refined' as const };
  const checkpoint = solveRiverWasm(spot, 1024, options);
  const unguarded = runRiverSchedule(spot, 2000, options, {
    ...riverSchedule(options),
    safeguard: false,
  });
  assert.ok(unguarded.exploitability > 10 * checkpoint.exploitability);
  const ts = solveRiver(spot, 2000, { ...options, checkEvery: 250, targetExploitability: 0 });
  const wasm = solveRiverWasm(spot, 3000, { ...options, stopAfterIteration: (t) => t === 2000 });
  for (const g of [ts, wasm]) {
    assert.equal(g.iterations, 2000);
    assert.equal(g.policyIteration, 1024);
    assert.deepEqual(g.ev, checkpoint.ev);
    assert.deepEqual(g.floorEV, checkpoint.floorEV);
    assert.equal(g.exploitability, checkpoint.exploitability);
    for (const d of g.decisions) assert.deepEqual(g.strategy(d), checkpoint.strategy(d));
    const {
      profiles: [p],
    } = evaluateArena(g, [{ name: 'selected', strategy: g.strategy }]);
    assert.ok(Math.abs(p.exploitability - g.exploitability) < 1e-9);
  }
});

test('Refined uses the fifth-power average and accepts the final iterate when it is better', () => {
  const spot = toSpot({
    board: '7d 2h Qd 3c 3d',
    oop: 'AsAh',
    ip: 'Ts9s',
    pot: 100,
    stack: 100,
    iterations: 2,
    betSizes: [[1], []],
    raiseSizes: [],
    maxRaises: 0,
  });
  for (const solve of [solveRiverWasm, solveRiver]) {
    const s = solve(spot, 2, { averaging: 'refined' });
    assert.ok(Math.abs(s.strategy(s.root)[0][0] - 0.5 / 33) < 1e-12);
    const long = solve(spot, 1031, { averaging: 'refined' });
    assert.equal(long.iterations, 1031);
    assert.equal(long.policyIteration, 1031);
    assert.throws(() => solve(spot, 1, { averaging: 'refined', recencyBudget: 1 }), /adaptive/);
  }
});

test('Multi-size turns can still select the refined schedule with or without WASM', () => {
  const menu = {
    betSizes: [
      [0.25, 0.5, 1],
      [0.5, 1],
    ] as [number[], number[]],
    raiseSizes: [0.5, 1],
    maxRaises: 2,
  };
  const spot = {
    board: 'Ks 9h 3d 4s',
    oop: 'AsAc,KhKd,JTs:0.75',
    ip: 'KQo,Ah7h',
    pot: 100,
    stack: 650,
    iterations: 4,
    ...menu,
    river: menu,
  };
  const g = solveWideTurn({ ...spot, averaging: 'refined' });
  const ts = solveWideTurn({ ...spot, backend: 'typescript', averaging: 'refined' });
  assert.equal(g.averaging, 'refined');
  assert.equal(g.negativeRetention, 0.25);
  assert.deepEqual(g.ev, ts.ev);
  assert.deepEqual(g.floorEV, ts.floorEV);
  assert.deepEqual(g.rows, ts.rows);
  assert.equal(solveWideTurn({ ...spot, averaging: 'accelerated' }).negativeRetention, 0.5);
});
