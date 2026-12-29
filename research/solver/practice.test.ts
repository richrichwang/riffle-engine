import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDrill } from './practice.js';

const cases = Array.from({ length: 9 }, (_, card) => ({
  card,
  probability: 1 / 9,
  ev: [card * 10, 0.005],
  mix: [1, 0],
}));
test('expensive mistakes get another attempt and correct answers retire them', () => {
  const d = createDrill(cases, () => 0);
  assert.deepEqual(d.next(), { card: 0, review: false });
  assert.equal(d.grade(0).accepted, true);
  for (const card of [1, 2, 3]) {
    assert.equal(d.next().card, card);
    assert.equal(d.grade(1).pending, card);
  }
  assert.deepEqual(d.next(), { card: 1, review: true });
  assert.equal(d.grade(0).pending, 2);
  assert.deepEqual(d.next(), { card: 4, review: false });
  d.grade(0);
  assert.deepEqual(d.next(), { card: 3, review: true });
  const result = d.grade(0);
  assert.equal(result.pending, 1);
  assert.equal(result.total, 7);
  assert.equal(result.correct, 4);
});
test('a prompt is scored once and invalid input never advances the drill', () => {
  assert.throws(() => createDrill([]));
  assert.throws(() => createDrill([cases[0], cases[0]]));
  const d = createDrill([cases[1]]);
  assert.throws(() => d.grade(0));
  d.next();
  assert.throws(() => d.next());
  assert.throws(() => d.grade(2));
  assert.equal(d.grade(1).loss, 9.995);
  assert.throws(() => d.grade(1));
  d.next();
  assert.equal(d.grade(0).pending, 0);
});
