// Attribute changes in paired EV to particular actions and made hands.
// The current strategy only changes this seat's path up to this decision.
// Later choices follow the comparison policy, so all changes telescope.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { categoryOf } from '../shared/analyzer.ts';
import { Matchups } from '../research/solver/river.ts';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { equivalent, flopsolve, riffle } from './compare-river.mjs';
const [h, ...records] = readFileSync(
  process.argv[2] ?? 'research/solver/river11-control.ndjson',
  'utf8',
)
  .trim()
  .split('\n')
  .map(JSON.parse);
const ranks = [
  'high card',
  'pair',
  'two pair',
  'trips',
  'straight',
  'flush',
  'full house',
  'quads',
  'straight flush',
];
const aggregate = new Map();
for (const row of records) {
  const c = { ...h.templates.find((t) => t.name === row.name), board: row.board };
  const score = (name) => row.scores[h.names.indexOf(name)];
  const opponent = flopsolve(c, score('f32').iterations, 'f32').sol;
  for (const name of ['adaptive', 'accelerated']) {
    const game = riffle(c, score(name).iterations, (s, n) =>
      solveRiverWasm(s, n, { averaging: name }),
    ).sol;
    const peer = equivalent(game, opponent);
    const { spot, hands, root } = game;
    const match = new Matchups(spot.board, hands);
    const w = spot.ranges.map((r) => Float64Array.from(r, (x) => x.weight));
    const mass = match.compatible(0, w[1]).reduce((s, v, k) => s + v * w[0][k], 0);
    let edge = 0;
    for (const p of [0, 1]) {
      function visit(d, own, opp) {
        if (d.kind !== 'decision') {
          const amount = d.kind === 'showdown' ? d.amount : d.folder === p ? -d.loss : d.loss;
          return (d.kind === 'showdown' ? match.showdown(p, opp) : match.compatible(p, opp)).map(
            (x) => x * amount,
          );
        }
        const old = peer[d.id],
          ours = game.strategy(d);
        if (d.player !== p) {
          const sum = new Float64Array(own.length);
          d.children.forEach((child, a) => {
            const values = visit(
              child,
              own,
              opp.map((x, k) => x * old[k][a]),
            );
            for (let k = 0; k < values.length; k++) sum[k] += values[k];
          });
          return sum;
        }
        const options = d.children.map((child, a) =>
          visit(
            child,
            own.map((x, k) => x * ours[k][a]),
            opp,
          ),
        );
        const base = own.map((_, k) => options.reduce((s, v, a) => s + v[k] * old[k][a], 0));
        const joint = match.compatible(p, opp);
        d.actions.forEach((label, a) => {
          for (let k = 0; k < own.length; k++) {
            const delta = (own[k] * (ours[k][a] - old[k][a])) / (2 * mass);
            const gain = delta * (options[a][k] - base[k]);
            edge += gain;
            const category = ranks[categoryOf(match.strength[p][k])];
            const action = label.split(' ')[0];
            const key = category + ' / ' + action;
            if (!aggregate.has(key))
              aggregate.set(key, { category, action, adaptive: [0, 0], accelerated: [0, 0] });
            const totals = aggregate.get(key)[name];
            totals[0] += gain / records.length;
            totals[1] += (delta * joint[k]) / records.length;
          }
        });
        return base;
      }
      visit(root, w[p], w[1 - p]);
    }
    assert.ok(Math.abs(edge - score(name).edges[h.names.indexOf('f32')]) < 1e-8, row.board);
  }
}
for (const entry of aggregate.values()) console.log(JSON.stringify(entry));
