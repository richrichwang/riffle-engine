import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardId } from '../../shared/analyzer.js';
import { Matchups, rangeFromText, solveRiver } from './river.js';
import type { RiverSpot, WeightedHand } from './river.js';

const board = 'Ks 7h 7d 4c 2s'.split(' ').map(cardId);
const combo = (a: string, b: string, weight = 1): WeightedHand => ({
  hand: [cardId(a), cardId(b)],
  weight,
});

function spot(): RiverSpot {
  return {
    board: [...board],
    ranges: [rangeFromText('A7s, QQ, 87s, JTs', board), rangeFromText('KK, AK, 65s, QJs', board)],
    pot: 100,
    stack: 900,
    betSizes: [[0.5, 1], [0.75]],
    raiseSizes: [0.5, 1],
    maxRaises: 2,
  };
}

test('unequal ranges, zero weights and two raises agree with the original DCFR implementation', () => {
  const input = spot();
  for (const range of input.ranges) range.forEach((row, k) => (row.weight = (k % 5) / 4));
  const original = structuredClone(input);
  const sol = solveRiver(input, 73);
  assert.deepEqual(input, original);
  // Recorded before buffer reuse. Unequal ranges exercise the live prefix of each scratch vector.
  assert.ok(Math.abs(sol.ev[0] - 40.02127935599188) < 1e-8);
  assert.ok(Math.abs(sol.exploitability - 0.4560939156091237) < 1e-8);
  assert.ok(Math.abs(sol.strategy(sol.root)[1][0] - 0.866861583362539) < 1e-8);
  for (const node of sol.decisions) {
    const rows = sol.strategy(node);
    assert.equal(rows.length, input.ranges[node.player].length);
    assert.ok(rows[0].every((p) => p === 1 / node.actions.length));
    for (const row of rows) {
      assert.ok(row.every((p) => p >= 0 && p <= 1));
      assert.ok(Math.abs(row.reduce((a, b) => a + b, 0) - 1) < 1e-12);
    }
  }
});

test('blocked mass is independent of hole card order and previous scratch contents', () => {
  const match = new Matchups(board, [
    [combo('As', 'Ad').hand],
    [combo('Ad', 'As').hand, combo('Ad', 'Td').hand, combo('Qs', 'Qd').hand],
  ]);
  const output = Float64Array.of(NaN);
  const reach = Float64Array.of(1, 0.5, 0.25);
  assert.equal(match.compatible(0, reach, output)[0], 0.25);
  assert.equal(match.showdown(0, reach, output)[0], 0.25);
  assert.equal(match.showdown(0, reach.fill(0), output)[0], 0);
});

test('reject malformed boards, blocked hands and zero-probability deals', () => {
  const other = spot().ranges[1];
  for (const bad of [board.slice(1), [1, 2, 3, 4, 4], [1, 2, 3, 4, 52], [1, 2, 3, 4, 0.5]]) {
    assert.throws(() => solveRiver({ ...spot(), board: bad }, 1), /board/);
  }
  for (const bad of [
    [],
    [combo('As', 'As')],
    [combo('Ks', 'Ad')],
    [combo('Ac', 'Ah'), combo('Ah', 'Ac')],
    [combo('As', 'Ad', 0)],
    [combo('As', 'Ad', -1)],
    [combo('As', 'Ad', NaN)],
    [combo('As', 'Ad', Infinity)],
  ]) {
    assert.throws(() => solveRiver({ ...spot(), ranges: [bad, other] }, 1), RangeError);
  }
  const impossible = spot();
  impossible.ranges = [
    [combo('As', 'Ad'), combo('Qs', 'Qd', 0)],
    [combo('As', 'Ah', 0.1), combo('Ad', 'Ac', 0.2)],
  ];
  assert.throws(() => solveRiver(impossible, 1), /compatible/);
});

