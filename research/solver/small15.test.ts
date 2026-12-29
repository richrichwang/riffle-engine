import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardId } from '../../shared/analyzer.js';
import { solveConfig } from './headless.js';
import { evaluateArena } from './arena.js';
import { solveRiver, riverSchedule, type RiverResult } from './river.js';
import { solveRiverWasm, runRiverSchedule } from './wasm.js';

const taper = { averaging: 'tapered' } as const;
const old = { averaging: 'predictive' } as const;
const config = {
  board: 'Ks 7h 7d 4c 2s',
  oop: 'AA,QQ,AKs,87s,T9s,76s',
  ip: 'KK,QQ,JJ,KJs,98s,A7s',
  pot: 100,
  stack: 200,
  betSizes: [
    [0.5, 1],
    [0.5, 1],
  ] as [number[], number[]],
  raiseSizes: [1],
  maxRaises: 1,
  iterations: 500,
};
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-9);
function compare(a: RiverResult, b: RiverResult) {
  assert.deepEqual(a.ev, b.ev);
  assert.deepEqual(a.floorEV, b.floorEV);
  assert.equal(a.policyIteration, b.policyIteration);
  assert.deepEqual(a.averageExponents, b.averageExponents);
  for (const d of a.decisions) assert.deepEqual(a.strategy(d), b.strategy(d));
}

test('The streaming taper matches explicit horizon weights and selects entire seat policies', () => {
  const s = solveConfig(config);
  assert.deepEqual(s.averageExponents, [7, 6]);
  assert.equal(s.policyIteration, 500);
  const { spot, iterations: t } = s;
  compare(s, solveRiver(spot, t, taper));
  const fixed = { ...riverSchedule(old), safeguard: false };
  const direct = runRiverSchedule(spot, t, old, fixed);
  // Directly weight iteration u by u^6 times the remaining horizon + 1.
  // This reference knows t in advance. The streaming solver never does.
  const weight = (u: number) => u ** 6 * (t + 1 - u);
  const window = runRiverSchedule(spot, t, old, fixed, (u) =>
    u === t ? 1 : weight(u) / weight(u + 1),
  );
  for (const p of [0, 1]) near(s.floorEV[p], Math.max(window.floorEV[p], direct.floorEV[p]));
  for (const d of s.decisions) {
    const expected = (d.player === 1 ? window : direct).strategy(d);
    s.strategy(d).forEach((row, k) => row.forEach((prob, j) => near(prob, expected[k][j])));
  }
  const replay = evaluateArena(s, [{ name: 'actual', strategy: s.strategy }]);
  near(replay.profiles[0].exploitability, s.exploitability);
  assert.throws(() => solveRiverWasm(spot, 5, { ...taper, recencyBudget: 0.001 }), /adaptive/);
});

test('A timed checkpoint restore preserves its own average flags and EV after later reads', () => {
  const c = {
    ...config,
    board: '8s Tc 9c Ac Qd',
    oop: 'QQ,88,77,AQs,KTs:0.5,98s,65s,AJo:0.25',
    ip: 'AA:0.25,TT,99,KQs:0.75,87s,76s,ATo:0.5',
    stack: 85,
    betSizes: [
      [0.2, 0.5, 0.8],
      [0.2, 0.5, 0.8],
    ] as [number[], number[]],
  };
  const s = solveConfig(c);
  assert.equal(s.policyIteration, 384);
  assert.deepEqual(s.averageExponents, [7, 6]);
  const timed = solveRiverWasm(s.spot, 1000, {
    ...taper,
    stopAfterIteration: (t) => t === 500,
    targetExploitability: 0,
    checkEvery: 9,
  });
  assert.equal(timed.iterations, 500);
  compare(s, timed);
  compare(s, solveRiver(s.spot, 384, taper));
  compare(s, solveRiver(s.spot, 500, { ...taper, targetExploitability: 0, checkEvery: 9 }));
  const early = solveRiverWasm(s.spot, 500, { ...taper, targetExploitability: 100, checkEvery: 9 });
  assert.equal(early.iterations, 9);
  compare(early, solveRiver(s.spot, 9, taper));
});

test('High-level river calls retain the original v1.4 trajectory above the memory threshold', () => {
  const large = solveConfig({
    ...config,
    oop: '77+,A8s+,AJo+',
    ip: '33+,ATo+,KTs+,76s',
    iterations: 42,
    stack: 600,
    betSizes: [
      [0.25, 0.5, 1, 2],
      [0.25, 0.5, 1, 2],
    ],
    maxRaises: 2,
    raiseSizes: [0.5, 1],
  });
  assert.ok(
    large.decisions.reduce((n, d) => n + large.hands[d.player].length * d.actions.length, 0) > 4096,
  );
  compare(large, solveRiverWasm(large.spot, 42, old));
  compare(large, solveRiver(large.spot, 42, taper));
});

function data(label: string) {
  return readFileSync(new URL(label + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s));
}
test('Small-game evidence reproduces the old panel, LP bounds and exact budget comparisons', () => {
  const records = data('small15'),
    original = data('river14-lp');
  assert.equal(records.length, 44);
  const fresh = new Set<string>();
  for (const [i, r] of records.entries()) {
    assert.equal(r.i, i);
    assert.ok(r.dualityGap < 1e-7 && Math.abs(r.lpExploitability) < 1e-7);
    assert.ok(r.cells <= 4096);
    assert.equal(r.seed, i < 8 ? null : 769112057);
    if (i >= 8) fresh.add(r.spot.board.split(' ').map(cardId).sort().join(' '));
    assert.deepEqual(
      r.budgets.map((g: { iterations: number }) => g.iterations),
      [125, 500, 1000],
    );
    for (const entry of r.budgets) {
      const [a, b, c] = entry.scores;
      assert.ok(c.exploitability <= b.exploitability + 1e-9);
      for (const s of [a, b, c]) near(s.exploitability, (s.lossIP + s.lossOOP) / 2);
      if (i < 8 && entry.iterations === 500) {
        near(a.exploitability, original[i].results[3].exploitability);
        near(b.exploitability, original[i].results[2].exploitability);
      }
    }
  }
  assert.equal(fresh.size, 36);
  for (const ms of [50, 200]) {
    const [h, ...games] = data(ms === 50 ? 'small15clock' : 'small15clock200');
    assert.equal(h.ms, ms);
    assert.equal(games.length, 144);
    for (const [k, g] of games.entries()) {
      assert.equal(g.round, Math.floor(k / 36));
      assert.equal(g.i, 8 + (k % 36));
      assert.equal(g.board, records[g.i].spot.board);
      for (const [j, s] of g.scores.entries()) {
        assert.equal(s.name, h.names[j]);
        assert.ok(s.error < (j === 2 ? 1e-5 : 1e-8));
        if (g.round === 0) {
          assert.equal(s.iterations, 500);
          if (j !== 2) near(s.gap, records[g.i].budgets[1].scores[j + 1].exploitability);
        } else assert.ok(s.clockMs >= ms && s.iterations >= 1);
      }
    }
  }
});
