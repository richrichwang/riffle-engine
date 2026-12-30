import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (name: string) =>
  readFileSync(new URL(name + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
const close = (a: number, b: number, tol = 1e-5) =>
  assert.ok(Math.abs(a - b) <= tol, String(a) + ' vs ' + String(b));
const records = read('stable18');
const upstream = '1a5b8bc75efbc004779bc3af0e44186a972b4d79';

test('Lab Rust comparisons share both budgets, weighted games and one-step payoffs', () => {
  const data = read('external18');
  assert.equal(data.length, 6);
  assert.equal(new Set(data.map((r) => r.name)).size, 6);
  for (const { name, config, riffle, physical, fixed, timed, uniform, upstream: ref } of data) {
    assert.equal(ref, upstream);
    assert.equal(riffle.iterations, 1);
    assert.equal(riffle.openingPrior, 'uniform');
    assert.equal(uniform.iterations, 1);
    for (const p of [0, 1]) {
      close(riffle.ev[p], uniform.ev[p], 0.00002);
      close(riffle.floorEV[p], uniform.floorEV[p], 0.00002);
    }
    close(riffle.exploitability, uniform.exploitability, 0.00002);
    for (const [mode, lab] of [['fixed', fixed], ['timed', timed]] as const) {
      const pair = records.find((r) => r.name === name && r.mode === mode);
      assert.deepEqual(config, pair.config);
      assert.deepEqual(riffle.hands, pair.stable.hands);
      assert.equal(riffle.representatives, pair.stable.representatives);
      assert.equal(physical.decision, pair.replay.policies);
      assert.equal(physical.deals, pair.replay.deals);
      assert.deepEqual(lab.nodes, uniform.nodes);
      close(lab.ev[0] + lab.ev[1], config.pot, 0.001);
      close((config.pot - lab.floorEV[0] - lab.floorEV[1]) / 2, lab.exploitability, 0.001);
      if (mode === 'fixed') {
        assert.equal(lab.budgetMs, null);
        assert.equal(lab.iterations, pair.stable.iterations);
      } else {
        assert.equal(lab.budgetMs, pair.budget);
        assert.ok(lab.clockMs >= pair.budget && pair.stable.clock >= pair.budget);
      }
    }
  }
});

test('Lab full policy replays use the same 1.8 defaults and reproduce archived NumPy results', () => {
  const data = read('external18numpy');
  assert.deepEqual(data.map((r) => r.name).sort(), ['flop', 'turn']);
  for (const { name, config, riffle, crossPlay, fixed, upstream: ref } of data) {
    assert.equal(ref, upstream);
    const pair = records.find((r) => r.name === name && r.mode === 'fixed');
    assert.deepEqual(config, pair.config);
    assert.equal(fixed.iterations, pair.stable.iterations);
    assert.equal(riffle.iterations, fixed.iterations);
    close(riffle.exploitability, pair.stable.exploitability);
    assert.equal(crossPlay.blocks, pair.replay.policies);
    assert.equal(crossPlay.cells, pair.replay.probabilities);
    close((crossPlay.versus[0] + crossPlay.versus[1] - config.pot) / 2, crossPlay.edge);
    for (const p of [0, 1]) {
      close(riffle.ev[p], pair.stable.ev[p]);
      close(crossPlay.checked.ev[p], fixed.ev[p], 1e-7);
      close(crossPlay.checked.floorEV[p], fixed.floorEV[p], 1e-7);
      assert.ok(crossPlay.versus[p] >= riffle.floorEV[p] - 0.0001);
      assert.ok(crossPlay.versus[p] <= config.pot - fixed.floorEV[1 - p] + 0.0001);
    }
  }
});

test('OpenSolver controls cover the same flop and complete the requested work', () => {
  const data = read('external18open');
  assert.equal(data.length, 10);
  for (const mode of ['full', 'standardSums']) {
    const row = data.find((r) => r.mode === mode);
    assert.equal(row.engine, 'Riffle');
    assert.equal(row.iterations, 60);
    assert.equal(row.smallSums, false);
    assert.equal(row.averaging, mode === 'full' ? 'predictive' : 'packedPredictive');
    assert.equal(row.openingPrior, mode === 'full' ? 'uniform' : 'balanced');
    close((row.pot - row.floorEV[0] - row.floorEV[1]) / 2, row.exploitability);
  }
  for (const mode of ['fixed', 'timed']) {
    const cases = data.filter((r) => r.mode === mode);
    assert.deepEqual(
      cases.map((r) => r.engine).sort(),
      ['OpenSolver', 'OpenSolver', 'Riffle', 'Riffle'],
    );
    for (const r of cases) {
      assert.equal(r.upstream, '91580f6b6b0b536d4e92b95d886576ac9a35b680');
      assert.equal(r.board, 'Qs 8d 7s');
      assert.equal(r.pot, 60);
      assert.equal(r.stack, 940);
      assert.ok(r.iterations > 0 && r.clockMs > r.setup);
      assert.ok(r.scoredMs >= r.clockMs - 0.501);
      close(r.ev[0] + r.ev[1], r.pot, 0.002);
      close((r.pot - r.floorEV[0] - r.floorEV[1]) / 2, r.exploitability, 0.002);
      if (mode === 'fixed') {
        assert.equal(r.iterations, 60);
        assert.equal(r.budgetMs, null);
      } else {
        assert.equal(r.budgetMs, 12000);
        assert.ok(r.clockMs >= r.budgetMs - 0.501);
      }
    }
  }
});
