import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardId } from '../../shared/analyzer.js';
import { rangeFromText, solveRiver, type RiverResult, type RiverSpot } from './river.js';
import { solveRiverWasm } from './wasm.js';
import { evaluateArena } from './arena.js';
import { solveConfig } from './headless.js';

function fixture(): RiverSpot {
  const board = '7d 2h Qd 3c 3d'.split(' ').map(cardId);
  const oop = rangeFromText('22+,AJs+,KQs:25%,8c7h', board).reverse();
  oop[1].weight = 0;
  oop[0].hand.reverse();
  return {
    board,
    pot: 100,
    stack: 300,
    ranges: [oop, rangeFromText('44+,ATs+,JTs,AJo:50%', board)],
    betSizes: [
      [0.5, 1, 2],
      [0.33, 1, 1.5],
    ],
    raiseSizes: [0.75, 1.5],
    maxRaises: 2,
    addWagers: [{ line: ['check'], total: 117 }],
  };
}
function equalPolicies(a: RiverResult, b: RiverResult) {
  assert.deepEqual(a.ev, b.ev);
  assert.deepEqual(a.floorEV, b.floorEV);
  assert.equal(a.exploitability, b.exploitability);
  assert.equal(a.iterations, b.iterations);
  assert.deepEqual(a.averageExponents, b.averageExponents);
  for (const d of a.decisions) assert.deepEqual(a.strategy(d), b.strategy(d));
}

test('Accelerated kernel preserves full-recompute probabilities across average-policy reads', () => {
  const spot = fixture();
  const averaging = 'accelerated';
  const reference = solveRiver(spot, 57, { averaging });
  assert.deepEqual(reference.averageExponents, [4, 4]);
  equalPolicies(reference, solveRiverWasm(spot, 57, { averaging }));
  // BR evaluation writes average policies into the same slots as the live strategies.
  // Reusing these slots without refreshing them would change the next traversal.
  equalPolicies(
    reference,
    solveRiverWasm(spot, 57, { averaging, checkEvery: 3, targetExploitability: 0 }),
  );
  const done = solveRiverWasm(spot, 57, { averaging, targetExploitability: 1e6, checkEvery: 4 });
  equalPolicies(done, solveRiver(spot, 4, { averaging }));
  assert.throws(() => solveRiverWasm(spot, 1, { averaging, recencyBudget: 0.01 }), /adaptive/);
});

test('A timed stop completes both seats, evaluates that policy and reports actual iterations', () => {
  const spot = fixture();
  for (const averaging of [
    'adaptive',
    'accelerated',
    'refined',
    'stable',
    'predictive',
    'tapered',
  ] as const) {
    const ticks: number[] = [];
    const s = solveRiverWasm(spot, 100, {
      averaging,
      targetExploitability: 0,
      checkEvery: 5,
      stopAfterIteration(t) {
        ticks.push(t);
        return t === 7;
      },
    });
    assert.deepEqual(ticks, [1, 2, 3, 4, 5, 6, 7]);
    equalPolicies(s, solveRiver(spot, 7, { averaging }));
    const { profiles } = evaluateArena(s, [{ name: averaging, strategy: s.strategy }]);
    assert.ok(Math.abs(profiles[0].exploitability - s.exploitability) < 1e-9);
  }
});

test('Quartic average includes the uniform start and the second regret-matched decision', () => {
  // The only OOP hand always wins. With two free choices, betting wins
  // extra chips against a first-pass uniform call/fold response.
  const board = '7d 2h Qd 3c 3d'.split(' ').map(cardId);
  const spot: RiverSpot = {
    board,
    pot: 100,
    stack: 100,
    ranges: [rangeFromText('AsAh', board), rangeFromText('Ts9s', board)],
    betSizes: [[1], []],
    raiseSizes: [],
    maxRaises: 0,
  };
  const s = solveRiverWasm(spot, 2, { averaging: 'accelerated' });
  assert.deepEqual(s.root.actions, ['check', 'bet 100']);
  const [[check, bet]] = s.strategy(s.root);
  assert.ok(Math.abs(check - 0.5 / (1 + 16)) < 1e-12);
  assert.ok(Math.abs(bet - 16.5 / (1 + 16)) < 1e-12);
});

test('Headless solve defaults to tapered and respects the adaptive recency budget', () => {
  const config: Parameters<typeof solveConfig>[0] = {
    board: '7d 2h Qd 3c 3d',
    oop: 'AA,KK,8d7h,AhTh:0.5',
    ip: 'QQ,TT,99,8d7h',
    pot: 100,
    stack: 150,
    betSizes: [[0.5, 1], [0.5]],
    raiseSizes: [1],
    maxRaises: 1,
    iterations: 40,
  };
  const current = solveConfig(config);
  assert.deepEqual(current.averageExponents, [6, 6]);
  assert.deepEqual(solveConfig({ ...config, averaging: 'predictive' }).averageExponents, [7, 7]);
  equalPolicies(current, solveConfig({ ...config, averaging: 'tapered' }));
  equalPolicies(
    solveConfig({ ...config, recencyBudget: 0.001 }),
    solveConfig({ ...config, recencyBudget: 0.001, averaging: 'adaptive' }),
  );
});
