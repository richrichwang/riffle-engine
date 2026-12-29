// node --import tsx scripts/compare-symmetry.mjs [iterations] [repeats]
import assert from 'node:assert/strict';
import { solveFlopConfig } from '../research/solver/flop.ts';

const iterations = Number(process.argv[2] ?? 8);
const repeats = Number(process.argv[3] ?? 5);
for (const n of [iterations, repeats]) assert.ok(Number.isSafeInteger(n) && n > 0);
const menu = { betSizes: [[0.5], [0.5]], raiseSizes: [], maxRaises: 0 };
const config = {
  ...menu,
  turn: menu,
  river: menu,
  pot: 100,
  stack: 250,
  oop: 'AQs,T9s:50%',
  ip: 'KQs,76s:25%',
  iterations,
};
function median(times) {
  times.sort((a, b) => a - b);
  return (times[Math.floor(times.length / 2)] + times[Math.floor((times.length - 1) / 2)]) / 2;
}
console.log({ node: process.version, iterations, repeats });
for (const board of ['Jh 8h 5h', 'Jh 8h 5s', 'Jh 8c 5s']) {
  const times = [[], []],
    solutions = [];
  for (let i = -1; i < repeats; i++) {
    for (const j of i % 2 ? [0, 1] : [1, 0]) {
      const start = performance.now();
      const game = solveFlopConfig({ ...config, board, suitIsomorphism: j === 1 });
      const dt = performance.now() - start;
      if (i >= 0) times[j].push(dt);
      solutions[j] = game;
    }
  }
  const [full, reused] = solutions;
  const [exhaustiveMs, reuseMs] = times.map(median);
  const evDelta = Math.abs(full.ev[0] - reused.ev[0]);
  const gapDelta = Math.abs(full.exploitability - reused.exploitability);
  assert.equal(full.decisionCount, reused.decisionCount);
  assert.equal(full.decisionCount, full.storedDecisionCount);
  console.log({
    board,
    exhaustiveMs,
    reuseMs,
    speedup: exhaustiveMs / reuseMs,
    evDelta,
    gapDelta,
    total: full.decisionCount,
    stored: reused.storedDecisionCount,
  });
  assert.ok(
    evDelta < 1e-6 && gapDelta < 1e-6,
    'Inspect numerical divergence before interpreting timings.',
  );
}
