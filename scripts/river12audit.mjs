// Repeat the recorded iteration counts without a clock, then replay opposing
// policies deal-by-deal. One trial from each weighted template.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { audit, equivalent, flopsolve, riffle } from './compare-river.mjs';
import { riverSchedule } from '../research/solver/river.ts';
import { evaluateArena } from '../research/solver/arena.ts';
import { solveRiverWasm, runRiverSchedule } from '../research/solver/wasm.ts';
const [h, ...records] = readFileSync(
  process.argv[2] ?? 'research/solver/river12-large-time.ndjson',
  'utf8',
)
  .trim()
  .split('\n')
  .map(JSON.parse);
const fixedReplay = process.argv.includes('--replay-fixed');
if (fixedReplay) assert.equal(h.budgetMs, null);
for (const row of fixedReplay
  ? records
  : h.templates.map((t) => records.find((r) => r.name === t.name && r.round === 1))) {
  const template = h.templates.find((t) => t.name === row.name);
  const c = { ...template, board: row.board };
  const ours = row.scores[h.names.indexOf('refined')];
  const peer = row.scores[h.names.indexOf('f32')];
  const options = { averaging: 'refined' };
  const g = riffle(c, ours.iterations, (s, n) =>
    h.safeguard || fixedReplay
      ? solveRiverWasm(s, n, options)
      : runRiverSchedule(s, n, options, { ...riverSchedule(options), safeguard: false }),
  ).sol;
  assert.equal(g.policyIteration, ours.policyIteration ?? ours.iterations);
  const p = flopsolve(c, peer.iterations, 'f32').sol;
  const table = equivalent(g, p);
  const own = g.decisions.map((d) => g.strategy(d));
  const check = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, 'Replayed ' + a + ' vs ' + b);
  if (fixedReplay) {
    // Replay every benchmark strategy after the checkpoint change. The
    // default schedule cannot take a checkpoint before the 1,000-step cap.
    const result = evaluateArena(g, [
      { name: 'refined', strategy: g.strategy },
      { name: 'f32', strategy: (d) => table[d.id] },
    ]);
    check(result.profiles[0].selfEV[0], ours.ev);
    check(result.profiles[0].exploitability, ours.gap);
    check(result.matrix[0][1].edge, ours.edges[h.names.indexOf('f32')]);
    console.log(
      JSON.stringify({
        name: c.name,
        board: c.board,
        edge: result.matrix[0][1].edge,
        policyIteration: g.policyIteration,
      }),
    );
    continue;
  }
  for (const [t, r] of [
    [table, peer],
    [own, ours],
  ]) {
    const res = audit(g, t);
    check(res.ev, r.ev);
    check(res.gap, r.gap);
  }
  const oop = audit(
    g,
    g.decisions.map((d) => (d.player ? table : own)[d.id]),
  );
  const ip = audit(
    g,
    g.decisions.map((d) => (d.player ? own : table)[d.id]),
  );
  check(oop.ev, ours.seats[h.names.indexOf('f32')][0]);
  check(c.pot - ip.ev, ours.seats[h.names.indexOf('f32')][1]);
  const edge = (oop.ev - ip.ev) / 2;
  check(edge, ours.edges[h.names.indexOf('f32')]);
  console.log(
    JSON.stringify({
      name: c.name,
      board: c.board,
      deals: row.deals,
      budgetMs: h.budgetMs,
      large: h.large,
      refinedIterations: ours.iterations,
      f32Iterations: peer.iterations,
      edge,
      oop: oop.ev,
      ip: c.pot - ip.ev,
    }),
  );
}
