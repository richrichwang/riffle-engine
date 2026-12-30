import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardId, rankHand } from '../../shared/analyzer.js';
import { Matchups, type Hand } from './river.js';

test('Board masks reproduce the independent evaluator, stable ties and reversed hand lookup', () => {
  const boards = [
    'As 2s 3s 4s 5s',
    '8d 8c 8h 8s Qd',
    'Ah Ad Ac Kc Kh',
    'Ts 9s 8s 7s 6h',
    '9d 9c 3c 3d 5h',
    'Js Jc 9h Ts 8d',
    'Kd 9d 5c',
    'As 9s 6s',
    '2c 3h 4d 5c',
    'Jd Qh Ks Ah',
    '4d 4s 4h 2s',
    '3s 3c 2d 2c',
    '9h 9c Qd',
    '4h 4s 4c',
    '5c 4s 3s 2h Ac',
  ].map((b) => b.split(' ').map(cardId));
  let seed = 160391;
  for (let i = 0; i < 45; i++) {
    const deck = Array.from({ length: 52 }, (_, j) => j);
    for (let k = 0; k < 5; k++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = k + Math.floor((seed * (52 - k)) / 2 ** 32);
      [deck[k], deck[j]] = [deck[j], deck[k]];
    }
    boards.push(deck.slice(0, 3 + (i % 3)));
  }
  const categories = new Set<number>();
  for (const board of boards) {
    const all: Hand[] = [];
    for (let a = 0; a < 52; a++)
      if (!board.includes(a)) for (let b = 0; b < a; b++) if (!board.includes(b)) all.push([a, b]);
    const reverse: Hand[] = all
      .filter((_, i) => i % 3 === 0)
      .reverse()
      .map(([a, b]) => [b, a]);
    const table = new Matchups(board, [all, reverse]);
    const scores = all.map(([a, b]) => rankHand([...board, a, b]));
    const sorted = Array.from(scores.keys()).sort((a, b) => scores[a] - scores[b]);
    for (let i = 0; i < scores.length; i++) {
      categories.add(scores[i] >>> 20);
      assert.equal(table.strength[0][i], scores[i]);
      assert.equal(table.same[0][i], i % 3 === 0 ? reverse.length - 1 - i / 3 : -1);
      assert.equal(table.sorted[0].packed[i] >>> 12, sorted[i]);
    }
    for (let i = 0; i < reverse.length; i++) {
      const src = 3 * (reverse.length - 1 - i);
      assert.equal(table.same[1][i], src);
      assert.equal(table.strength[1][i], scores[src]);
    }
  }
  assert.equal(categories.size, 9);
});

test('Each archived setup pair alternates order and keeps both seat values and representative counts', () => {
  const records = readFileSync(new URL('setup16.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const source = records.filter((x) => !x.runtime);
  const compiled = records.filter((x) => x.runtime === 'compiled');
  const games = new Set(source.map((x) => x.name));
  assert.equal(games.size, 10);
  assert.equal(records.length, 88);
  assert.equal(source.length, 80);
  assert.equal(compiled.length, 8);
  for (const group of [
    compiled,
    ...Array.from(games, (name) => source.filter((x) => x.name === name)),
  ]) {
    assert.equal(group.length, 8);
    const baseline = source.find((x) => x.name === group[0].name);
    for (let round = 0; round < 4; round++) {
      const rows = group.filter((x) => x.round === round);
      const order = ['preview', 'prepared'];
      assert.deepEqual(
        rows.map((x) => x.variant),
        round % 2 === 0 ? order : order.reverse(),
      );
      for (const row of rows) {
        assert.ok(Number.isFinite(row.setup) && row.setup > 0);
        assert.equal(row.name, baseline.name);
        assert.equal(row.representatives, baseline.representatives);
        assert.deepEqual(row.ev, baseline.ev);
        assert.deepEqual(row.floor, baseline.floor);
      }
    }
  }
});
