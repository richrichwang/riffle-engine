// Diagnostic only. These are the v1.2 failures used during development.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runRiverSchedule } from '../research/solver/wasm.ts';
import { riverSchedule } from '../research/solver/river.ts';
import { evaluateArena } from '../research/solver/arena.ts';
import { riffle, equivalent, flopsolve } from './compare-river.mjs';
import { panel } from './panel.mjs';
const failing = readFileSync('research/solver/river12-stress.ndjson', 'utf8')
  .trim()
  .split('\n')
  .map(JSON.parse);
const small = panel(9011267, 8);
const wide = panel(2183421, 4).map((c, i) => ({
  ...c,
  stack: [800, 500, 650][i % 3],
  bets: [0.25, 0.5, 0.75, 1, 1.5, 2, 3],
  raises: [0.5, 1, 1.5],
  cap: 3,
}));
const pilot = [
  [small[4], 2000],
  [small[17], 1000],
  [wide.find((c) => c.board.startsWith('6d Ks')), 1000],
  [wide.find((c) => c.board.startsWith('2c 2h')), 448],
  [small[23], 1000],
  [small[9], 1000],
  [small[21], 1000],
  [wide.find((c) => c.board.startsWith('5d 5s')), 1000],
  [wide[1], 1000],
  [wide[3], 480],
  [wide[5], 500],
  [small[3], 1000],
];
const cases = pilot.concat(
  failing
    .filter((r) => !pilot.some(([c, n]) => c.board === r.board && n === r.iterations))
    .map((r) => [wide.find((c) => c.board === r.board), r.iterations]),
);
for (const [index, [c, n]] of cases.entries()) {
  const plans = ['refined', 'openingOnly', 'stable'].map((name) => {
    const schedule = riverSchedule({ averaging: name === 'refined' ? 'refined' : 'stable' });
    if (name === 'openingOnly') schedule.safeguard = false;
    const { sol } = riffle(c, n, (s, t) => runRiverSchedule(s, t, {}, schedule));
    return { name, strategy: sol.strategy, policyIteration: sol.policyIteration };
  });
  const { sol: g } = riffle(c, 1, (s, t) => runRiverSchedule(s, t, {}, riverSchedule()));
  const peer = equivalent(g, flopsolve(c, n, 'f32').sol);
  const { matrix, profiles } = evaluateArena(g, [
    ...plans,
    { name: 'f32', strategy: (d) => peer[d.id] },
  ]);
  const scores = profiles.map(({ name, exploitability }, i) => ({
    name,
    policyIteration: plans[i]?.policyIteration,
    gap: exploitability,
    vsF32: matrix[i][3].edge,
  }));
  assert.ok(scores[2].gap <= scores[1].gap + 1e-8);
  const replay = failing.find((r) => c.board === r.board && n === r.iterations);
  if (replay) assert.ok(Math.abs(replay.scores[1].vsF32 - scores[0].vsF32) < 1e-8);
  console.log(
    JSON.stringify({
      board: c.board,
      iterations: n,
      pilot: index < pilot.length,
      replay: !!replay,
      scores,
    }),
  );
}
