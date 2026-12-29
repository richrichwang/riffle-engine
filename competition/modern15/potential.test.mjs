import assert from 'node:assert/strict';
import test from 'node:test';
import { cardId, rankHand } from '../../shared/analyzer.ts';
import { features, medoids } from './potential.mjs';

const cards = (text) => text.split(' ').map(cardId);
const item = (text, weight) => ({ hand: cards(text), weight });

test('potential matches direct enumeration including blockers, weights and ties', () => {
  const board = cards('4h 2d Ad 3c');
  const oop = [item('7s Ks', 0.5), item('6d 7d', 1), item('5c 5s', 0.25)];
  const ip = [item('7s Ks', 1), item('5c 5d', 0.25), item('As 7d', 0.5), item('Th 9d', 1)];
  const points = features(board, oop, ip);
  for (const [i, hero] of oop.entries()) {
    let total = 0;
    let share = 0;
    const bins = new Float64Array(64);
    for (let c = 0; c < 52; c++) {
      const deal = [...board, ...hero.hand, c];
      if (new Set(deal).size < 7) continue;
      const ours = rankHand(deal);
      let mass = 0;
      let wins = 0;
      for (const { hand, weight } of ip) {
        if (hand.some((d) => deal.includes(d))) continue;
        const theirs = rankHand([...board, ...hand, c]);
        wins += weight * (ours > theirs ? 1 : ours === theirs ? 0.5 : 0);
        mass += weight;
      }
      if (!mass) continue;
      total += mass;
      share += wins;
      bins[Math.min(63, Math.floor((64 * wins) / mass))] += mass;
    }
    assert.equal(points[i].weight, (hero.weight * total) / 44);
    assert.ok(Math.abs(points[i].mean[0] - share / total) < 1e-12);
    let prefix = 0;
    for (let j = 0; j < 64; j++) {
      prefix += bins[j];
      assert.ok(Math.abs(points[i].potential[j] - prefix / total) < 1e-12);
    }
  }
});

test('identical points share a medoid and never produce empty groups', () => {
  const vectors = [[0, 1], [1, 0], [0, 1], [0.1, 0.9]];
  const weights = [1, 1, 2, 1];
  assert.deepEqual(medoids(vectors, weights, 2), [[0, 2, 3], [1]]);
  assert.deepEqual(medoids(vectors, weights, 16), [[0, 2], [1], [3]]);
});
