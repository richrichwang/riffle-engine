// Repeat the recorded iteration counts without a clock, then replay opposing
// policies deal-by-deal. One trial from each weighted template.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { audit, equivalent, flopsolve, riffle } from './compare-river.mjs';
import { solveRiverWasm } from '../research/solver/wasm.ts';
const [h, ...records] = readFileSync(
  process.argv[2] ?? 'research/solver/river11-time.ndjson',
  'utf8',
)
  .trim()
  .split('\n')
  .map(JSON.parse);
for (const template of h.templates) {
  const row = records.find((x) => x.name === template.name && x.round === 1);
  const c = { ...template, board: row.board };
  const ours = row.scores[h.names.indexOf('accelerated')];
  const peer = row.scores[h.names.indexOf('f32')];
  const g = riffle(c, ours.iterations, (s, n) =>
    solveRiverWasm(s, n, { averaging: 'accelerated' }),
  ).sol;
  const p = flopsolve(c, peer.iterations, 'f32').sol;
  const table = equivalent(g, p);
  const own = g.decisions.map((d) => g.strategy(d));
  const check = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, 'Replayed ' + a + ' vs ' + b);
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
  const edge = (oop.ev - ip.ev) / 2;
  check(edge, ours.edges[h.names.indexOf('f32')]);
  console.log(
    JSON.stringify({
      name: c.name,
      board: c.board,
      deals: row.deals,
      edge,
      oop: oop.ev,
      ip: c.pot - ip.ev,
    }),
  );
}
