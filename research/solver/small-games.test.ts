import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regretMatching } from './regret.js';
import { RPS, nashConv, trainMatrixGame } from './rps.js';
import { averageStrategy, exploitability, gameValue, train } from './kuhn.js';

const near = (actual: number, expected: number, tolerance: number) =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} is not within ${tolerance} of ${expected}`,
  );

test('regret matching: proportional to positive regret, uniform when none is positive', () => {
  assert.deepEqual(regretMatching([3, -1, 1]), [0.75, 0, 0.25]);
  assert.deepEqual(regretMatching([-2, -0.5]), [0.5, 0.5]);
  assert.deepEqual(regretMatching([0, 0, 0]), [1 / 3, 1 / 3, 1 / 3]);
});

test('rock-paper-scissors: hand-worked first three iterations', () => {
  const r = trainMatrixGame(RPS, 3, [1, 0, 0], [0, 0, 0]);
  near(r.average1[0], 0.75, 1e-12);
  near(r.average2[1], 7 / 9, 1e-12);
});

test('rock-paper-scissors: average strategies converge to one third each', () => {
  const r = trainMatrixGame(RPS, 10000, [1, 0, 0], [0, 0, 0]);
  for (const x of [...r.average1, ...r.average2]) near(x, 1 / 3, 0.02);
  assert.ok(r.exploitability < 0.02);
  near(nashConv(RPS, [1 / 3, 1 / 3, 1 / 3], [1 / 3, 1 / 3, 1 / 3]), 0, 1e-12);
});

test('a 2x2 game with a known mixed equilibrium', () => {
  const r = trainMatrixGame(
    [
      [3, -1],
      [-2, 1],
    ],
    20000,
    [1, 0],
    [0, 0],
  );
  near(r.average1[0], 3 / 7, 0.02);
  near(r.average2[0], 2 / 7, 0.02);
});

test('Kuhn poker: uniform play is worth +1/8 to player 1', () => {
  const uniform = Object.fromEntries(
    ['J', 'Q', 'K', 'Jpb', 'Qpb', 'Kpb', 'Jp', 'Qp', 'Kp', 'Jb', 'Qb', 'Kb'].map((k) => [
      k,
      [0.5, 0.5],
    ]),
  );
  near(gameValue(uniform), 1 / 8, 1e-12);
});

test('Kuhn poker: CFR reaches the published solution', () => {
  const s = averageStrategy(train(10000));
  assert.equal(Object.keys(s).length, 12);
  near(gameValue(s), -1 / 18, 0.002);
  const alpha = s.J[1];
  assert.ok(alpha >= 0 && alpha <= 1 / 3 + 0.02);
  near(s.K[1], 3 * alpha, 0.06); // value bets are three times the bluffs
  near(s.Qpb[1], alpha + 1 / 3, 0.04);
  near(s.Jp[1], 1 / 3, 0.03);
  near(s.Qb[1], 1 / 3, 0.03);
  assert.ok(s.Jb[1] < 0.02 && s.Kb[1] > 0.98);
});

test('Kuhn poker: exploitability falls toward zero', () => {
  const at = (n: number) => exploitability(averageStrategy(train(n))).exploitability;
  const e100 = at(100);
  const e10000 = at(10000);
  assert.ok(e10000 < e100 / 3, `${e100} -> ${e10000}`);
  assert.ok(e10000 < 0.01);
});
