import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardId, cardName } from '../../shared/analyzer.js';
import { rangeFromText } from './ranges.js';

test('exact combos override class spans and board cards take precedence', () => {
  const r = rangeFromText('A5s-A2s:25%,Ah2h:0,Ac4c:0.9,3sAs:0.2,Ad2d:1', [cardId('Ad')]);
  assert.equal(r.length, 11);
  const weight = (a: string, b: string) =>
    r.find((x) => [a, b].every((c) => x.hand.map(cardName).includes(c)))?.weight;
  assert.equal(weight('As', '3s'), 0.2);
  assert.equal(weight('Ac', '4c'), 0.9);
  assert.equal(weight('Ah', '2h'), undefined);
  assert.equal(weight('Ac', '5c'), 0.25);
  assert.equal(weight('Ad', '2d'), undefined);
});

test('range spans, all hands, exclusions and replacement weights', () => {
  assert.equal(rangeFromText('random', [0, 1, 2, 3, 4]).length, 1081);
  assert.equal(rangeFromText('QQ-99', []).length, 24);
  assert.equal(rangeFromText('AQ-AT', []).length, 48);
  assert.equal(rangeFromText('AQo+:50%,AKo:0', []).length, 12);
  assert.ok(rangeFromText('KK:0, KK:0.4', []).every((h) => h.weight === 0.4));
  assert.deepEqual(rangeFromText('AsKd', []), rangeFromText('KdAs', []));
  for (const invalid of [
    'AsAs',
    'A3-K5',
    'KQs-KJo',
    '99-KQ',
    'AKs:102%',
    'QQ:-1',
    'AA:',
    'AsKh:1:2',
    'JQo',
    'TT++',
  ])
    assert.throws(() => rangeFromText(invalid, []), /Invalid range/);
});
