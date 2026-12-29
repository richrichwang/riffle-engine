import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardId } from '../../shared/analyzer.js';
import { evaluateArena, runArena, type ArenaPolicy } from './arena.js';
import { solveRiver, type Hand } from './river.js';
import { runCompression } from './study.js';

const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-8, x + ' vs ' + y);
const combo = (s: string, weight: number) => ({ hand: s.split(' ').map(cardId) as Hand, weight });
// Only OOP can bet. Three compatible deals have weights 2, 6, 6.
// QdTd always wins, 4h3h always loses, AsAh blocks both opposing hands.
const sol = solveRiver(
  {
    board: '2c 7d 9h Js Kc'.split(' ').map(cardId),
    pot: 100,
    stack: 100,
    betSizes: [[1], []],
    raiseSizes: [],
    maxRaises: 0,
    ranges: [
      [combo('Qd Td', 2), combo('4h 3h', 2), combo('As Ah', 1), combo('5s 4s', 0)],
      [combo('As 4h', 1), combo('Ah Ad', 3)],
    ],
  },
  50,
);
const policy = (name: string, bet: number[], call: number[]): ArenaPolicy => ({
  name,
  strategy(d) {
    return sol.hands[d.player].map((_, i) => {
      if (d.actions.length === 1) return [1];
      const probability = (d.player === 0 ? bet : call)[i] ?? 0;
      return [1 - probability, probability];
    });
  },
});
const jam = policy('Jam and call', [1, 1], [1, 1]);
const passive = policy('Check and fold', [0, 0], [0, 0]);
const mixed = policy('Mixed', [0.75, 0.25], [0.25, 0.75]);

test('paired EV respects asymmetric ranges, card removal and the information available to a best response', () => {
  const { matrix, profiles, hands, deals } = evaluateArena(sol, [jam, passive, mixed]);
  assert.equal(deals, 3);
  assert.deepEqual(hands, [2, 2]);
  near(matrix[0][0].ev[0], (8 * 200 - 6 * 100) / 14);
  near(matrix[0][1].ev[0], 100);
  near(matrix[0][1].ev[1], 600 / 14);
  near(matrix[0][1].edge, 300 / 14);
  near(matrix[2][2].ev[0], 1100 / 14);
  // IP with As4h must fold, but AhAd does best calling against
  // both hands together. It cannot fold selectively to the nuts.
  near(profiles[0].floorEV[0], (2 * 100 + 6 * 200 - 6 * 100) / 14);
  // OOP exploits automatic calls by checking all bluffs.
  near(profiles[0].floorEV[1], 100 - (8 * 200) / 14);
  near(profiles[1].floorEV[0], 800 / 14);
  near(profiles[1].floorEV[1], 0);
  for (const [i, row] of matrix.entries())
    for (const [j, entry] of row.entries()) {
      near(entry.edge, -matrix[j][i].edge);
      near(entry.ev[0] + matrix[j][i].ev[1], 100);
    }
});

test('a single strategy is snapshotted once per node and invalid policies fail', () => {
  let calls = 0;
  const arena = evaluateArena(sol, [
    {
      name: 'Baseline',
      strategy(d) {
        calls++;
        return sol.strategy(d);
      },
    },
  ]);
  assert.equal(calls, sol.decisions.length);
  near(arena.profiles[0].exploitability, sol.exploitability);
  near(arena.profiles[0].selfEV[0], sol.ev[0]);
  assert.throws(() => evaluateArena(sol, []), /at least one/);
  assert.throws(() => evaluateArena(sol, [jam, jam]), /distinct/);
  for (const row of [[1], [-1, 2], [0.5, 0.4], [NaN, 0], Array(2)]) {
    assert.throws(
      () => evaluateArena(sol, [{ name: 'Broken', strategy: () => sol.hands[0].map(() => row) }]),
      /probabilities/,
    );
  }
  assert.throws(
    () => evaluateArena(sol, [{ name: 'Missing', strategy: () => [] }]),
    /probabilities/,
  );
});

test('both exported plans reproduce compression certificates across all sizes and raises', () => {
  const c = JSON.parse(readFileSync(new URL('arena-example.json', import.meta.url), 'utf8'));
  const { matrix, profiles, deals, exploitability } = runArena(c);
  assert.equal(deals, 5926);
  near(profiles[0].exploitability, exploitability);
  for (const seat of [0, 1] as const) {
    const compressed = runCompression({ ...c, seat });
    for (const [i, plan] of [compressed, compressed.protectedPlan].entries()) {
      assert.equal(profiles[i + 1].groups?.[seat], plan.ruleCount);
      near(matrix[i + 1][0].ev[seat], plan.ev);
      near(profiles[i + 1].floorEV[seat], plan.floorEV);
    }
    near(profiles[0].floorEV[seat], compressed.originalFloorEV);
  }
  assert.ok(profiles[1].exploitability > 20);
  assert.ok(profiles[2].exploitability < 0.3);
});

test('split-pot showdown with no possible bets gives a zero edge and zero exploitability', () => {
  const r = runArena({
    board: 'As Ks Qs Js Ts',
    pot: 45,
    stack: 50,
    betSizes: [[], []],
    raiseSizes: [],
    maxRaises: 0,
    oop: 'KdKh,7s2c:50%',
    ip: 'QhTd',
    iterations: 5,
  });
  for (const p of r.profiles) {
    near(p.exploitability, 0);
    near(p.floorEV[0], 22.5);
  }
  for (const row of r.matrix) for (const match of row) near(match.edge, 0);
});
