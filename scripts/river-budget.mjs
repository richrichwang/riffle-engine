// Replay the same 24 boards. Does extra work at similar cost help?
import assert from 'node:assert/strict';
import { panel } from './panel.mjs';
import { riffle, flopsolve, equivalent } from './compare-river.mjs';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { evaluateArena } from '../research/solver/arena.ts';

const schedule = [
  ['adaptive', 1000],
  ['recent', 1000],
  ['adaptive', 1250],
  ['f32', 1000],
  ['f64', 1000],
];
for (const c of panel(661207, 8)) {
  const results = [],
    ms = schedule.map(() => []);
  for (let j = -1; j < 3; j++) {
    for (let k = 0; k < schedule.length; k++) {
      const i = (k + j + schedule.length) % schedule.length;
      const [mode, n] = schedule[i];
      const t = performance.now();
      results[i] = mode.startsWith('f')
        ? flopsolve(c, n, mode)
        : riffle(c, n, (s, n) => solveRiverWasm(s, n, { averaging: mode }));
      if (j >= 0) ms[i].push(performance.now() - t);
    }
  }
  const g = results[0].sol;
  const { matrix, profiles, hands, deals } = evaluateArena(
    g,
    results.map(({ sol }, i) => {
      const table = i >= 3 ? equivalent(g, sol) : null;
      return {
        name: schedule[i].join('-'),
        strategy: (d) => (table ? table[d.id] : sol.strategy(d)),
      };
    }),
  );
  const scores = profiles.map(({ name, exploitability, selfEV }, i) => {
    assert.ok(
      Math.abs(exploitability - results[i].gap) < 1e-8 &&
        Math.abs(selfEV[0] - results[i].ev) < 1e-8,
    );
    return {
      name,
      ms: ms[i],
      gap: exploitability,
      vs32: matrix[i][3].edge,
      vs64: matrix[i][4].edge,
    };
  });
  console.log(JSON.stringify({ board: c.board, hands, deals, scores }));
}
