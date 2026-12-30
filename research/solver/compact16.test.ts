import assert from 'node:assert/strict';
import { test } from 'node:test';
import { solveWideTurn, solveWideFlop, type WideTurnConfig } from './wide.js';
const spot: WideTurnConfig = {
  board: 'Qc 7h 6s 5d',
  pot: 160,
  stack: 480,
  oop: 'QQ:0.5,AKs,A6s:0.25,99,JJ',
  ip: 'QQ,AKs:0.5,TT,A6s',
  betSizes: [[0.25, 0.5, 1], [0.75]],
  raiseSizes: [0.6],
  maxRaises: 1,
  iterations: 7,
  river: {
    betSizes: [
      [0.25, 0.75],
      [0.25, 0.75, 1.5],
    ],
    raiseSizes: [0.5, 1],
    maxRaises: 2,
  },
};
function near(x: number, y: number, tolerance = 1e-4) {
  assert.ok(Math.abs(x - y) < tolerance, x + ' vs ' + y);
}
test('Two-vector river responses preserve blockers, ties, padded lanes and both seats of weighted trees', () => {
  for (const board of ['Qc 7h 6s 5d', '8s 9s Ts Js', 'Ac 9h 7h 3c', '9c 9h 6s 6c']) {
    for (const maxRaises of [0, 1, 2]) {
      const game = { ...spot, board, river: { ...spot.river, maxRaises }, suitIsomorphism: false };
      const a = solveWideTurn({ ...game, backend: 'wasm' }),
        b = solveWideTurn({ ...game, backend: 'typescript' });
      assert.equal(a.averaging, 'compact');
      assert.equal(a.positivePower, 1.4);
      assert.equal(a.prediction, 0);
      assert.equal(a.trainingBytes, 2 * a.policyBytes);
      assert.equal(b.trainingBytes, 2 * b.policyBytes);
      const replay = a.replay();
      for (const p of [0, 1]) {
        near(a.ev[p], replay.ev[p], 1e-6);
        near(a.floorEV[p], replay.floorEV[p], 1e-6);
        near(a.ev[p], b.ev[p], 0.005);
        near(a.floorEV[p], b.floorEV[p], 0.005);
      }
    }
  }
});
test('The prior wide schedule stays reproducible when explicitly requested or customized', () => {
  const a = solveWideTurn({ ...spot, averaging: 'predictive' });
  const b = solveWideTurn({ ...spot, prediction: 0.25 });
  assert.equal(a.trainingBytes, 3 * a.policyBytes);
  assert.equal(a.positivePower, 1.2);
  assert.deepEqual(a.rows, b.rows);
  assert.equal(solveWideTurn({ ...spot, negativeRetention: 0.3 }).averaging, 'predictive');
  assert.throws(
    () => solveWideTurn({ ...spot, averaging: 'compact', prediction: 0.2 }),
    /predictive/,
  );
  assert.equal(solveWideTurn({ ...spot, averaging: 'refined' }).retentionRamp, 0);
  const lean = solveWideTurn(spot);
  assert.equal(lean.trainingBytes * 3, a.trainingBytes * 2);
  assert.equal(lean.retentionRamp, 32);
});
test('All-in turns, full public river coverage and single-size defaults', () => {
  const check = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 } as WideTurnConfig['river'];
  const c = { ...spot, stack: 80, board: 'Tc 8c 2c', turn: check, river: check, iterations: 2 };
  const g = solveWideFlop(c);
  assert.equal(g.averaging, 'packedPredictive');
  assert.equal(g.retentionRamp, 16);
  assert.equal(g.runoutsTrained, 2352);
  near(g.replay().exploitability, g.exploitability);
  assert.equal(solveWideFlop({ ...c, samples: 2 }).averaging, 'cubic');
  assert.equal(solveWideTurn({ ...spot, ...check, river: check }).averaging, 'accelerated');
});
