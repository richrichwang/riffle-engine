// Factorial replay of the original v1.3 loss set, all comparisons fixed at 500.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fresh } from './river13-panel.mjs';
import { riffle } from './compare-river.mjs';
import { translate } from './river-lab-table.mjs';
import { runRiverSchedule } from '../research/solver/wasm.ts';
import { riverSchedule } from '../research/solver/river.ts';
import { evaluateArena } from '../research/solver/arena.ts';

const [cache, offset = '0', stride = '1'] = process.argv.slice(2);
const profiles = [
  ['v13', 'stable', 1.4, 0.25, 5, 0],
  ['cubicOnly', 'stable', 1.4, 0.25, 3, 0],
  ['restart5', 'stable', 1.4, 0.25, 5, 0, true],
  ['restartOnly', 'stable', 1.4, 0.25, 3, 0, true],
  ['uniform', 'refined', 1.4, 0.25, 5, 0],
  ['positive', 'refined', 1.5, 0.25, 5, 0],
  ['avg7', 'refined', 1.5, 0.25, 7, 0],
  ['forecastOnly', 'predictive', 1.5, 0.25, 7, 0.3],
  ['memoryOnly', 'predictive', 1.5, 0.95, 7, 0],
  ['joint', 'predictive', 1.5, 0.95, 7, 0.3],
  ['joint5', 'predictive', 1.5, 0.95, 5, 0.3],
  ['labDiscounts', 'refined', 1.5, 0.5, 3, 0, true],
];
// Riffle discounts after adding the current step. Lab discounts the stored
// strategy just before the NEXT step, restarting at 1, 4, 16, 64, 256...
function restart(t, exponent) {
  let k = 1;
  while (k * 4 <= t + 1) k *= 4;
  const age = t + 1 - k;
  return (age / (age + 1)) ** exponent;
}
for (const [i, c] of fresh.entries()) {
  if (i % Number(stride) !== Number(offset)) continue;
  const lab = JSON.parse(readFileSync(cache + '/' + c.board.replaceAll(' ', '') + '.json', 'utf8'));
  assert.deepEqual(lab.case, { ...c, iterations: 500, budgetMs: null });
  let table;
  const scores = [];
  for (const [name, averaging, alpha, negativeRetention, exponent, prediction, reset] of profiles) {
    const scheme = {
      ...riverSchedule({ averaging }),
      alpha,
      negativeRetention,
      exponent,
      prediction,
      safeguard: false,
    };
    const { sol: g } = riffle(c, 500, (s, n) =>
      runRiverSchedule(s, n, {}, scheme, reset ? (t) => restart(t, exponent) : undefined),
    );
    table ??= translate(g, lab);
    const { matrix, profiles: players } = evaluateArena(g, [
      { name, strategy: g.strategy },
      { name: 'numpy', strategy: (d) => table[d.id] },
    ]);
    assert.ok(
      Math.abs(players[1].exploitability - lab.gap) < 1e-8 &&
        Math.abs(players[0].exploitability - g.exploitability) < 1e-8,
    );
    scores.push({ name, gap: g.exploitability, edge: matrix[0][1].edge });
  }
  console.log(JSON.stringify({ i, board: c.board, scores }));
}
