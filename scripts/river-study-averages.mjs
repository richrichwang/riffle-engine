// Diagnostic reference only. Reproduce the same alternating DCFR sequence
// while collecting six averages. None of these averages affects training.
import assert from 'node:assert/strict';
import { Matchups } from '../research/solver/river.ts';

export function variants(game) {
  const { spot, iterations, decisions, root, hands } = game;
  const weights = spot.ranges.map((range) => Float64Array.from(range, (x) => x.weight));
  const width = Math.max(...hands.map((x) => x.length));
  const m = new Matchups(spot.board, hands);
  const state = decisions.map(({ player, actions }) => {
    const n = hands[player].length * actions.length;
    return {
      regret: new Float64Array(n),
      policy: new Float64Array(n),
      next: new Float64Array(width),
      children: actions.map(() => new Float64Array(width)),
      averages: Array.from({ length: 6 }, () => new Float64Array(n)),
    };
  });
  const discounts = [1, 1, 1];
  function policy(d, source) {
    const dest = state[d.id].policy;
    const n = d.actions.length;
    for (let i = 0; i < source.length; i += n) {
      let total = 0;
      for (let a = 0; a < n; a++) total += Math.max(source[i + a], 0);
      for (let a = 0; a < n; a++)
        dest[i + a] = total === 0 ? 1 / n : Math.max(source[i + a], 0) / total;
    }
    return dest;
  }
  function visit(d, p, own, opp, out) {
    const n = hands[p].length;
    if (d.kind !== 'decision') {
      const amount = d.kind === 'showdown' ? d.amount : d.folder === p ? -d.loss : d.loss;
      if (d.kind === 'showdown') m.showdown(p, opp, out);
      else m.compatible(p, opp, out);
      for (let i = 0; i < n; i++) out[i] *= amount;
      return;
    }
    const { regret, children, next, averages: s } = state[d.id];
    const mix = policy(d, regret);
    const a = d.actions.length;
    const me = d.player === p;
    out.fill(0);
    for (let j = 0; j < a; j++) {
      for (let i = 0; i < hands[d.player].length; i++)
        next[i] = (me ? own[i] : opp[i]) * mix[i * a + j];
      visit(d.children[j], p, me ? next : own, me ? opp : next, children[j]);
      for (let i = 0; i < n; i++) out[i] += me ? children[j][i] * mix[i * a + j] : children[j][i];
    }
    if (me)
      for (let j = 0; j < a; j++)
        for (let i = 0; i < n; i++) {
          const k = i * a + j;
          regret[k] += children[j][i] - out[i];
          const mass = own[i] * mix[k];
          for (let g = 0; g < 3; g++) {
            s[g][k] = (s[g][k] + mass) * discounts[g];
            s[g + 3][k] = (s[g + 3][k] + mix[k]) * discounts[g];
          }
        }
  }
  const out = new Float64Array(width);
  for (let t = 1; t <= iterations; t++) {
    for (const [i, power] of [2, 3, 5].entries()) discounts[i] = (t / (t + 1)) ** power;
    visit(root, 0, weights[0], weights[1], out);
    visit(root, 1, weights[1], weights[0], out);
    const power = t ** 1.5;
    const factor = power / (power + 1);
    for (const { regret } of state)
      for (let i = 0; i < regret.length; i++) regret[i] *= regret[i] > 0 ? factor : 0.5;
  }
  const candidates = ['reach2', 'reach3', 'reach5', 'flat2', 'flat3', 'flat5'].map((name, k) => ({
    name,
    strategy: (d) => {
      const mix = policy(d, state[d.id].averages[k]);
      const n = d.actions.length;
      return hands[d.player].map((_, i) => Array.from(mix.subarray(i * n, i * n + n)));
    },
  }));
  // Do not interpret a difference as an averaging effect unless we can
  // exactly reconstruct every production probability from this trajectory.
  for (const d of decisions) {
    const selected = game.averageExponents[d.player] === 2 ? 0 : 2;
    assert.deepEqual(candidates[selected].strategy(d), game.strategy(d));
  }
  return candidates;
}

// Switch one seat of a peer-vs-peer game to Riffle, from the root down.
// Each local change uses Riffle for the acting seat's earlier actions and
// the peer for every later one. The differences telescope to the exact
// head-to-head edge. Other orders can attribute interactions differently.
export function contributions(game, ours, peer) {
  const { spot, hands, root } = game;
  const m = new Matchups(spot.board, hands);
  const weights = spot.ranges.map((range) => Float64Array.from(range, (x) => x.weight));
  const deals = m.compatible(0, weights[1]).reduce((sum, w, i) => sum + w * weights[0][i], 0);
  const parts = [];
  for (const p of [0, 1]) {
    function visit(node, own, opp, path) {
      if (node.kind !== 'decision') {
        const values = node.kind === 'showdown' ? m.showdown(p, opp) : m.compatible(p, opp);
        const amount =
          node.kind === 'showdown' ? node.amount : node.folder === p ? -node.loss : node.loss;
        return values.map((w) => w * amount);
      }
      const myTurn = node.player === p;
      const values = new Float64Array(own.length);
      const prior = peer[node.id],
        replace = ours[node.id];
      let delta = 0;
      node.children.forEach((child, a) => {
        const v = visit(
          child,
          myTurn ? own.map((w, i) => w * replace[i][a]) : own,
          myTurn ? opp : opp.map((w, i) => w * prior[i][a]),
          [...path, node.actions[a]],
        );
        for (let i = 0; i < v.length; i++) {
          values[i] += myTurn ? prior[i][a] * v[i] : v[i];
          if (myTurn) delta += own[i] * (replace[i][a] - prior[i][a]) * v[i];
        }
      });
      if (myTurn)
        parts.push({ path: path.join(' / ') || 'open', edgeBp: (5000 * delta) / deals / spot.pot });
      return values;
    }
    visit(root, weights[p], weights[1 - p], []);
  }
  return parts.sort((a, b) => a.edgeBp - b.edgeBp);
}