test('reject invalid iteration counts, chips and action menus', () => {
  for (const count of [0, -1, 1.5, NaN, Infinity]) {
    assert.throws(() => solveRiver(spot(), count), /Iterations/);
  }
  const bad: Partial<RiverSpot>[] = [
    { pot: 0 },
    { pot: NaN },
    { stack: -1 },
    { stack: Infinity },
    { maxRaises: -1 },
    { maxRaises: 1.3 },
    { raiseSizes: [0] },
    { betSizes: [[], [Infinity]] },
  ];
  for (const update of bad)
    assert.throws(() => solveRiver({ ...spot(), ...update }, 1), RangeError);
});

test('exploitability checkpoints stop on the first qualifying average policy', () => {
  const input = spot();
  const automatic = solveRiver(input, 500, { targetExploitability: 1, checkEvery: 10 });
  const fixed = solveRiver(input, 40);
  assert.ok(solveRiver(input, 30).exploitability > 1);
  assert.equal(automatic.iterations, 40);
  assert.ok(automatic.exploitability <= 1);
  assert.equal(automatic.exploitability, fixed.exploitability);
  assert.deepEqual(automatic.ev, fixed.ev);
  for (const node of fixed.decisions) {
    assert.deepEqual(automatic.strategy(node), fixed.strategy(node));
  }
  assert.equal(solveRiver(input, 500, { targetExploitability: 1 }).iterations, 50);
});

test('an unmet target returns exactly the fixed-budget policy, even between checkpoints', () => {
  const input = spot();
  const fixed = solveRiver(input, 29);
  for (const checkEvery of [1, 7, 100]) {
    const automatic = solveRiver(input, 29, { targetExploitability: 0, checkEvery });
    assert.equal(automatic.iterations, 29);
    assert.equal(automatic.exploitability, fixed.exploitability);
    assert.ok(automatic.exploitability > 0);
    assert.deepEqual(automatic.ev, fixed.ev);
    for (const node of fixed.decisions) {
      assert.deepEqual(automatic.strategy(node), fixed.strategy(node));
    }
  }
});

test('reject invalid stopping criteria', () => {
  for (const targetExploitability of [-1, NaN, Infinity])
    assert.throws(() => solveRiver(spot(), 1, { targetExploitability }), /targetExploitability/);
  for (const checkEvery of [0, -1, NaN, Infinity, 1.5])
    assert.throws(
      () => solveRiver(spot(), 1, { targetExploitability: 0, checkEvery }),
      /checkEvery/,
    );
});

test('adaptive averages never worsen the gap at the same fixed iteration budget', () => {
  const input = spot();
  for (const iterations of [1, 3, 10, 25, 30, 100]) {
    const baseline = solveRiver(input, iterations);
    const adaptive = solveRiver(input, iterations, { averaging: 'adaptive' });
    assert.deepEqual(baseline.averageExponents, [2, 2]);
    assert.equal(adaptive.iterations, iterations);
    assert.ok(adaptive.exploitability <= baseline.exploitability);
    for (const node of adaptive.decisions) {
      if (adaptive.averageExponents[node.player] === 2)
        assert.deepEqual(adaptive.strategy(node), baseline.strategy(node));
    }
  }
});

test('adaptive stopping uses the selected pair of policies without disturbing the regret path', () => {
  const input = spot();
  const automatic = solveRiver(input, 100, {
    averaging: 'adaptive',
    targetExploitability: 1,
    checkEvery: 10,
  });
  const fixed = solveRiver(input, 30, { averaging: 'adaptive' });
  assert.equal(automatic.iterations, 30);
  assert.ok(automatic.exploitability <= 1);
  assert.ok(solveRiver(input, 30).exploitability > 1);
  assert.deepEqual(automatic.averageExponents, [5, 2]);
  assert.deepEqual(automatic.ev, fixed.ev);
  assert.equal(automatic.exploitability, fixed.exploitability);
  for (const node of fixed.decisions)
    assert.deepEqual(automatic.strategy(node), fixed.strategy(node));
});
