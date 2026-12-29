import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardId, cardName } from '../../shared/analyzer.js';
import { simplifyRivers, type RiverCase } from './shortcuts.js';
import { runTurnLab, solveTurnConfig, turnReport, type TurnConfig } from './turnLab.js';
import type { Hand } from './river.js';

const board = 'Jh 8h 5s 2c'.split(' ').map(cardId);
const hand: Hand = [cardId('Th'), cardId('9h')];
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-8, x + ' vs ' + y);
function row(card: string, ev: number[], probability = 1): RiverCase {
  return { card: cardId(card), ev, probability, mix: ev.map((_, i) => Number(i === 1)) };
}

test('one split optimizes weighted chips and orders exceptions by expected cost', () => {
  // Each card wants a different play, so at least two of the four plays must be omitted.
  const cases = [
    row('Ad', [100, 0, 0, 0]),
    row('Ks', [0, 80, 0, 0]),
    row('Qc', [0, 0, 5, 0], 5),
    row('7d', [0, 0, 0, 20]),
  ];
  const result = simplifyRivers(board, hand, cases);
  assert.equal(result.fixed.yes, 0);
  near(result.perfectEV, 225 / 8);
  near(result.solverEV, 80 / 8);
  near(result.fixed.loss, 125 / 8);
  near(result.rule.loss, 45 / 8);
  const errors = result.exceptions.filter((e) => e.loss > 0);
  assert.deepEqual(
    errors.map((e) => [e.name, e.best, e.loss, e.cost]),
    [
      ['Qc', 2, 5, 25 / 8],
      ['7d', 3, 20, 20 / 8],
    ],
  );
  near(
    errors.reduce((s, e) => s + e.cost, 0),
    result.rule.loss,
  );
  const normalized = cases.map((c) => ({ ...c, probability: c.probability / 8 }));
  assert.deepEqual(simplifyRivers(board, hand, normalized), result);
});

test('a single public card condition distinguishes each exact test policy', () => {
  const cards = 'Ad 2h 7s 7d Qc Qd Ah 5c 4d 4h Js Td 8c 9s'.split(' ');
  const policies: ((c: string) => boolean)[] = [
    (c) => 'J852'.includes(c[0]), // board pairing
    (c) => 'T9'.includes(c[0]), // hole card pairing
    (c) => 'Q7'.includes(c[0]) || c[1] === 'h', // straight or flush
    (c) => c[1] === 'd',
    (c) => c[0] === '7',
    (c) => 'TJQKA'.includes(c[0]),
  ];
  for (const test of policies) {
    const cases = cards.map((c) => row(c, test(c) ? [0, 10] : [10, 0]));
    const { rule, fixed } = simplifyRivers(board, hand, cases);
    assert.ok(fixed.loss > 0);
    near(rule.loss, 0);
    for (const c of cards)
      assert.equal(
        rule.matches.includes(cardId(c)) ? rule.yes : rule.no,
        Number(test(c)),
        rule.condition + ' on ' + c,
      );
  }
  // No extra condition is useful when the best constant also wins on every card.
  const stable = simplifyRivers(board, hand, [row('Ad', [8, 8]), row('4s', [4, 3])]);
  assert.deepEqual(stable.rule, stable.fixed);
  near(stable.rule.loss, 0);
});

test('reject blocked cards, empty samples, malformed probabilities and action vectors', () => {
  const valid = row('Ad', [2, 3]);
  const bad: RiverCase[][] = [
    [],
    [valid, valid],
    [row('Jh', [1, 2])],
    [row('9h', [2, 3])],
    [{ ...valid, card: 52 }],
    [row('2s', [])],
    [row('2s', [NaN, 1])],
    [valid, row('2s', [1, 2, 3])],
    [{ ...valid, mix: [1] }],
    [{ ...valid, mix: [0.6, 0.5] }],
    [{ ...valid, mix: [-1, 2] }],
    [{ ...valid, probability: 0 }],
    [{ ...valid, probability: Infinity }],
  ];
  for (const samples of bad) assert.throws(() => simplifyRivers(board, hand, samples));
  assert.throws(() => simplifyRivers(board.slice(1), hand, [valid]));
  assert.throws(() => simplifyRivers(board, [board[0], hand[0]], [valid]));
});

const cfg: TurnConfig = {
  board: '2c 7d 9h Js',
  oop: 'AsAh:25%,KsKh:75%',
  ip: 'QcQd',
  pot: 100,
  stack: 100,
  betSizes: [[], []],
  raiseSizes: [],
  maxRaises: 0,
  river: { betSizes: [[1], []], raiseSizes: [], maxRaises: 0 },
  iterations: 12,
  line: ['check', 'check'],
  riverLine: ['bet 100'],
  hero: 'Qd Qc',
};

test('turn report conditions each river probability on blockers and the observed river bet', () => {
  const sol = solveTurnConfig(cfg);
  const report = turnReport(cfg, sol);
  assert.equal(report.player, 1);
  assert.deepEqual(report.actions, ['fold', 'call']);
  assert.equal(report.hands.length, 1);
  const focus = report.hands[report.initial];
  assert.equal(focus.cases.length, 46);
  // With only one IP hand and a checked turn, each compatible OOP combo
  // reaches a given river with probability equal to its weight divided by 44.
  const expected = focus.cases.map((c) => {
    const { rows } = sol.inspect([...cfg.line, cardName(c.card)]);
    return rows.reduce(
      (sum, r) => sum + ((r.hand.includes(cardId('As')) ? 0.25 : 0.75) * r.mix[1]) / 44,
      0,
    );
  });
  const mass = expected.reduce((a, b) => a + b, 0);
  near(focus.mass, mass);
  near(
    focus.cases.reduce((sum, c) => sum + c.probability, 0),
    1,
  );
  const prior = sol.runouts(cfg.line);
  assert.ok(focus.cases.some((c, i) => Math.abs(c.probability - prior[i].probability) > 0.001));
  focus.cases.forEach((c, i) => near(c.probability, expected[i] / mass));
  assert.deepEqual(report.shortcut, simplifyRivers(report.board, focus.hand, focus.cases));
  const first = turnReport({ ...cfg, riverLine: [], hero: 'Kh Ks' }, sol);
  assert.equal(first.player, 0);
  assert.equal(first.initial, 1);
  assert.equal(first.hands[first.initial].cases.length, 44);
});

test('reject incomplete, terminal and all-in lines and impossible hero cards', () => {
  const sol = solveTurnConfig(cfg);
  for (const patch of [
    { line: ['check'] },
    { riverLine: ['call'] },
    { riverLine: ['bet 100', 'fold'] },
    { hero: 'Qc Ks' },
  ])
    assert.throws(() => turnReport({ ...cfg, ...patch }, sol));
  assert.throws(
    () => runTurnLab({ ...cfg, betSizes: [[1], []], line: ['bet 100', 'call'] }),
    /All in/,
  );
});
