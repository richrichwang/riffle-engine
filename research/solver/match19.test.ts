import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const rows = (file: string) =>
  readFileSync(new URL(file + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s));
const close = (a: number, b: number, eps = 0.0001) =>
  assert.ok(Math.abs(a - b) < eps, a + ' vs ' + b);
test('1.9 serial engine comparisons cover both limits on all 28 weighted games', () => {
  const refs = [...rows('stable18'), ...rows('unseen18')];
  const actual = rows('match19');
  assert.equal(actual.length, 112);
  for (const mode of ['fixed', 'timed']) {
    const games = refs.filter((x) => (x.mode ?? x.trial) === mode);
    assert.equal(games.length, 28);
    for (const [id, g] of games.entries()) {
      const pair = actual.filter((r) => r.id === id && r.mode === mode);
      assert.deepEqual(
        pair.map((x) => x.engine),
        ['riffle', 'peer'],
      );
      const [r, p] = pair;
      assert.equal(p.version, '0.5.0');
      assert.equal(r.threads, 1);
      assert.deepEqual(r.hands, (g.stable ?? g.riffle).hands);
      for (const x of pair) {
        assert.equal(x.board, g.config.board);
        assert.ok(x.elapsed >= x.clock && x.clock >= x.setup && x.iterations >= 1);
        close(x.ev[0] + x.ev[1], g.config.pot, 0.001);
        if (mode === 'timed') {
          assert.equal(x.budgetMs, g.budget ?? 4000);
          assert.ok(x.clock >= x.budgetMs);
        } else assert.equal(x.iterations, g.peer.iterations);
      }
      close(r.exploitability, (g.config.pot - r.floorEV[0] - r.floorEV[1]) / 2);
      if (mode === 'fixed') close(p.exploitability, g.peer.exploitability, 0.001);
    }
  }
});
test('OpenSolver comparisons preserve uniform controls, fixed updates and measured clocks', () => {
  const raw = rows('native19'),
    reference = rows('open19-peer');
  assert.equal(raw.length, 42);
  for (const u of raw.filter((r) => r.mode === 'uniform')) {
    const ref = reference.find((r) => r.id === u.id && r.mode === 'uniform');
    close(ref.exploitability, u.exploitability, 0.001);
    for (const seat of [0, 1]) {
      close(ref.ev[seat], u.ev[seat], 0.001);
      close(60 - ref.bestResponse[1 - seat], u.floorEV[seat], 0.001);
    }
    for (const r of raw.filter((r) => r.id === u.id && r.threads === u.threads)) {
      if (r.mode === 'fixed') assert.equal(r.iterations, 60);
      if (r.mode === 'timed') assert.ok(r.clock >= r.budgetMs - 0.501);
      if (r.engine === 'Riffle') close(r.exploitability, (60 - r.floorEV[0] - r.floorEV[1]) / 2);
      if (r.mode === 'fixed') {
        const other = raw.find(
          (x) => x.mode === 'fixed' && x.id === r.id && x.engine === r.engine && x.threads === 1,
        );
        close(other.exploitability, r.exploitability);
      }
    }
  }
  for (const r of rows('rescore19')) {
    const printed = raw.find(
      (x) =>
        x.engine === 'OpenSolver' &&
        x.id === r.id &&
        x.mode === 'timed' &&
        x.threads === 1 &&
        x.trial === r.trial,
    );
    assert.equal(r.iterations, printed.iterations);
    close(r.exploitability, printed.exploitability, 0.000501);
  }
});
test('Both seats of each new full match replay within native precision', () => {
  const all = rows('cross19');
  assert.equal(all.length, 4);
  for (const x of all) {
    close(x.edge, (x.versus[0] + x.versus[1] - x.config.pot) / 2);
    assert.ok(x.policies > 0 && x.rows >= x.policies);
    for (const r of ['peer', 'native']) {
      close(x.replay[r].exploitability, x[r].exploitability);
      for (const u of [0, 1]) close(x[r].ev[u], x.replay[r].ev[u]);
    }
  }
});
