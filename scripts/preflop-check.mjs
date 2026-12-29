// Independent card-by-card audit. Uses the TS hand evaluator on every board.
// Group private hands under suit relabeling to keep the audit inexpensive.
import { combosOf, rankHand } from '../shared/analyzer.ts';
import { preflopEquity } from '../research/solver/preflop.ts';
import assert from 'node:assert/strict';

function directEquity(a, b) {
  const first = combosOf(a)[0],
    second = combosOf(b, new Set(first));
  const groups = new Map();
  for (const hole of second) {
    const perms = (suits) =>
      !suits.length
        ? [[]]
        : suits.flatMap((s) => perms(suits.filter((x) => x !== s)).map((p) => [s, ...p]));
    const key = perms([0, 1, 2, 3])
      .map((p) => {
        const label = (cards) =>
          cards
            .map((c) => (c & ~3) + p[c & 3])
            .sort((x, y) => x - y)
            .join(',');
        return label(first) + '|' + label(hole);
      })
      .sort()[0];
    const record = groups.get(key) ?? { hole, n: 0 };
    record.n++;
    groups.set(key, record);
  }
  let score = 0;
  for (const { hole, n } of groups.values()) {
    const deck = Array.from({ length: 52 }, (_, i) => i).filter(
      (c) => !hole.includes(c) && !first.includes(c),
    );
    let points = 0,
      count = 0;
    for (let i = 4; i < 48; i++)
      for (let j = 3; j < i; j++)
        for (let k = 2; k < j; k++)
          for (let l = 1; l < k; l++)
            for (let m = 0; m < l; m++) {
              const board = [deck[i], deck[j], deck[k], deck[l], deck[m]];
              const x = rankHand([...first, ...board]),
                y = rankHand([...hole, ...board]);
              points += x > y ? 2 : x === y ? 1 : 0;
              count++;
            }
    assert.equal(count, 1712304);
    score += n * points;
  }
  const observed = preflopEquity(a, b);
  assert.equal(Math.round(observed * 2 * second.length * 1712304), score);
  console.log({ a, b, orbits: groups.size, equity: observed });
}

for (const pair of [
  ['AA', 'KK'],
  ['AKs', 'AJo'],
  ['76s', 'T9s'],
  ['ATo', 'KQo'],
])
  directEquity(...pair);
