import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function data(file: string) {
  return readFileSync(new URL(file + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row));
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8);
const key = (r: { board: string }) => r.board.split(' ').sort().join('');
const [orig, ...v13] = data('river13-fixed');
const [current, ...fresh] = data('river14-fixed');
const replay = data('river14-replay').slice(1);

test('The original losses reproduce with both seat values and every baseline floor intact', () => {
  assert.deepEqual(orig.templates, current.templates);
  assert.equal(v13.length, 24);
  assert.equal(replay.length, 24);
  for (const [k, r] of replay.entries()) {
    const old = v13[k];
    assert.equal(old.board, r.board);
    assert.deepEqual(old.tree, r.tree);
    assert.equal(old.deals, r.deals);
    const indices = [1, -1, 2, 4];
    for (const [i, j] of indices.entries()) {
      if (j < 0) continue;
      const a = old.scores[j],
        b = r.scores[i];
      for (const item of ['name', 'ev', 'gap', 'floorEV', 'iterations'])
        assert.deepEqual(a[item], b[item]);
      for (const [t, u] of indices.entries()) if (u >= 0) assert.deepEqual(a.seats[u], b.seats[t]);
    }
  }
  assert.equal(replay.filter((r) => r.scores[0].edges[3] > 0).length, 1);
});

test('Every 1.4 board balances across seats, best responses and action substitutions', () => {
  assert.equal(new Set([...fresh, ...v13].map(key)).size, 48);
  for (const label of ['replay', 'fixed', 'time']) {
    const [h, ...games] = data('river14-' + label);
    const timed = label === 'time';
    assert.equal(h.seed, label === 'replay' ? 133749013 : 401581249);
    assert.deepEqual(h.names, ['stable', 'predictive', 'f32', 'numpy']);
    assert.equal(games.length, timed ? 72 : 24);
    for (const [k, g] of games.entries()) {
      const check = label === 'replay' ? v13[k] : fresh[k % 24];
      for (const item of ['board', 'name', 'tree', 'hands', 'deals'])
        assert.deepEqual(g[item], check[item]);
      assert.equal(g.round, 1 + Math.floor(k / 24));
      assert.equal(g.scores.length, 4);
      for (const [i, s] of g.scores.entries()) {
        assert.equal(s.name, h.names[i]);
        assert.ok(s.error < (i === 2 ? 1e-5 : 1e-8));
        if (timed) assert.ok(s.clockMs >= 500 && s.iterations >= 1);
        else assert.equal(s.iterations, 500);
        near(s.gap, (100 - s.floorEV[0] - s.floorEV[1]) / 2);
        for (const [j, e] of s.edges.entries()) {
          near(e, -g.scores[j].edges[i]);
          near(e, (s.seats[j][0] + s.seats[j][1] - 100) / 2);
        }
      }
      if (!timed) {
        assert.equal(g.scores[1].policyIteration, 500);
        assert.ok(g.scores[1].edges[3] > 0 && g.scores[1].edges[2] > 0);
        assert.equal(g.attribution.length, 4);
        for (const a of g.attribution) {
          const totals: number[] = Object.values(a.totals);
          near(
            totals.reduce((x, y) => x + y, 0),
            g.scores[h.names.indexOf(a.name)].edges[h.names.indexOf(a.vs)],
          );
        }
      }
    }
  }
});

test('The unguarded factorial controls recover both endpoints and curve boards are distinct', () => {
  const controls = data('river14-ablation');
  assert.equal(controls.length, 24);
  for (const { i, board, scores } of controls) {
    assert.equal(replay[i].board, board);
    for (const [j, name] of ['v13', 'joint'].entries()) {
      const s = scores.find((v: { name: string }) => v.name === name);
      near(s.gap, replay[i].scores[j].gap);
      near(s.edge, replay[i].scores[j].edges[3]);
    }
  }
  const curve = data('river14-curve');
  assert.equal(curve.length, 90);
  assert.equal(new Set([...v13, ...fresh, ...curve].map(key)).size, 57);
  for (const t of [125, 250, 256, 300, 375, 500, 750, 1000, 1024, 1250]) {
    const slice = curve.filter((r) => r.t === t);
    assert.equal(new Set(slice.map(key)).size, 9);
    for (const game of slice) assert.ok(game.policyIteration <= t && game.edges[1] > 0);
  }
  const lp = data('river14-lp');
  assert.equal(lp.length, 8);
  for (const row of lp)
    assert.ok(Math.abs(row.dualityGap) < 1e-8 && Math.abs(row.lpExploitability) < 1e-8);
});
