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
const main = records('stable18');
const controls = records('stable17');
const extra = records('unseen18');
test('The matched comparison contains two complete profiles per game, including the six new boards', () => {
  assert.equal(main.length, 20);
  assert.equal(extra.length, 36);
  assert.equal(new Set([...main, ...extra].map((x) => x.config.board)).size, 28);
  for (const prev of controls) {
    const row = main.find((x) => x.name === prev.name && x.mode === prev.mode);
    assert.deepEqual(row.config, prev.config);
    assert.deepEqual(row.order, prev.order);
    assert.equal(row.budget, prev.budget);
    for (const f of ['decisions', 'rows', 'policies', 'probabilities', 'raises', 'deals'])
      assert.deepEqual(row.replay[f], prev.replay[f]);
    if (row.mode === 'fixed') close(row.peer.exploitability, prev.peer.exploitability);
  }
  for (const seed of [16160231, 17170231, 18180231])
    for (let i = 0; i < 6; i++) {
      const rows = extra.filter((x) => x.seed === seed && x.i === i);
      assert.deepEqual(
        rows.map((r) => r.trial),
        ['fixed', 'timed'],
      );
      assert.deepEqual(rows[0].config, rows[1].config);
      if (seed !== 18180231)
        assert.deepEqual(
          rows[0].config,
          records('unseen17').find((x) => x.i === i && x.seed === seed).config,
        );
    }
  for (const x of [...main, ...extra]) {
    const { config: c, peer, replay } = x;
    const r = x.stable ?? x.riffle;
    assert.equal(x.peerVersion, '0.5.0');
    assert.equal(c.pot, 256);
    assert.equal(r.runoutsEvaluated ?? r.runoutsTrained, c.turn ? 2352 : 48);
    assert.equal(
      r.averaging,
      c.turn || (c.maxRaises && c.raiseSizes.length >= 5) ? 'packedPredictive' : 'compact',
    );
    if (x.stable) {
      assert.equal(r.openingPrior, 'balanced');
      assert.equal(r.smallSums, true);
      assert.equal(r.positivePower, c.turn ? 1.5 : 1.4);
      assert.equal(r.prediction, c.turn ? 0.2 : c.raiseSizes.length >= 5 ? 0.25 : 0);
    }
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

test('The speed archive balances orders and work and reproduces the matched packed strategy', () => {
  for (const long of [false, true]) {
    const data = records(long ? 'compiled18long' : 'compiled18');
    const orders = long ? ['CD', 'DC'] : ['ABDC', 'BCAD', 'CDBA', 'DACB'];
    assert.equal(data.length, long ? 20 : 80);
    for (const g of main.filter((x) => x.mode === 'fixed' && x.config.turn)) {
      const group = data.filter((x) => x.name === g.name);
      const steps = long ? 32 : records('stable17short').find((x) => x.name === g.name).steps;
      for (const [i, order] of orders.entries()) {
        const rows = group.filter((x) => x.round === i);
        assert.equal(rows.map((x) => x.id).join(''), order);
        for (const x of rows) {
          assert.equal(x.steps, steps);
          assert.equal(x.v, 'CD'.includes(x.id) ? '1.8.0' : '1.7.0');
          assert.equal(x.averaging, 'AC'.includes(x.id) ? 'compact' : 'packedPredictive');
          assert.equal(x.smallSums, 'CD'.includes(x.id));
          close(x.clock, x.setup + x.training);
          assert.ok(x.total >= x.clock && x.cpuMs > 0);
          close(x.gap, group.find((y) => y.id === x.id).gap, 1e-7);
          if (long && x.id === 'D') close(x.gap, g.stable.exploitability, 1e-7);
        }
      }
    }
  }
});
test('Memory uses three equal steps with a live strategy at the same observation point', () => {
  const rows = records('memory18');
  assert.equal(rows.length, 30);
  for (const g of main.filter((x) => x.mode === 'fixed')) {
    const r = rows.filter((x) => x.name === g.name);
    assert.deepEqual(r.map((x) => x.version).sort(), ['1.7.0', '1.8.0', 'peer']);
    for (const x of r) {
      assert.equal(x.steps, 3);
      assert.equal(x.board, g.config.board);
      assert.ok(x.phases.returned[0] >= x.phases.solved[0]);
      if (x.version === '1.8.0') {
        assert.equal(x.policyBytes, g.stable.policyBytes);
        assert.equal(x.trainingBytes, g.stable.trainingBytes);
        assert.ok(x.phases.detached[1] > 0);
      }
    }
  }
});
test('Every timed exploitability loss has an equal-count diagnostic', () => {
  const diag = records('shortfall18');
  const losses = [...main, ...extra].filter(
    (x) =>
      (x.mode ?? x.trial) === 'timed' &&
      (x.stable ?? x.riffle).exploitability > x.peer.exploitability,
  );
  assert.equal(diag.length, losses.length);
  for (const x of losses) {
    const d = diag.find((t) => t.board === x.config.board);
    assert.equal(d.matchedSteps, x.peer.iterations);
    close(d.peerGap, x.peer.exploitability);
    close(d.matchedGap, d.replayGap);
  }
});
