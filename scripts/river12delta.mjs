// Switch v1.1 decisions to v1.2 root first against a fixed opposing policy.
// Prefixes use replacement reach, suffixes use the previous continuation.
// A local action earns its shift in probability times its advantage relative
// to the previous mixed choice. This ordering assigns interaction effects and
// the sum is checked against a separate two-seat replay for each matchup.
// Each byAction entry holds [net gain in chips, change in joint choice mass].
import assert from 'node:assert/strict';
import { categoryOf } from '../shared/analyzer.ts';
import { Matchups } from '../research/solver/river.ts';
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

export function explainChange(game, previous, replacement, peer, expectedGain) {
  const aggregate = new Map();
  const totalsByNode = {};
  const { spot, hands, root } = game;
  const match = new Matchups(spot.board, hands);
  const w = spot.ranges.map((r) => Float64Array.from(r, (x) => x.weight));
  const mass = match.compatible(0, w[1]).reduce((s, v, k) => s + v * w[0][k], 0);
  let edge = 0;
  for (const p of [0, 1]) {
    function visit(d, own, opp, raises = 0) {
      if (d.kind !== 'decision') {
        const amount = d.kind === 'showdown' ? d.amount : d.folder === p ? -d.loss : d.loss;
        return (d.kind === 'showdown' ? match.showdown(p, opp) : match.compatible(p, opp)).map(
          (x) => x * amount,
        );
      }
      const old = previous[d.id],
        ours = replacement[d.id];
      if (d.player !== p) {
        const sum = new Float64Array(own.length);
        d.children.forEach((child, a) => {
          const values = visit(
            child,
            own,
            opp.map((x, k) => x * peer[d.id][k][a]),
            raises + Number(d.actions[a].startsWith('raise')),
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
          raises + Number(d.actions[a].startsWith('raise')),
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
          const node = raises
            ? 'vs raise ' + raises
            : d.actions[0] === 'fold'
              ? (p ? 'IP' : 'OOP') + ' vs bet'
              : (p ? 'IP' : 'OOP') + ' open';
          totalsByNode[node] = (totalsByNode[node] ?? 0) + gain;
          if (!aggregate.has(key)) aggregate.set(key, [0, 0]);
          const totals = aggregate.get(key);
          totals[0] += gain;
          totals[1] += delta * joint[k];
        }
      });
      return base;
    }
    visit(root, w[p], w[1 - p]);
  }
  assert.ok(Math.abs(edge - expectedGain) < 1e-8);
  return { byNode: totalsByNode, byAction: Object.fromEntries(aggregate) };
}
