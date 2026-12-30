import assert from 'node:assert/strict';
import { test } from 'node:test';
import { solveWideTurn, solveWideFlop, type WideTurnConfig } from './wide.js';

const menu = {
  betSizes: [[0.5], [0.25, 0.75]] as [number[], number[]],
  raiseSizes: [0.5],
  maxRaises: 1,
};
const c: WideTurnConfig = {
  ...menu,
  board: 'Js 7s 3h 4d',
  oop: 'KK:0.4,JhJc,88,KQs',
  ip: 'KK,QQ,AhAs:0.25,98s',
  stack: 400,
  pot: 100,
  iterations: 3,
  river: menu,
};
function near(a: number, b: number, tol = 0.000001) {
  assert.ok(Math.abs(a - b) < tol, a + ' vs ' + b);
}

test('Wide turn forecast follows the raise menu and respects explicit settings', () => {
  const wide = { ...c, raiseSizes: [0.25, 0.5, 0.75, 1, 1.5] };
  const game = solveWideTurn(wide);
  assert.equal(game.averaging, 'packedPredictive');
  assert.equal(game.prediction, 0.25);
  assert.equal(game.positivePower, 1.4);
  assert.equal(game.retentionRamp, 32);
  assert.equal(solveWideTurn({ ...wide, maxRaises: 0 }).averaging, 'compact');
  assert.equal(solveWideTurn({ ...wide, averaging: 'compact' }).prediction, 0);
  assert.equal(solveWideTurn({ ...wide, prediction: 0.3 }).averaging, 'predictive');
  assert.equal(
    solveWideTurn({ ...wide, raiseSizes: wide.raiseSizes.slice(0, 4) }).averaging,
    'compact',
  );
  near(game.exploitability, game.replay().exploitability);
  const scalar = solveWideTurn({ ...wide, backend: 'typescript' });
  near(game.ev[0], scalar.ev[0], 0.001);
});

test('Uniform river opening shortcut preserves a full two-sided traversal', () => {
  // An asymmetric river with capped raises, a single surviving private
  // combo on some boards, and overlapping hands in the opposing range.
  const check = { betSizes: [[], []] as [number[], number[]], raiseSizes: [], maxRaises: 0 };
  const game = {
    ...c,
    ...check,
    board: 'Js 7s 3h',
    turn: check,
    oop: 'AhAd,AhAs:0.25',
    ip: 'AhAd,KcKs,KhKd:0.5',
    iterations: 1,
    suitIsomorphism: false,
    smallSums: false,
  };
  for (const river of [
    menu,
    { ...menu, betSizes: [[0.5], [0.5]] as [number[], number[]], maxRaises: 0 },
  ]) {
    const spec = { ...game, river, averaging: 'packedPredictive' as const };
    const a = solveWideFlop(spec),
      b = solveWideFlop({ ...spec, backend: 'typescript' });
    assert.equal(a.positivePower, 1.5);
    assert.equal(a.runoutsTrained, 2352);
    near(a.exploitability, b.exploitability);
    const replay = a.replay();
    for (const p of [0, 1]) {
      near(a.ev[p], b.ev[p]);
      near(a.floorEV[p], b.floorEV[p]);
      near(replay.floorEV[p], a.floorEV[p]);
    }
  }
});

test('Large short jobs use reduced sums, with opt-out and full precision on long jobs', () => {
  const cfg = {
    ...c,
    board: 'Ks 9s 2s',
    turn: menu,
    oop: 'AA,QQ,JJ,KQs,TT',
    ip: '88,99,AQs,AKs',
    iterations: 1,
  };
  const a = solveWideFlop(cfg);
  assert.ok(a.strategyBytes >= 32 * 1024 ** 2);
  assert.equal(a.smallSums, true);
  const b = solveWideFlop({ ...cfg, smallSums: false });
  assert.equal(b.smallSums, false);
  assert.ok(a.trainingBytes < b.trainingBytes && a.policyBytes < b.policyBytes);
  assert.equal(a.trainingBytes - b.trainingBytes, a.policyBytes - b.policyBytes);
  near(a.exploitability, a.replay().exploitability);
  const d = solveWideFlop({ ...cfg, iterations: 513, trainingBudgetMs: 0.01 });
  assert.equal(d.smallSums, true);
  assert.equal(d.iterations, 1);
  assert.equal(solveWideTurn({ ...c, iterations: 513 }).smallSums, false);
  assert.equal(solveWideFlop({ ...cfg, samples: 2 }).smallSums, false);
});
