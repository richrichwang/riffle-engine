import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function records(suffix: string) {
  return readFileSync(
    new URL((suffix.startsWith('stable') ? '' : 'wide') + suffix + '.ndjson', import.meta.url),
    'utf8',
  )
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-4, a + ' vs ' + b);

test('The stable release retains the physical games, peer, budgets and complete policies', () => {
  const old = records('15'),
    rows = records('stable16');
  assert.equal(rows.length, 20);
  assert.equal(new Set(rows.map((x) => x.name + ' ' + x.mode)).size, 20);
  for (const baseline of old) {
    const x = rows.find((r) => r.name === baseline.name && r.mode === baseline.mode);
    const { replay, peer, stable: r, config } = x;
    const flop = !!config.turn;
    assert.deepEqual(config, baseline.config);
    assert.equal(x.budget, baseline.budget);
    assert.deepEqual([...x.order].sort(), ['peer', 'stable']);
    assert.equal(x.peerVersion, '0.5.0');
    assert.equal(x.precision, 'f32');
    assert.equal(r.averaging, flop ? 'packedPredictive' : 'compact');
    assert.equal(r.positivePower, 1.4);
    assert.equal(r.prediction, flop ? 0.2 : 0);
    assert.equal(r.retentionRamp, flop ? 16 : 32);
    assert.equal(r.runoutsEvaluated, flop ? 2352 : 48);
    assert.equal(r.policyBytes, baseline.predictive.policyBytes);
    assert.equal(r.trainingBytes * 3, baseline.predictive.trainingBytes * 2);
    for (const field of [
      'decisions',
      'nonAllInRaises',
      'actionBranches',
      'policies',
      'deals',
      'probabilities',
      'rows',
    ])
      assert.deepEqual(replay[field], baseline.replay[field]);
    near((replay.versus[0] + replay.versus[1] - config.pot) / 2, replay.edge);
    near((config.pot - r.floorEV[0] - r.floorEV[1]) / 2, r.exploitability);
    assert.ok(replay.edge >= -r.exploitability - 1e-4 && replay.edge <= peer.exploitability + 1e-4);
    for (const p of [peer, r]) {
      near(p.ev[0] + p.ev[1], config.pot);
      if (x.mode === 'fixed') assert.equal(p.iterations, flop ? 32 : 56);
      else assert.ok(p.clock >= x.budget && p.iterations > 1);
    }
    if (x.mode === 'fixed') {
      near(peer.exploitability, baseline.peer.exploitability);
      near(replay.self.exploitability, r.exploitability);
      for (const i of [0, 1]) {
        near(replay.self.ev[i], r.ev[i]);
        near(replay.self.floorEV[i], r.floorEV[i]);
      }
    }
  }
});

test('Every throughput sample repeats equal work in fresh processes with balanced first positions', () => {
  for (const suffix of ['short', 'long', 'modes']) {
    const modes = suffix === 'modes';
    const rows = records('stable16' + suffix);
    const orders = modes
      ? ['compact stable full', 'full compact stable', 'stable full compact']
      : ['peer stable', 'stable peer', 'stable peer', 'peer stable'];
    assert.equal(rows.length, modes ? 45 : 80);
    for (const game of records('15').filter(
      (x) => x.mode === 'fixed' && (!modes || x.config.turn),
    )) {
      const { predictive } = game;
      const steps =
        Math.max(3, Math.round((2500 * predictive.iterations) / predictive.clock)) *
        (suffix === 'long' ? 4 : 1);
      for (const [i, order] of orders.entries()) {
        const group = rows.filter((x) => x.name === game.name && x.round === i);
        assert.equal(group.map((x) => x.version).join(' '), order);
        for (const x of group) {
          assert.equal(x.board, game.config.board);
          assert.equal(x.steps, steps);
          assert.ok(x.peakKiB > 0 && x.training > 0 && x.setup > 0);
          near(x.clock, x.training + x.setup);
          if (x.version !== 'peer') {
            assert.equal(x.policyBytes, predictive.policyBytes);
            assert.equal(x.trainingBytes, x.policyBytes * (x.version === 'full' ? 3 : 2));
            assert.ok(x.gap >= 0 && Number.isFinite(x.gap));
          }
        }
      }
    }
  }
});

test('The 91-step replay matches the preview peer. The longer test scores all runouts', () => {
  const [row] = records('stable16loss');
  const old = records('16loss').find(
    (x) => x.averaging === 'predictive' && x.peerSteps === 91 && x.riffleSteps === 91,
  );
  assert.equal(row.averaging, 'packedPredictive');
  assert.equal(row.board, old.board);
  assert.equal(row.riffleSteps, row.peerSteps);
  assert.equal(row.peerSteps, 91);
  near(row.peerGap, old.peerGap);
  near(row.edge, (row.versus[0] + row.versus[1] - 256) / 2);
  const rows = records('stable16precision');
  assert.deepEqual(rows.map((x) => x.averaging).sort(), [
    'compact',
    'packedPredictive',
    'predictive',
  ]);
  for (const x of rows) {
    assert.equal(x.board, 'Kd 9d 5c');
    assert.equal(x.runoutsEvaluated, 2352);
    assert.equal(x.iterations, 256);
    near(x.exploitability, x.replay.exploitability);
    near(x.exploitability, (256 - x.floorEV[0] - x.floorEV[1]) / 2);
  }
});
test('Pre-deadline replays remove the crossing update from each player', () => {
  const prefixes = records('stable16prefix');
  assert.equal(prefixes.length, 10);
  for (const row of records('stable16').filter((x) => x.mode === 'timed')) {
    const p = prefixes.find((x) => x.name === row.name);
    assert.deepEqual(p.config, row.config);
    assert.equal(p.mode, 'prefix');
    for (const player of ['stable', 'peer']) {
      assert.equal(p[player].iterations, row[player].iterations - 1);
      near(p[player].ev[0] + p[player].ev[1], p.config.pot);
    }
    near(p.stable.exploitability, p.replay.self.exploitability);
    near(p.replay.edge, (p.replay.versus[0] + p.replay.versus[1] - p.config.pot) / 2);
    assert.deepEqual(p.replay.decisions, row.replay.decisions);
    assert.deepEqual(p.replay.probabilities, row.replay.probabilities);
  }
});
