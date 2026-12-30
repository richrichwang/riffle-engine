import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { solveFreshRiver } from './fresh17.js';
import { buildNative, solveFreshRiverNative } from './native.js';

const hasCompiler =
  process.platform !== 'win32' && spawnSync(process.env.CXX || 'c++', ['--version']).status === 0;

test(
  'Native cold entry matches all decisions of a fresh WASM solve without preprocessed hands',
  { skip: hasCompiler ? false : 'Optional C++17 build unavailable' },
  (t) => {
    const tmp = mkdtempSync(join(tmpdir(), 'riffle-fresh-'));
    t.after(() => rmSync(tmp, { recursive: true, force: true }));
    const binary = buildNative(join(tmp, 'solve'));
    const game = {
      board: 'Qs 8s 9h Qh As',
      oop: 'AA:0.5,KK,JJ,AKs:0.5,QJs,76s,KJo:0.25',
      ip: 'QQ,99,66,AQs,KQs:0.5,JTs:0.25,54s,KTo:0.5',
      stack: 250,
      pot: 100,
      betSizes: [
        [0.4, 0.75],
        [0.75, 1.5],
      ] as [number[], number[]],
      raiseSizes: [0.5, 1],
      maxRaises: 1,
    };
    for (const x of [
      game,
      {
        ...game,
        board: 'Ac 5s 4s 2s 3d',
        oop: '88+,AA:0,KQs:25%,A2s-A5s,5d6c,AA:0.75',
        ip: '77-99,AJs+,AA,AK,KQ+,KdQc:0.5',
        maxRaises: 2,
        iterations: 28,
      },
      {
        ...game,
        board: 'Ac Kc Qc Jc Tc',
        oop: 'random',
        ip: 'QhJh,7s2d',
        betSizes: [[], []] as [number[], number[]],
        raiseSizes: [],
        maxRaises: 0,
        iterations: 5,
      },
      {
        ...game,
        board: '2s 2h 2c 2d As',
        oop: 'TT-QQ,AK',
        ip: 'JJ+,ATo+',
        iterations: 3,
      },
    ]) {
      const { solution: ref } = solveFreshRiver(x, { timeBudgetMs: 10000 });
      const { solution: profile, opening, elapsedMs } = solveFreshRiverNative(x, { binary });
      assert.ok(elapsedMs > 0);
      assert.deepEqual(profile.hands, ref.hands);
      assert.equal(profile.iterations, ref.iterations);
      assert.equal(profile.policyIteration, ref.policyIteration);
      assert.equal(profile.exploitability, ref.exploitability);
      assert.deepEqual(profile.ev, ref.ev);
      assert.deepEqual(profile.floorEV, ref.floorEV);
      assert.deepEqual(opening, ref.strategy(ref.root));
      assert.equal(profile.decisions.length, ref.decisions.length);
      for (const [i, d] of ref.decisions.entries()) {
        const r = profile.decisions[i];
        assert.equal(r.player, d.player);
        assert.deepEqual(r.actions, d.actions);
        assert.deepEqual(r.rows, ref.strategy(d));
      }
    }
    for (const invalid of [
      { board: 'As As Js 9s 8s' },
      { oop: 'KK:2' },
      { oop: '7c6c', ip: '7c2c' },
      { oop: '8s8s' },
      { oop: 'QK' },
      { ip: 'random+' },
      { ip: 'KsKh,33,55', maxRaises: 100 },
      { stack: -5 },
      { raiseSizes: [NaN] },
      { iterations: 1 },
    ])
      assert.throws(() => solveFreshRiverNative({ ...game, ...invalid }, { binary }));
  },
);

test('Cold panel keeps all 36 weighted games per load, counts late results and uses fixed work', () => {
  const read = (name: string) =>
    readFileSync(new URL(name + '.ndjson', import.meta.url), 'utf8')
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s));
  const panel = read('small15').filter((r) => r.seed !== null);
  const native = read('fresh18');
  const wasm = read('fresh18wasm');
  assert.equal(panel.length, 36);
  assert.equal(native.length, panel.length * 2);
  assert.equal(wasm.length, native.length);
  for (const mode of ['plain', 'loaded']) {
    for (const [i, game] of panel.entries()) {
      const [a, b] = [native, wasm].map((rows) => {
        const matches = rows.filter((x) => x.mode === mode && x.i === game.i);
        assert.equal(matches.length, 1);
        return matches[0];
      });
      assert.equal(a.n, 512);
      assert.equal(a.cells, game.cells);
      assert.equal(a.pot, game.spot.pot);
      assert.ok(a.policy <= 512 && a.policy >= 2);
      assert.ok(Number.isFinite(a.gap) && a.gap >= -1e-9);
      for (const key of ['n', 'policy', 'gap', 'rows', 'cells', 'pot', 'decisions'])
        assert.equal(a[key], b[key]);
      assert.equal(a.samples.length, 3);
      assert.equal(a.before.length, 3);
      assert.deepEqual(
        b.samples.map((x: { arm: string }) => x.arm),
        i % 2 ? ['v18', 'v17'] : ['v17', 'v18'],
      );
      for (const s of [...a.before, ...a.samples, ...b.samples]) assert.ok(s.elapsed > 0);
      for (const s of b.samples) assert.ok(s.init > 0 && s.elapsed >= s.setup + s.training);
    }
  }
});
