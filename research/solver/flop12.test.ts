import { solveWideFlop, type WideFlopConfig } from './wide.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

type Score = {
  ev: number[];
  floorEV?: number[];
  iterations: number;
  elapsedMs: number;
  exploitability: number;
  backend: string;
  strategyBytes: number;
  representatives: number;
};
type Result = {
  name: string;
  board: string;
  mode: string;
  order: string[];
  budgetMs: number;
  mismatchPct: number;
  current: Score;
  peer: Score & { workers: number; name: string; version: string; precision: string };
  replay: {
    policies: number;
    decisions: number[];
    raises: number[];
    nonAllInRaises: number[];
    actionBranches: number[];
    rows: number;
    probabilities: number;
    versus: number[];
    edge: number;
    self?: Score;
  };
};
function data(file: string): Result[] {
  return readFileSync(new URL(file, import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row));
}
const close = (x: number, y: number, tol = 1e-8) =>
  assert.ok(Math.abs(x - y) < tol, x + ' vs ' + y);

test('Full flop comparisons account for every physical decision, seat and clock', () => {
  const baseline = data('flop12-v11.ndjson');
  const rows = data('flop12.ndjson');
  assert.equal(baseline.length, 3);
  assert.equal(rows.length, 9);
  for (const name of ['twoTone', 'monotone', 'paired']) {
    const old = baseline.find((r) => r.name === name);
    assert.ok(old);
    const deals = rows.filter((r) => r.name === name);
    assert.equal(deals.length, 3);
    const fixed = deals.filter((r) => r.mode === 'fixed');
    const timed = deals.filter((r) => r.mode === 'timed');
    assert.equal(fixed.length, 1);
    assert.equal(timed.length, 2);
    assert.deepEqual(timed[0].order, timed[1].order.slice().reverse());
    for (const trial of [old, ...deals]) {
      const { current, peer, replay, mode } = trial;
      assert.equal(trial.board, old.board);
      assert.equal(peer.name, 'poker-flopsolve');
      assert.equal(peer.version, '0.5.0');
      assert.equal(peer.workers, 1);
      assert.equal(peer.precision, 'f32');
      assert.equal(current.representatives, peer.representatives);
      const times = [current.elapsedMs, peer.elapsedMs];
      close(trial.mismatchPct, 100 * (Math.max(...times) / Math.min(...times) - 1));
      for (const result of [current, peer]) {
        assert.equal(result.backend, 'wasm');
        assert.ok(result.elapsedMs > 0 && result.iterations > 0 && result.exploitability >= 0);
        close(result.ev[0] + result.ev[1], 100, 1e-4);
      }
      if (mode === 'fixed') {
        assert.equal(current.iterations, 40);
        assert.equal(peer.iterations, 40);
        close(peer.exploitability, old.peer.exploitability, 1e-4);
        if (trial !== old) {
          assert.ok(replay.self);
          close(replay.self.exploitability, current.exploitability, 1e-4);
          for (const p of [0, 1]) close(replay.self.ev[p], current.ev[p], 1e-4);
        }
      } else assert.equal(trial.budgetMs, 60000);
      assert.deepEqual(replay.decisions, [10, 2646, 324576]);
      assert.equal(replay.policies, 327232);
      assert.deepEqual(replay.actionBranches, [26, 6566, 738528]);
      assert.deepEqual(replay.raises, [4, 784, 47040]);
      assert.deepEqual(replay.nonAllInRaises, [2, 98, 4704]);
      if (trial !== old) {
        assert.equal(8 * replay.probabilities, current.strategyBytes);
        assert.ok(replay.rows > 40_000_000);
      }
      assert.ok(current.floorEV);
      close((100 - current.floorEV[0] - current.floorEV[1]) / 2, current.exploitability);
      for (const p of [0, 1]) assert.ok(replay.versus[p] + 1e-4 >= current.floorEV[p]);
      close((replay.versus[0] + replay.versus[1] - 100) / 2, replay.edge);
      assert.ok(
        replay.edge >= -current.exploitability - 1e-4 && replay.edge <= peer.exploitability + 1e-4,
      );
    }
  }
});

test('Multi-street wide flop keeps legal raise targets and agrees with TypeScript on exported policies', () => {
  const single = {
    betSizes: [[], []],
    raiseSizes: [],
    maxRaises: 0,
  } satisfies WideFlopConfig['turn'];
  const game: WideFlopConfig = {
    board: 'Jh 8h 5s',
    pot: 100,
    stack: 275,
    oop: 'AA:25%,KQs',
    ip: 'KK:50%,AQs',
    betSizes: [
      [0.33, 1],
      [0.33, 1],
    ],
    raiseSizes: [0.75],
    maxRaises: 1,
    turn: single,
    river: { betSizes: [[0.5, 1.5], []], raiseSizes: [0.75], maxRaises: 1 },
    iterations: 2,
  };
  const wasm = solveWideFlop({ ...game, backend: 'wasm' });
  const ts = solveWideFlop({ ...game, backend: 'typescript' });
  assert.equal(wasm.runoutsTrained, 2352);
  assert.equal(wasm.averaging, 'packedPredictive');
  assert.equal(wasm.retentionRamp, 16);
  assert.equal(wasm.negativeRetention, 0.95);
  assert.deepEqual(wasm.inspect(['bet 33']).actions, ['fold', 'call', 'raise to 158']);
  assert.deepEqual(wasm.inspect(['bet 100']).actions, ['fold', 'call', 'raise to 275']);
  assert.deepEqual(wasm.inspect(['bet 33', 'raise to 158']).actions, ['fold', 'call']);
  const afterTurn = ['2c', 'check', 'check', '3c'];
  assert.deepEqual(wasm.inspect(['bet 33', 'raise to 158', 'call', ...afterTurn]).actions, [
    'check',
    'bet 117',
  ]);
  assert.deepEqual(wasm.inspect(['check', 'check', ...afterTurn, 'bet 50']).actions, [
    'fold',
    'call',
    'raise to 200',
  ]);
  const replay = wasm.replay();
  for (const score of [replay, ts]) {
    close(wasm.ev[0], score.ev[0], 1e-4);
    close(wasm.exploitability, score.exploitability, 1e-4);
    for (const seat of [0, 1]) close(wasm.floorEV[seat], score.floorEV[seat], 1e-4);
  }
});
