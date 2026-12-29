import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const records = (name: string) =>
  readFileSync(new URL(name + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
test('Turn and flop discount ablation agrees with frozen controls and exercises both kinds of regression', () => {
  const reference = records('wide15').filter((row) => row.mode === 'fixed');
  const rows = records('schedule16');
  const full = rows.filter((row) => row.profile === 'full');
  assert.equal(full.length, 8);
  for (const r of full) {
    const previous = reference.find((x) => x.name === r.name);
    assert.equal(r.board, previous.config.board);
    assert.deepEqual(r.hands, previous.predictive.hands);
    assert.equal(r.iterations, previous.predictive.iterations);
    assert.equal(r.predictive, previous.predictive.exploitability);
    if (previous.refined) assert.equal(r.refined, previous.refined.exploitability);
  }
  const turns = full.filter((row) => row.refined && row.name.endsWith('turn'));
  assert.equal(turns.length, 3);
  for (const row of turns) {
    assert.ok(row.ramp < row.refined);
    assert.ok(row.noForecast > row.ramp && row.noForecast > row.predictive);
  }
  const flops = full.filter((row) => row.name.endsWith('flop'));
  assert.equal(flops.length, 3);
  assert.ok(flops.every((row) => row.noForecast > row.predictive));
  assert.equal(flops.filter((row) => row.noForecast < row.refined).length, 2);
  const short = rows.filter((row) => row.profile === 'small');
  assert.equal(short.length, 2);
  for (const x of short) {
    const y = full.find((row) => row.name === x.name);
    assert.equal(x.board, y.board);
    assert.equal(x.iterations, y.iterations);
    assert.ok(x.hands.every((n: number, i: number) => n < y.hands[i]));
    const alternate = x.name === 'rust-turn' ? 'fixed50' : 'noForecast';
    assert.ok(x[alternate] < x.predictive && y[alternate] > y.predictive);
  }
});
test('Nine new turns distinguish the learning schedule from arithmetic changes', () => {
  const rows = records('schedule16fresh');
  const prior = new Set(records('wide15').map((row) => row.config.board));
  assert.equal(rows.length, 9);
  assert.equal(new Set(rows.map((x) => x.board)).size, 9);
  for (const group of ['BB vs BTN', '3-bet', 'BB vs CO'])
    assert.equal(rows.filter((x) => x.name === group).length, 3);
  for (const x of rows) {
    assert.ok(!prior.has(x.board));
    assert.equal(x.iterations, 56);
    assert.ok(x.hands.every((n: number) => n > 150));
    assert.ok(x.compact < x.predictive && x.ramp < x.predictive);
  }
  const mean = (k: string) => rows.reduce((v, x) => v + x[k], 0) / rows.length;
  assert.equal(rows.filter((x) => x.compact < x.refined).length, 6);
  assert.equal(mean('compact').toFixed(6), '0.560613');
  assert.equal(mean('predictive').toFixed(6), '0.704407');
  assert.equal(mean('refined').toFixed(6), '0.893346');
  assert.equal(mean('ramp').toFixed(6), '0.561730');
});
