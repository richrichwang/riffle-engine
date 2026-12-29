import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solveWideTurn, solveWideFlop, type WideTurnConfig, type WidePolicy } from './wide.js';
const off: WideTurnConfig['river'] = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 };
const game: WideTurnConfig = {
  board: 'Js 8h 2s Qd',
  oop: 'JJ,ATs:0.25',
  ip: 'QQ,98s:0.5,AJs',
  pot: 160,
  stack: 480,
  betSizes: [
    [0.25, 0.5, 0.75, 1],
    [0.25, 0.75],
  ],
  raiseSizes: [0.5, 1],
  maxRaises: 1,
  river: { betSizes: [[0.5], [0.75]], raiseSizes: [], maxRaises: 0 },
  iterations: 9,
};
function near(x: number, y: number, eps = 0.0005) {
  assert.ok(Math.abs(x - y) < eps, x + ' vs ' + y);
}
test('Forecast kernels track reference on weighted ranges, asymmetric menus and binary rivers', () => {
  for (const river of [
    game.river,
    { ...off, betSizes: game.betSizes, raiseSizes: [0.5], maxRaises: 1 },
  ]) {
    const c = { ...game, river, averaging: 'predictive' as const, suitIsomorphism: false };
    const a = solveWideTurn({ ...c, backend: 'wasm' }),
      b = solveWideTurn({ ...c, backend: 'typescript' });
    assert.equal(a.prediction, 0.25);
    assert.equal(a.retentionRamp, 32);
    assert.equal(a.trainingBytes, 3 * a.policyBytes);
    assert.equal(b.trainingBytes, 3 * b.policyBytes);
    near(a.exploitability, b.exploitability);
    near(a.ev[0], b.ev[0]);
    near(a.floorEV[1], b.floorEV[1]);
    near(a.exploitability, a.replay(() => null).exploitability, 1e-6);
    a.rows.forEach((row, i) => row.mix.forEach((p, j) => near(p, b.rows[i].mix[j])));
  }
});
test('Replaying a replacement profile recomputes both seats, blocker payoffs and best responses', () => {
  const c = { ...game, river: off };
  const game1 = solveWideTurn({ ...c, iterations: 1, openingPrior: 'uniform' });
  const g = solveWideTurn(c);
  const uniform: WidePolicy = ({ actions, hands }) =>
    new Float64Array(actions.length * hands.length).fill(1 / actions.length);
  const replay = g.replay(uniform);
  near(replay.ev[0], game1.ev[0]);
  near(replay.floorEV[0], game1.floorEV[0]);
  near(replay.floorEV[1], game1.floorEV[1]);
  assert.throws(() => g.replay(() => [1]), /length/);
  near(g.replay().exploitability, g.exploitability, 1e-6);
});
test('Flop uses a faster memory ramp, sampled runs preserve cubic, explicit controls bypass defaults', () => {
  const c = { ...game, board: 'Js 8h 2s', turn: off, river: off, iterations: 2 };
  const g = solveWideFlop({ ...c, averaging: 'predictive' });
  assert.equal(g.prediction, 0.2);
  assert.equal(g.retentionRamp, 16);
  assert.equal(g.runoutsTrained, 2352);
  assert.equal(solveWideFlop({ ...c, samples: 3 }).averaging, 'cubic');
  const no = solveWideTurn({ ...game, negativeRetention: 0.7, prediction: 0 });
  assert.equal(no.retentionRamp, 0);
  assert.equal(no.trainingBytes, 2 * no.policyBytes);
  const old = solveWideTurn({ ...game, averaging: 'refined' });
  assert.equal(old.negativeRetention, 0.25);
  assert.equal(old.prediction, 0);
  assert.notEqual(old.exploitability, no.exploitability);
});
test('Training clock completes one pass and rejects mixed clocks or invalid coefficients', () => {
  const g = solveWideTurn({ ...game, trainingBudgetMs: 1e-6 });
  assert.equal(g.iterations, 1);
  assert.equal(g.runoutsEvaluated, 48);
  for (const bad of [
    { prediction: NaN },
    { positivePower: 4 },
    { averagePower: 0 },
    { trainingBudgetMs: 0 },
    { trainingBudgetMs: 1, timeBudgetMs: 1 },
    { averaging: 'refined' as const, prediction: 0.3 },
  ])
    assert.throws(() => solveWideTurn({ ...game, ...bad }), RangeError);
});
