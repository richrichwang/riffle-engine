import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const records = readFileSync(new URL('kfg20.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s));

test('kfg021 control preserves deals and detects a missed common hand', () => {
  assert.equal(records.length, 10);
  for (const street of ['flop', 'turn']) {
    const games = records.filter((s) => s.street === street);
    const ref = games.find((s) => s.mode === 'uniform');
    assert.equal(ref.original.missingTwins, 7);
    assert.ok(Math.abs(ref.original.exploitability - ref.native.exploitability) > 0.05);
    for (const key of ['ev', 'floorEV'])
      for (const seat of [0, 1])
        assert.ok(Math.abs(ref.peer[key][seat] - ref.native[key][seat]) < 0.001);
    for (const row of games) {
      assert.deepEqual(row.config, ref.config);
      assert.equal(row.peer.missingTwins, 0);
      assert.deepEqual(row.native.hands, row.peer.hands);
      assert.equal(row.peer.decisionNodes, street === 'flop' ? 34880 : 776);
      for (const x of [row.native, row.peer]) {
        assert.ok(Math.abs(x.floorEV[0] + x.floorEV[1] + 2 * x.exploitability - 100) < 1e-5);
        if (row.mode === 'fixed') assert.equal(x.iterations, 50);
        if (row.mode === 'timed') assert.ok(x.iterations > 0 && x.clock >= row.budgetMs);
      }
    }
    for (const mode of ['fixed', 'timed']) {
      const pairs = games.filter((s) => s.mode === mode);
      assert.equal(pairs.length, 2);
      assert.notEqual(pairs[0].nativeFirst, pairs[1].nativeFirst);
    }
  }
});
