import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardId } from '../../shared/analyzer.js';
import {
  rangeFromText,
  solveRiver,
  riverSchedule,
  guardIteration,
  type RiverSpot,
  type RiverResult,
} from './river.js';
import { solveRiverWasm, runRiverSchedule } from './wasm.js';
import { evaluateArena } from './arena.js';

function game(): RiverSpot {
  const board = 'Ac 7h 8c 6c 4h'.split(' ').map(cardId);
  const bets = [0.25, 0.75, 1.25];
  return {
    board,
    pot: 100,
    stack: 125,
    ranges: [
      rangeFromText('77+,AQs:0.3,KQs,QJs,JTs:0.2', board),
      rangeFromText('44+,AKo,T9s,KTs:0.7', board),
    ],
    betSizes: [bets, bets],
    maxRaises: 1,
    raiseSizes: [1],
  };
}
const options = { averaging: 'stable' } as const;
function compare(a: RiverResult, b: RiverResult) {
  assert.deepEqual(a.ev, b.ev);
  assert.deepEqual(a.floorEV, b.floorEV);
  assert.equal(a.exploitability, b.exploitability);
  assert.equal(a.policyIteration, b.policyIteration);
  for (const node of a.decisions) assert.deepEqual(a.strategy(node), b.strategy(node));
}
test('Stable policy survives an early spike, intervening reads, and a clock stop in either backend', () => {
  const g = game();
  const schedule = riverSchedule(options);
  assert.deepEqual(
    Array.from({ length: 513 }, (_, i) => i).filter((t) => guardIteration(t, true)),
    [64, 96, 128, 192, 256, 384, 512],
  );
  const candidate = runRiverSchedule(g, 117, options, { ...schedule, safeguard: false });
  const safe = solveRiverWasm(g, 117, options);
  assert.equal(safe.policyIteration, 96);
  assert.equal(safe.iterations, 117);
  assert.ok(safe.exploitability < candidate.exploitability);
  compare(safe, solveRiver(g, 96, options));
  compare(safe, solveRiver(g, 117, { ...options, targetExploitability: 0, checkEvery: 7 }));
  compare(safe, solveRiverWasm(g, 300, { ...options, stopAfterIteration: (t) => t === 117 }));
  const replay = evaluateArena(safe, [{ name: 'guard', strategy: safe.strategy }]).profiles[0];
  for (const p of [0, 1]) assert.ok(Math.abs(replay.floorEV[p] - safe.floorEV[p]) < 1e-10);
});
test('Equity uses legal hands, ties, weights and a fixed total bet mass across menu sizes', () => {
  const g = game();
  const rows = (s: RiverSpot) => {
    const sol = solveRiverWasm(s, 1, options);
    compare(sol, solveRiver(s, 1, options));
    for (const d of sol.decisions)
      for (const row of sol.strategy(d)) {
        assert.ok(row.every((p) => Number.isFinite(p) && p >= 0 && p <= 1));
        assert.ok(Math.abs(row.reduce((s, p) => s + p, 0) - 1) < 1e-12);
      }
    return sol.strategy(sol.root);
  };
  const large = rows(g),
    small = rows({ ...g, betSizes: [[0.75], [0.75]] });
  assert.ok(Math.max(...large.map((r) => r[0])) - Math.min(...large.map((r) => r[0])) > 0.25);
  large.forEach(([check, ...bets], i) => {
    assert.ok(Math.abs(check - small[i][0]) < 1e-12);
    assert.ok(bets.every((b) => b === bets[0]));
  });
  const tied = 'As Ks Qs Js Ts'.split(' ').map(cardId);
  const tie = rows({
    ...g,
    board: tied,
    ranges: [rangeFromText('2h3d,6h7d', tied), rangeFromText('2h3d', tied)],
  });
  assert.ok(Math.abs(tie[1][0] - (1 - 0.45 * (0.25 + 1.5 * 0.12 * 1.8))) < 1e-12);
  assert.ok(rows({ ...g, betSizes: [[], []] }).every((r) => r[0] === 1));
  g.ranges[1].reverse();
  g.ranges[0][0].weight = 0;
  compare(solveRiver(g, 16, options), solveRiverWasm(g, 16, options));
});
