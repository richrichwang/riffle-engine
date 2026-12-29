// Post-hoc attribution on the 24 fixed cases. Vary only averaging, then replay
// against the same external policies and compare each action group's edge.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { translate } from './river-lab-table.mjs';
import { fresh } from './river13-panel.mjs';
import { riverSchedule } from '../research/solver/river.ts';
import { runRiverSchedule } from '../research/solver/wasm.ts';
import { evaluateArena } from '../research/solver/arena.ts';
import { riffle } from './compare-river.mjs';
import { contributions } from './river-study-averages.mjs';
const [cache, shard = '0', total = '1'] = process.argv.slice(2);
const [, ...benchmark] = readFileSync('research/solver/river13-fixed.ndjson', 'utf8')
  .trim()
  .split('\n')
  .map(JSON.parse);
for (const [i, c] of fresh.entries()) {
  if (i % Number(total) !== Number(shard)) continue;
  const lab = JSON.parse(readFileSync(cache + '/' + c.board.replaceAll(' ', '') + '.json', 'utf8'));
  assert.deepEqual(lab.case, { ...c, budgetMs: null, iterations: 500 });
  const games = [5, 8, 11].map(
    (exponent) =>
      riffle(c, 500, (s, t) =>
        runRiverSchedule(s, t, {}, { ...riverSchedule({ averaging: 'stable' }), exponent }),
      ).sol,
  );
  const g = games[0];
  const rows = translate(g, lab);
  const { profiles, matrix } = evaluateArena(g, [
    ...games.map((sol, j) => ({ name: 'power' + [5, 8, 11][j], strategy: sol.strategy })),
    { name: 'numpy', strategy: (d) => rows[d.id] },
  ]);
  assert.ok(Math.abs(matrix[0][3].edge - benchmark[i].scores[1].edges[4]) < 1e-8);
  const scores = games.map((game, j) => {
    const totals = {};
    for (const { path, edgeBp } of contributions(
      g,
      g.decisions.map((d) => game.strategy(d)),
      rows,
    )) {
      const key = path.includes('raise to')
        ? 'raise'
        : path.startsWith('check / bet')
          ? 'oopFacing'
          : path.startsWith('bet')
            ? 'ipFacing'
            : path === 'check'
              ? 'ipOpen'
              : 'oopOpen';
      totals[key] = (totals[key] ?? 0) + edgeBp;
    }
    assert.ok(
      Math.abs(Object.values(totals).reduce((a, b) => a + b, 0) - matrix[j][3].edge * 100) < 1e-6,
    );
    return {
      name: profiles[j].name,
      gap: profiles[j].exploitability,
      edge: matrix[j][3].edge,
      attributionBp: totals,
    };
  });
  console.log(JSON.stringify({ i, board: c.board, scores }));
}
