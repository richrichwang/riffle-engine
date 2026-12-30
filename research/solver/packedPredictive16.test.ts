import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solveWideFlop, solveWideTurn, type WideFlopConfig } from './wide.js';
const menu = {
  betSizes: [
    [0.35, 0.85],
    [0.5, 1],
  ] as [number[], number[]],
  raiseSizes: [0.5],
  maxRaises: 1,
};
const c: WideFlopConfig = {
  ...menu,
  board: '8s 6s 2s',
  pot: 100,
  stack: 115,
  oop: '8h8d,KhKs,AhKd:0.6,AhAc',
  ip: 'AhKd,QdQc,9d7s:0.5,AhAc,KcKs',
  turn: menu,
  river: menu,
  iterations: 6,
};
function near(a: number, b: number, epsilon = 1e-5) {
  assert.ok(Number.isFinite(a) && Math.abs(a - b) < epsilon, a + ' vs ' + b);
}
test('Packed prediction uses two buffers. Weighted, overlapping and odd ranges replay exactly', () => {
  const game = solveWideFlop(c);
  assert.equal(game.averaging, 'packedPredictive');
  assert.equal(game.prediction, 0.2);
  assert.equal(game.trainingBytes, 2 * game.policyBytes);
  assert.equal(game.runoutsTrained, 2352);
  const replay = game.replay();
  for (const p of [0, 1]) {
    near(game.ev[p], replay.ev[p]);
    near(game.floorEV[p], replay.floorEV[p]);
  }
  const full = solveWideFlop({ ...c, averaging: 'predictive' });
  assert.equal(full.trainingBytes, 3 * game.policyBytes);
  const lean = solveWideFlop({ ...c, averaging: 'compact' });
  assert.equal(lean.prediction, 0);
  assert.equal(lean.trainingBytes, game.trainingBytes);
  assert.notEqual(lean.exploitability, game.exploitability);
  for (const row of game.rows) {
    near(
      row.mix.reduce((a, b) => a + b, 0),
      1,
    );
    assert.ok(row.mix.every((x) => x >= 0 && x <= 1));
  }
});
test('Packed SIMD agrees with scalar on binary and multi-action rivers with shared suits', () => {
  const off = { betSizes: [[], []] as [number[], number[]], raiseSizes: [], maxRaises: 0 };
  const game = { ...c, board: 'As 9s 6s', oop: 'KK,77', ip: 'QQ,77', turn: off, iterations: 4 };
  for (const river of [
    menu,
    { ...menu, betSizes: [[0.75], [0.75]] as [number[], number[]], maxRaises: 0 },
  ]) {
    const d = { ...game, river, stack: 200, suitIsomorphism: false };
    const v = solveWideFlop(d);
    const s = solveWideFlop({ ...d, backend: 'typescript' });
    assert.equal(s.trainingBytes, 2 * s.policyBytes);
    // The SIMD fold sweep uses strength order instead of input order.
    // A rounding difference around zero can change later strategies.
    // Bound the independent training runs to 1 bp here. Score the same
    // exported policy on all physical boards to a much tighter tolerance.
    const replay = v.replay();
    for (const p of [0, 1]) {
      near(v.ev[p], replay.ev[p], 1e-6);
      near(v.floorEV[p], replay.floorEV[p], 1e-6);
    }
    const tolerance = river === menu ? 0.01 : 1e-6;
    near(v.ev[0], s.ev[0], tolerance);
    near(v.exploitability, s.exploitability, tolerance);
    const aliases = solveWideFlop({ ...d, suitIsomorphism: true });
    near(aliases.replay().exploitability, aliases.exploitability);
  }
});
test('Schedule selection preserves narrow turns, customized, sampled and single-size solves', () => {
  const short = { ...c, iterations: 1 };
  assert.equal(solveWideFlop({ ...short, samples: 4 }).averaging, 'cubic');
  assert.equal(solveWideFlop({ ...short, prediction: 0.1 }).averaging, 'predictive');
  assert.equal(solveWideTurn({ ...short, board: '8s 6s 2s 3d' }).averaging, 'compact');
  const one = { betSizes: [[0.5], [0.5]] as [number[], number[]], raiseSizes: [], maxRaises: 0 };
  assert.equal(solveWideFlop({ ...short, ...one, turn: one, river: one }).averaging, 'accelerated');
  assert.throws(
    () => solveWideFlop({ ...c, averaging: 'packedPredictive', prediction: 0.7 }),
    /predictive/,
  );
});
