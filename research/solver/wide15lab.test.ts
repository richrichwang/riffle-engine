import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const records = readFileSync(new URL('wide15lab.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((x) => JSON.parse(x));

const close = (x: number, y: number, tolerance = 0.0001) =>
  assert.ok(Math.abs(x - y) < tolerance, x + ' vs ' + y);

test('Wide GTO Lab evidence pairs the intended trees, budgets, and evaluation conventions', () => {
  const fixtures = [
    ['turn', 38080],
    ['flop', 57240],
    ['rust-turn', 44004],
    ['rust-flop', 900544],
  ] as const;
  assert.equal(records.length, 10);
  for (const [name, decisions] of fixtures) {
    const rust = name.startsWith('rust-'),
      flop = name.endsWith('flop');
    const series = records.filter((r) => r.name === name);
    assert.deepEqual(
      series.map((r) => r.mode).sort(),
      rust ? ['fixed', 'timed', 'uniform'] : ['fixed', 'timed'],
    );
    for (const row of series) {
      const { config, mode, upstream, lab, riffle, physical, validation } = row;
      assert.deepEqual(config, series[0].config);
      assert.equal(upstream, '1a5b8bc75efbc004779bc3af0e44186a972b4d79');
      assert.equal(physical.decision, decisions);
      assert.ok(physical.deals > 0);
      assert.equal(riffle.averaging, 'predictive');
      assert.equal(riffle.retentionRamp, flop ? 16 : 32);
      assert.equal(riffle.runoutsEvaluated, flop ? 2352 : 48);
      assert.equal(riffle.runoutsEvaluated, riffle.runoutsTrained);
      assert.equal(row.budgetMs, mode === 'timed' ? (flop ? 45000 : 30000) : null);
      for (const p of [lab, riffle]) {
        assert.ok(p.clockMs > 0 && p.iterations > 0);
        if (mode === 'timed') assert.ok(p.clockMs >= row.budgetMs);
        else assert.equal(p.iterations, mode === 'uniform' ? 1 : flop ? 32 : 56);
        close(p.ev[0] + p.ev[1], config.pot, 0.001);
        close((config.pot - p.floorEV[0] - p.floorEV[1]) / 2, p.exploitability, 0.001);
      }
      if (rust) {
        assert.equal(validation.versus, undefined);
        assert.deepEqual(validation.handCounts, riffle.hands);
        assert.equal(lab.nodes.decision, flop ? 259696 : 44004);
        if (mode === 'uniform') {
          close(riffle.exploitability, lab.exploitability, 1e-5);
          for (const p of [0, 1]) {
            close(riffle.ev[p], lab.ev[p], 1e-5);
            close(riffle.floorEV[p], lab.floorEV[p], 1e-5);
          }
        }
      } else {
        assert.equal(validation.blocks, decisions);
        assert.equal(validation.cells * 8, riffle.strategyBytes);
        close((validation.versus[0] + validation.versus[1] - config.pot) / 2, validation.edge);
        close(validation.checked.exploitability, lab.exploitability, 1e-7);
        for (const p of [0, 1]) {
          close(validation.checked.ev[p], lab.ev[p], 1e-7);
          close(validation.checked.floorEV[p], lab.floorEV[p], 1e-7);
          assert.ok(validation.versus[p] >= riffle.floorEV[p] - 0.0001);
          assert.ok(validation.versus[p] <= config.pot - lab.floorEV[1 - p] + 0.0001);
        }
      }
    }
  }
});

test('Every order of street substitutions explains the fixed flop edge', () => {
  const { config, riffle, validation } = records.find(
    (r) => r.name === 'flop' && r.mode === 'fixed',
  );
  const { hybrids, streetEdges } = validation.attribution;
  assert.equal(hybrids.length, 8);
  for (const p of [0, 1]) close(hybrids[0][p], riffle.ev[p], 1e-5);
  assert.deepEqual(hybrids[7], validation.versus);
  const edges = hybrids.map(([x, y]: number[]) => (x + y - config.pot) / 2);
  for (const mask of [0, 2, 4, 6]) assert.ok(edges[mask + 1] < edges[mask]);
  const byStreet = [0, 0, 0];
  for (const first of [0, 1, 2])
    for (const second of [0, 1, 2]) {
      if (first === second) continue;
      let mask = 0;
      for (const street of [first, second, 3 - first - second]) {
        const before = edges[mask];
        mask |= 1 << street;
        byStreet[street] += (edges[mask] - before) / 6;
      }
      close(edges[mask], validation.edge, 1e-10);
    }
  for (const i of [0, 1, 2]) close(byStreet[i], streetEdges[i], 1e-10);
  close(
    byStreet.reduce((a, b) => a + b),
    validation.edge,
    1e-7,
  );
});
