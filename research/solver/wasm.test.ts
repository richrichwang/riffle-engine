import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardId } from '../../shared/analyzer.js';
import { rangeFromText, solveRiver, type RiverSpot, type SolveOptions } from './river.js';
import { hasRiverWasm, solveRiverWasm } from './wasm.js';

const ids = (cards: string) => cards.split(' ').map(cardId);
function fixture(
  cards = 'Ks 7h 7d 4c 2s',
  oop = 'AA:25%,AKs,88,KQs:0.7,Ts9h',
  ip = 'KK,KQ,88:40%,JTs,Ts9h',
) {
  const board = ids(cards);
  const spot: RiverSpot = {
    board,
    ranges: [rangeFromText(oop, board), rangeFromText(ip, board)],
    pot: 81,
    stack: 250,
    betSizes: [[0.25, 0.5, 1, 2], [0.67]],
    raiseSizes: [0.33, 0.75],
    maxRaises: 2,
  };
  return spot;
}

function compare(s: RiverSpot, it: number, options: SolveOptions = {}) {
  const ref = solveRiver(s, it, options);
  const run = solveRiverWasm(s, it, options);
  assert.deepEqual(run.root, ref.root);
  assert.deepEqual(run.hands, ref.hands);
  assert.deepEqual(run.ev, ref.ev);
  assert.equal(run.exploitability, ref.exploitability);
  assert.equal(run.iterations, ref.iterations);
  assert.deepEqual(run.averageExponents, ref.averageExponents);
  for (const d of run.decisions)
    assert.deepEqual(run.strategy(d), ref.strategy(ref.decisions[d.id]));
  return run;
}

test('WASM preserves the full TS solution with unequal ranges, zero weights and reversed combos', () => {
  assert.equal(hasRiverWasm(), true);
  const spot = fixture();
  spot.ranges[0].reverse();
  spot.ranges[0][0].hand.reverse();
  spot.ranges[1][1].weight = 0;
  compare(spot, 40);
  compare(spot, 80, { averaging: 'adaptive' });
});

test('WASM returns the same intermediate adaptive policy and respects stopping criteria', () => {
  const s = fixture();
  assert.equal(compare(s, 25, { targetExploitability: 1000, checkEvery: 3 }).iterations, 3);
  assert.equal(
    compare(s, 29, { averaging: 'adaptive', targetExploitability: 0, checkEvery: 4 }).iterations,
    29,
  );
  compare(s, 1, { averaging: 'adaptive' });
});

test('WASM handles a single legal action, card removal, and tied boards', () => {
  const s = fixture('Ac Kc Qc Jc Tc', 'AsAd,9d8d,7s2d', '9d8d');
  s.betSizes = [[], []];
  const result = compare(s, 6);
  assert.deepEqual(result.ev, [40.5, 40.5]);
  assert.deepEqual(result.strategy(result.root), [[1], [1], [1]]);
});

test('WASM keeps 1081-combo range order and isolates solutions between calls', () => {
  const s = fixture('Ad 9h 3s 8h 4c', 'random', 'random');
  s.betSizes = [[1], [0.5]];
  s.maxRaises = 0;
  const result = compare(s, 3, { averaging: 'adaptive' });
  const before = result.strategy(result.root);
  before[0][0] = -1;
  const second = compare(fixture(), 2);
  assert.notDeepEqual(result.ev, second.ev);
  assert.ok(result.strategy(result.root)[0][0] >= 0);
  assert.deepEqual(result.strategy(result.root).slice(1), before.slice(1));
});

test('WASM validates malformed cards and options before entering the kernel', () => {
  const s = fixture();
  assert.throws(() => solveRiverWasm(s, 0), /Iterations/);
  assert.throws(() => solveRiverWasm(s, 1, { targetExploitability: NaN }), /targetExploitability/);
  assert.throws(() => solveRiverWasm(s, 1, { checkEvery: 1.5 }), /checkEvery/);
  assert.throws(() => solveRiverWasm(s, 1, { averaging: 'missing' as 'adaptive' }), /averaging/);
  assert.throws(() => solveRiverWasm({ ...s, board: ids('Ks Ks 7d 4c 2s') }, 1), /five distinct/);
  assert.throws(
    () => solveRiverWasm(fixture('Ks 7h 7d 4c 2s', 'AsAd', 'AsKc'), 1),
    /compatible pair/,
  );
});
