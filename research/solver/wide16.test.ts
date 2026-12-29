import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function records(suffix: string) {
  return readFileSync(new URL('wide' + suffix + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-4, a + ' vs ' + b);

test('The 1.6 comparison retains the physical games, peer, budgets and complete policies', () => {
  const old = records('15'),
    rows = records('16');
  assert.equal(rows.length, 20);
  assert.equal(new Set(rows.map((x) => x.name + ' ' + x.mode)).size, 20);
  for (const baseline of old) {
    const x = rows.find((r) => r.name === baseline.name && r.mode === baseline.mode);
    const { replay, peer, compact: r, config } = x;
    const flop = !!config.turn;
    assert.deepEqual(config, baseline.config);
    assert.equal(x.budget, baseline.budget);
    assert.deepEqual([...x.order].sort(), ['compact', 'peer']);
    assert.equal(x.peerVersion, '0.5.0');
    assert.equal(x.precision, 'f32');
    assert.equal(r.averaging, 'compact');
    assert.equal(r.positivePower, 1.4);
    assert.equal(r.prediction, 0);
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
  for (const short of [true, false]) {
    const rows = records(short ? '16speed' : '16repeat');
    const orders = short
      ? ['predictive compact peer', 'peer predictive compact', 'compact peer predictive']
      : ['peer compact', 'compact peer', 'compact peer', 'peer compact'];
    assert.equal(rows.length, short ? 90 : 80);
    for (const game of records('15').filter((x) => x.mode === 'fixed')) {
      const { predictive } = game;
      const steps =
        Math.max(3, Math.round((2500 * predictive.iterations) / predictive.clock)) *
        (short ? 1 : 4);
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
            assert.equal(x.trainingBytes, x.policyBytes * (x.version === 'compact' ? 2 : 3));
            assert.ok(x.gap >= 0 && Number.isFinite(x.gap));
          }
        }
      }
    }
  }
});

test('Clock-free reruns reproduce both endpoints of the timed flop loss', () => {
  const game = records('16').find((x) => x.name === 'rust-flop' && x.mode === 'timed');
  const runs = records('16loss');
  assert.equal(runs.length, 6);
  for (const peerSteps of [game.peer.iterations, game.compact.iterations]) {
    for (const riffleSteps of [game.peer.iterations, game.compact.iterations]) {
      for (const averaging of peerSteps === game.peer.iterations
        ? ['compact', 'predictive']
        : ['compact']) {
        const row = runs.find(
          (x) =>
            x.peerSteps === peerSteps && x.riffleSteps === riffleSteps && x.averaging === averaging,
        );
        assert.equal(row.board, game.config.board);
        near(row.edge, (row.versus[0] + row.versus[1] - game.config.pot) / 2);
        assert.ok(row.edge >= -row.riffleGap - 1e-4 && row.edge <= row.peerGap + 1e-4);
        if (peerSteps === game.peer.iterations) near(row.peerGap, game.peer.exploitability);
        if (averaging === 'compact' && riffleSteps === game.compact.iterations) {
          near(row.riffleGap, game.compact.exploitability);
          if (peerSteps === game.peer.iterations) near(row.edge, game.replay.edge);
        }
      }
    }
  }
});
