import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardId } from '../../shared/analyzer.js';
import { rangeFromText, solveRiver, riverSchedule, type RiverSpot } from './river.js';
import { evaluateArena } from './arena.js';
import { runRiverSchedule, solveRiverWasm } from './wasm.js';

const options = { averaging: 'predictive' } as const;
const board = '7d 2h Qd 3c 3d'.split(' ').map(cardId);
const spot: RiverSpot = {
  board,
  pot: 100,
  stack: 300,
  ranges: [
    rangeFromText('AA,AQs:0.3,Th9h,AJs', board),
    rangeFromText('JJ,77,ATs:0.5,Th9h,QJs', board),
  ],
  betSizes: [
    [0.25, 0.5, 1.75],
    [0.5, 1],
  ],
  raiseSizes: [0.5, 1],
  maxRaises: 2,
};

test('The predictive schedule opens uniformly and weights the next root by 2^7', () => {
  const tiny: RiverSpot = {
    ...spot,
    stack: 100,
    ranges: [rangeFromText('AsAh', board), rangeFromText('Ts9s', board)],
    betSizes: [[1], []],
    raiseSizes: [],
    maxRaises: 0,
  };
  for (const solve of [solveRiver, solveRiverWasm]) {
    const s = solve(tiny, 2, options);
    assert.deepEqual(s.root.actions, ['check', 'bet 100']);
    const [[check, bet]] = s.strategy(s.root);
    assert.ok(Math.abs(check - 0.5 / 129) < 1e-12 && Math.abs(bet - 128.5 / 129) < 1e-12);
  }
});

test('Predictive policies survive repeated best response reads, checkpoints and a timed stop', () => {
  for (const t of [1, 2, 33, 96, 171]) {
    const ref = solveRiver(spot, t, options);
    const wasm = solveRiverWasm(spot, t + 4, {
      ...options,
      targetExploitability: 0,
      checkEvery: 3,
      stopAfterIteration: (k) => k === t,
    });
    assert.equal(wasm.iterations, t);
    assert.equal(wasm.policyIteration, ref.policyIteration);
    assert.deepEqual(wasm.ev, ref.ev);
    assert.deepEqual(wasm.floorEV, ref.floorEV);
    assert.deepEqual(wasm.averageExponents, [7, 7]);
    for (const d of ref.decisions) assert.deepEqual(wasm.strategy(d), ref.strategy(d));
    const {
      profiles: [p],
    } = evaluateArena(wasm, [{ name: 'policy', strategy: wasm.strategy }]);
    assert.ok(Math.abs(p.exploitability - ref.exploitability) < 1e-9);
  }
});

test('Turning the forecast off leaves the same cumulative regrets as ordinary discounting', () => {
  const a = riverSchedule(options);
  const ordinary = {
    ...riverSchedule({ averaging: 'refined' }),
    alpha: a.alpha,
    exponent: a.exponent,
    negativeRetention: a.negativeRetention,
  };
  const noHint = runRiverSchedule(spot, 37, options, { ...a, prediction: 0 });
  const control = runRiverSchedule(spot, 37, { averaging: 'refined' }, ordinary);
  const live = solveRiverWasm(spot, 37, options);
  for (const d of control.decisions) assert.deepEqual(noHint.strategy(d), control.strategy(d));
  assert.notDeepEqual(live.strategy(live.root), noHint.strategy(noHint.root));
});
