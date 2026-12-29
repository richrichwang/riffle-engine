import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { solveConfig } from './headless.js';
import { evaluateArena } from './arena.js';
import { solveRiverPortfolio } from './portfolio.js';
import { toSpot } from './lab.js';
import { solveRiverWasm } from './wasm.js';

function data(file: string) {
  return readFileSync(new URL(file + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row));
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8);
test('Reproduce both seats of every v1.3 river comparison and validate budget and coverage', () => {
  const original = data('river12-large-fixed').slice(1);
  const fresh = data('river13-fixed').slice(1);
  for (const name of ['fixed', 'time', 'replay']) {
    const [header, ...rows] = data('river13-' + name);
    const timed = name === 'time',
      legacy = name === 'replay';
    assert.equal(header.seed, legacy ? 2183421 : 133749013);
    assert.deepEqual(header.names, ['refined', 'stable', 'f32', 'f64', 'numpy']);
    assert.equal(rows.length, timed ? 72 : legacy ? 12 : 24);
    for (const [k, r] of rows.entries()) {
      const ref = legacy ? original[k] : fresh[k % 24];
      assert.deepEqual(
        [r.board, r.name, r.deals, r.tree],
        [ref.board, ref.name, ref.deals, ref.tree],
      );
      assert.equal(r.round, 1 + Math.floor(k / 24));
      assert.deepEqual(
        r.scores.map((x: { name: string }) => x.name),
        header.names,
      );
      for (const [i, v] of r.scores.entries()) {
        if (timed) assert.ok(v.clockMs >= 500 && v.iterations >= 1);
        else assert.equal(v.iterations, legacy ? 1000 : 500);
        assert.ok(v.ms >= v.clockMs && v.error < 1e-5);
        near(v.gap, (100 - v.floorEV[0] - v.floorEV[1]) / 2);
        for (const [j, edge] of v.edges.entries()) {
          near(edge, -r.scores[j].edges[i]);
          near(edge, (v.seats[j][0] + v.seats[j][1] - 100) / 2);
        }
      }
      if (legacy) near(r.scores[0].edges[2], ref.scores[1].edges[2]);
    }
  }
  assert.equal(new Set(fresh.map((g) => g.board)).size, 24);
  for (const r of data('river13-diagnose')) {
    near(fresh[r.i].scores[1].edges[4], r.scores[0].edge);
    for (const s of r.scores)
      near(
        Object.values(s.attributionBp).reduce<number>((sum, x) => sum + Number(x), 0),
        s.edge * 100,
      );
  }
  const extra = data('portfolio13');
  assert.equal(extra.length, 18);
  assert.equal(new Set([...fresh, ...original, ...extra].map((g) => g.board)).size, 54);
  for (const r of extra)
    for (const k of [0, 1])
      near(
        r.scores[0].floorEV[k],
        Math.max(...r.portfolio.candidates.map((c: { floorEV: number[] }) => c.floorEV[k])),
      );
});
test('Portfolio charges both solves and matches each seat against an independent replay', () => {
  const config = {
    board: 'Ac 7h 8c 6c 4h',
    pot: 100,
    stack: 125,
    oop: '77+,AQs:0.3,KQs,QJs',
    ip: '44+,AKo,T9s,KTs:0.7',
    betSizes: [
      [0.25, 0.75, 1.25],
      [0.5, 1],
    ] as [number[], number[]],
    maxRaises: 1,
    raiseSizes: [1],
    iterations: 55,
  };
  const g = toSpot(config);
  const mix = solveRiverPortfolio(g, 55);
  assert.equal(mix.iterations, 110);
  assert.deepEqual(solveConfig({ ...config, portfolio: true }).ev, mix.ev);
  assert.throws(() => solveConfig({ ...config, portfolio: true, averaging: 'refined' }));
  assert.throws(() => solveConfig({ ...config, portfolio: true, ensemble: true }));
  const src = (['refined', 'stable'] as const).map((averaging) =>
    solveRiverWasm(g, 55, { averaging }),
  );
  const { profiles, matrix } = evaluateArena(mix, [
    { name: 'selected', strategy: mix.strategy },
    ...src.map((x, i) => ({ name: 'source' + i, strategy: x.strategy })),
  ]);
  for (const p of [0, 1]) {
    near(mix.floorEV[p], profiles[0].floorEV[p]);
    for (const source of src) assert.ok(mix.floorEV[p] >= source.floorEV[p] - 1e-8);
    const w = mix.portfolio.stableWeight[p];
    for (const j of [1, 2])
      near(matrix[0][j].ev[p], (1 - w) * matrix[1][j].ev[p] + w * matrix[2][j].ev[p]);
  }
});
