import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
function records(name: string) {
  return readFileSync(new URL(name + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((r) => JSON.parse(r));
}
function close(a: number, b: number, tolerance = 1e-4) {
  assert.ok(Math.abs(a - b) < tolerance, a + ' vs ' + b);
}
const main = records('stable17');
const controls = records('stable16');
const extra = records('unseen17');
test('The matched comparison contains two complete profiles per game, including the six new boards', () => {
  assert.equal(main.length, 20);
  assert.equal(extra.length, 24);
  assert.equal(new Set([...main, ...extra].map((x) => x.config.board)).size, 22);
  for (const prev of controls) {
    const row = main.find((x) => x.name === prev.name && x.mode === prev.mode);
    assert.deepEqual(row.config, prev.config);
    assert.deepEqual(row.order, prev.order);
    assert.equal(row.budget, prev.budget);
    for (const f of ['decisions', 'rows', 'policies', 'probabilities', 'raises', 'deals'])
      assert.deepEqual(row.replay[f], prev.replay[f]);
    if (row.mode === 'fixed') close(row.peer.exploitability, prev.peer.exploitability);
  }
  for (const seed of [16160231, 17170231])
    for (let i = 0; i < 6; i++) {
      const rows = extra.filter((x) => x.seed === seed && x.i === i);
      assert.deepEqual(
        rows.map((r) => r.trial),
        ['fixed', 'timed'],
      );
      assert.deepEqual(rows[0].config, rows[1].config);
      if (seed === 16160231)
        assert.deepEqual(rows[0].config, records('unseen16').find((x) => x.i === i).config);
    }
  for (const x of [...main, ...extra]) {
    const { config: c, peer, replay } = x;
    const r = x.stable ?? x.riffle;
    assert.equal(x.peerVersion, '0.5.0');
    assert.equal(c.pot, 256);
    assert.equal(r.runoutsEvaluated ?? r.runoutsTrained, c.turn ? 2352 : 48);
    assert.equal(r.averaging, c.turn ? 'packedPredictive' : 'compact');
    if (x.stable) assert.equal(r.openingPrior, 'balanced');
    const budget = x.budget ?? x.budgetMs;
    for (const p of [r, peer]) {
      close(p.ev[0] + p.ev[1], c.pot);
      if (budget) assert.ok(p.iterations >= 1 && p.clock >= budget);
      else assert.equal(p.iterations, c.turn ? (x.stable ? 32 : 20) : 56);
    }
    close((c.pot - r.floorEV[0] - r.floorEV[1]) / 2, r.exploitability);
    close(replay.edge, (replay.versus[0] + replay.versus[1] - c.pot) / 2);
    assert.ok(replay.edge >= -r.exploitability - 1e-4 && replay.edge <= peer.exploitability + 1e-4);
    if (!budget || x.riffle) {
      close(replay.self.exploitability, r.exploitability);
      for (const p of [0, 1]) close(replay.self.floorEV[p], r.floorEV[p]);
    }
  }
});
test('Production and source speed samples use equal work and balanced orders', () => {
  for (const [file, orders] of [
    ['stable17short', ['peer stable', 'stable peer', 'stable peer', 'peer stable']],
    ['stable17modes', ['compact stable full', 'full compact stable', 'stable full compact']],
    ['compiled17', ['ABDC', 'BCAD', 'CDBA', 'DACB']],
  ] as const) {
    const data = records(file);
    const games = controls.filter(
      (r) => r.mode === 'fixed' && (file === 'stable17short' || r.config.turn),
    );
    assert.equal(
      data.length,
      games.length * orders.length * (file === 'compiled17' ? 4 : file === 'stable17short' ? 2 : 3),
    );
    for (const game of games) {
      const steps = records('stable16short').find((x) => x.name === game.name).steps;
      for (const [index, order] of orders.entries()) {
        const samples = data.filter((x) => x.round === index && x.name === game.name);
        assert.equal(
          samples.map((x) => x.id ?? x.version).join(file === 'compiled17' ? '' : ' '),
          order,
        );
        for (const x of samples) {
          assert.equal(x.steps, steps);
          close(x.clock, x.training + x.setup);
          if (file === 'compiled17') {
            assert.equal(x.v, 'AB'.includes(x.id) ? '1.6.0' : '1.7.0');
            assert.ok(x.total >= x.clock && x.cpuMs > 0);
            if ('CD'.includes(x.id)) {
              const other = records('stable17modes').find(
                (r) => r.name === x.name && r.averaging === x.averaging,
              );
              close(x.gap, other.gap, 1e-6);
            }
          }
        }
      }
    }
  }
});
test('Short-format study uses actual river bytes and replays the returned policy', () => {
  const rows = records('precision17');
  assert.equal(rows.length, 23);
  for (const r of main.filter((x) => x.mode === 'fixed' && x.config.turn)) {
    const group = rows.filter((x) => x.name === r.name && x.iterations === 32);
    assert.deepEqual(
      group.map((x) => x.version).sort(),
      ['compact', 'predictive', 'small', 'uniform'],
    );
    assert.equal(group.find((x) => x.version === 'uniform').openingPrior, 'uniform');
  }
  for (const row of rows) {
    const r = main.find((x) => x.name === row.name && x.mode === 'fixed');
    assert.equal(row.board, r.config.board);
    assert.equal(row.runoutsTrained, 2352);
    close(row.exploitability, row.replay.exploitability);
    if (row.version === 'small') {
      assert.ok(row.policyBytes < r.stable.policyBytes);
      assert.equal(
        row.trainingBytes - r.stable.trainingBytes,
        row.policyBytes - r.stable.policyBytes,
      );
    }
  }
  assert.deepEqual(
    rows
      .filter((x) => x.iterations === 256)
      .map((x) => x.version)
      .sort(),
    ['packedPredictive', 'predictive', 'small'],
  );
});
