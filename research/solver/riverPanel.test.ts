import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { cardId } from '../../shared/analyzer.js';
import {
  boardCategory,
  boardsInText,
  canonicalBoard,
  generatePanel,
  panelSpot,
  validatePanel,
} from './riverPanel.js';

const cards = (text: string) => text.split(' ').map(cardId);
test('board categories are exclusive and assigned in the stated order', () => {
  assert.equal(boardCategory(cards('Ks 7h 7d 4c 2s')), 'paired');
  // Paired wins over flush and straight texture.
  assert.equal(boardCategory(cards('9h 9d 8h 7h 6h')), 'paired');
  assert.equal(boardCategory(cards('Ah Jh 8d 4s 2h')), 'flush');
  // Flush wins over connected.
  assert.equal(boardCategory(cards('9h 8h 7h 2c Kd')), 'flush');
  assert.equal(boardCategory(cards('Qc Js Td 6h 3c')), 'connected');
  // The ace plays low: A, 3 and 4 fit inside A to 5.
  assert.equal(boardCategory(cards('Ac 3s 4d 9h Ks')), 'connected');
  // No pair, no three of a suit, no three ranks inside any five-rank window.
  assert.equal(boardCategory(cards('Ac Ks 9d 8h 3s')), 'other');
  assert.equal(boardCategory(cards('Kc Qs 8d 7h 2s')), 'other');
});

test('suit relabeling and card order do not change the canonical board', () => {
  const a = canonicalBoard(cards('Ks 7h 7d 4c 2s'));
  assert.equal(a, canonicalBoard(cards('2h 4s 7c 7d Kh')));
  assert.equal(a, canonicalBoard(cards('Kd 7s 7c 4h 2d')));
  assert.notEqual(a, canonicalBoard(cards('Ks 7h 7d 4c 2h')));
  assert.deepEqual(boardsInText('x "Ks 7h 7d 4c 2s" y Ks7h7d4c2s ["Ks","7h","7d","4c","2s"] AsKd, flop Ks 7h 7d'), [
    cards('Ks 7h 7d 4c 2s'),
    cards('Ks 7h 7d 4c 2s'),
    cards('Ks 7h 7d 4c 2s'),
  ]);
  // Mixed separators are read permissively: over-exclusion is harmless here.
  assert.equal(boardsInText('AsKd Ks 7h 7d').length, 1);
});

test('the generator is deterministic, balanced and honors exclusions', () => {
  const a = generatePanel('t', 99, 8),
    b = generatePanel('t', 99, 8);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.notEqual(JSON.stringify(a), JSON.stringify(generatePanel('t', 100, 8)));
  const report = validatePanel(a, 8);
  assert.ok(report.ok, report.problems.join('; '));
  assert.deepEqual(report.tally.category, { paired: 8, flush: 8, connected: 8, other: 8 });
  assert.deepEqual(report.tally.menu, { small: 8, standard: 8, wide: 8, reraise: 8 });
  assert.deepEqual(report.tally.width, { narrow: 32, wide: 32 });
  assert.ok(Object.values(report.tally.depth).every((n) => n === 10 || n === 11));
  assert.equal(report.unequalWeightsBothSeats, 32);
  assert.equal(report.suitSpecificEntriesBothSeats, 32);
  assert.ok(report.multipleRaises > 0);
  // Excluding every board of the first panel yields a disjoint second panel.
  const keys = a.games.map((g) => canonicalBoard(panelSpot(g).board));
  assert.equal(new Set(keys).size, keys.length);
  const c = generatePanel('t', 99, 8, keys);
  assert.ok(validatePanel(c, 8, keys).ok);
  assert.ok(!validatePanel(a, 8, keys).ok);
  // A mislabeled category is reported.
  const wrong = structuredClone(a);
  wrong.games[0].category = 'other';
  assert.ok(!validatePanel(wrong, 8).ok);
});

test('the recorded exclusion list covers the earlier playbook study', () => {
  const old = new Set(
    JSON.parse(readFileSync(new URL('./riverPanel-old.json', import.meta.url), 'utf8')).boards,
  );
  const study = readFileSync(new URL('./playbook-study.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).board as string);
  assert.equal(study.length, 12);
  for (const board of study) assert.ok(old.has(canonicalBoard(cards(board))));
  assert.ok(old.has(canonicalBoard(cards('Ks 7h 7d 4c 2s'))));
});
