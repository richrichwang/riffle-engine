import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

function records(name: string) {
  return readFileSync(new URL(name + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x));
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-4, a + ' vs ' + b);
test('Ten wide games use identical controls, physical boards and complete actions at both budgets', () => {
  const rows = records('wide15'),
    controls = records('wide15-controls'),
    primary = records('wide15lab');
  assert.equal(rows.length, 20);
  assert.equal(controls.length, 4);
  const games = new Set(rows.map((x) => x.name));
  assert.equal(games.size, 10);
  for (const name of games) {
    const series = rows.filter((x) => x.name === name);
    assert.deepEqual(
      series.map((x) => x.mode),
      ['fixed', 'timed'],
    );
    assert.deepEqual(series[0].config, series[1].config);
    assert.deepEqual(series[0].replay.decisions, series[1].replay.decisions);
    const flop = name.endsWith('flop'),
      extra = /^rust-[ab]-/.test(name);
    for (const x of series) {
      const { config, peer, predictive: r, replay: s, lab } = x;
      const fixed = x.mode === 'fixed';
      assert.equal(config.pot, 256);
      assert.equal(x.peerVersion, '0.5.0');
      assert.equal(x.precision, 'f32');
      assert.equal(r.averaging, 'predictive');
      assert.equal(r.retentionRamp, flop ? 16 : 32);
      assert.equal(r.runoutsEvaluated, flop ? 2352 : 48);
      assert.equal(r.trainingBytes, r.policyBytes * 3);
      assert.equal(s.decisions.length, flop ? 3 : 2);
      assert.equal(
        s.policies,
        s.decisions.reduce((a: number, b: number) => a + b, 0),
      );
      assert.ok(s.probabilities >= 2 * s.rows && s.rows > s.policies && s.deals > 0);
      if (name.startsWith('deep-')) {
        assert.ok(s.nonAllInRaises.every((n: number) => n > 0));
        assert.ok(s.policies > (flop ? 1000000 : 100000));
      }
      near((s.versus[0] + s.versus[1] - config.pot) / 2, s.edge);
      assert.ok(s.edge >= -r.exploitability - 1e-4 && s.edge <= peer.exploitability + 1e-4);
      if (fixed) near(s.self.exploitability, r.exploitability);
      if (!extra && fixed) assert.equal(x.refined.averaging, 'refined');
      if (!fixed) assert.equal(x.budget, extra ? 20000 : flop ? 45000 : 30000);
      for (const engine of [r, peer, lab, x.refined].filter(Boolean)) {
        if (fixed) assert.equal(engine.iterations, flop ? 32 : 56);
        else assert.ok((engine.clock ?? engine.clockMs) >= x.budget);
        near(engine.ev[0] + engine.ev[1], config.pot);
        if (engine.floorEV)
          near((config.pot - engine.floorEV[0] - engine.floorEV[1]) / 2, engine.exploitability);
      }
      if (extra) {
        const control = controls.find((y) => y.name === name);
        assert.deepEqual(control.config, config);
        assert.equal(control.mode, 'uniform');
        assert.equal(control.physical.decision, s.policies);
        assert.equal(control.physical.deals, s.deals);
        assert.deepEqual(x.labValidation.handCounts, r.hands);
        assert.deepEqual(control.lab.nodes, lab.nodes);
        assert.equal(x.upstream, control.upstream);
        for (const p of [0, 1]) {
          near(control.lab.ev[p], control.riffle.ev[p]);
          near(control.lab.floorEV[p], control.riffle.floorEV[p]);
        }
      } else if (!name.startsWith('deep-')) {
        const base = primary.find((y) => y.name === name && y.mode === x.mode);
        assert.deepEqual(base.config, config);
        assert.equal(base.physical.decision, s.policies);
        if (fixed) near(base.riffle.exploitability, r.exploitability);
      }
    }
  }
});

test('The timed turn reversal reproduces from independent 61 and 65 step endpoints', () => {
  const loss = records('wide15').find((x) => x.name === 'rust-b-turn' && x.mode === 'timed');
  const records4 = records('wide15-loss');
  assert.equal(records4.length, 4);
  for (const r of [61, 65])
    for (const p of [61, 65]) {
      const entry = records4.find((x) => x.riffleSteps === r && x.peerSteps === p);
      assert.equal(entry.board, loss.config.board);
      near(entry.edge, (entry.versus[0] + entry.versus[1] - loss.config.pot) / 2);
      if (r === p) assert.ok(entry.edge > 0 && entry.riffleGap > entry.peerGap);
      if (r === loss.predictive.iterations && p === loss.peer.iterations) {
        near(entry.edge, loss.replay.edge);
        assert.ok(entry.edge < 0);
      }
      for (const x of records4) {
        if (x.riffleSteps === r) near(entry.riffleGap, x.riffleGap);
        if (x.peerSteps === p) near(entry.peerGap, x.peerGap);
      }
    }
  assert.notEqual(records4[0].peerGap, records4[2].peerGap);
});
