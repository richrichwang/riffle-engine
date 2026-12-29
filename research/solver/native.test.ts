import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toSpot } from './lab.js';
import { buildNative, solveRiverBatchNative } from './native.js';
import type { RiverResult, SolveOptions } from './river.js';
import { solveRiverWasm } from './wasm.js';

function fixture(
  board = 'Ks 7h 7d 4c 2s',
  oop = 'AA:25%,AKs,88,KQs:0.7,Ts9h',
  ip = 'KK,KQ,88:40%,JTs,Ts9h',
) {
  return toSpot({
    board,
    oop,
    ip,
    iterations: 100,
    pot: 81,
    stack: 250,
    betSizes: [[0.25, 0.5, 1, 2], [0.67]],
    raiseSizes: [0.33, 0.75],
    maxRaises: 2,
  });
}

function compare(actual: RiverResult, ref: RiverResult) {
  assert.deepEqual(actual.root, ref.root);
  assert.deepEqual(actual.hands, ref.hands);
  assert.deepEqual(actual.ev, ref.ev);
  assert.deepEqual(actual.floorEV, ref.floorEV);
  assert.equal(actual.exploitability, ref.exploitability);
  assert.equal(actual.iterations, ref.iterations);
  assert.deepEqual(actual.averageExponents, ref.averageExponents);
  for (const node of actual.decisions)
    assert.deepEqual(actual.strategy(node), ref.strategy(ref.decisions[node.id]));
}

test('Native validates options, ranges and jobs before executing a binary', () => {
  const spot = fixture();
  const binary = 'unused';
  assert.deepEqual(solveRiverBatchNative([], 1, { binary }), []);
  for (const threads of [-1, 0, 1.5, 65, NaN])
    assert.throws(() => solveRiverBatchNative([spot], 1, { binary, threads }), /threads/);
  assert.throws(() => solveRiverBatchNative([spot], 0, { binary }), /Iterations/);
  assert.throws(() => solveRiverBatchNative([spot], 1, { binary, checkEvery: 0 }), /checkEvery/);
  assert.throws(
    () => solveRiverBatchNative([spot], 1, { binary, recencyBudget: 1 }),
    /recencyBudget/,
  );
  assert.throws(
    () => solveRiverBatchNative([spot], 1, { binary, targetExploitability: NaN }),
    /targetExploitability/,
  );
  assert.throws(
    () => solveRiverBatchNative([spot, { ...spot, board: [1, 1, 2, 3, 4] }], 1, { binary }),
    /distinct/,
  );
});

const hasCompiler =
  process.platform !== 'win32' && spawnSync(process.env.CXX || 'c++', ['--version']).status === 0;

test(
  'Native 1/4-thread batches reproduce every WASM row, including adaptive stopping',
  { skip: hasCompiler ? false : 'Optional native build requires GCC or Clang on Linux or macOS' },
  (t) => {
    const tmp = mkdtempSync(join(tmpdir(), 'riffle-native-'));
    t.after(() => rmSync(tmp, { recursive: true, force: true }));
    const binary = buildNative(join(tmp, 'river'));
    const uneven = fixture();
    uneven.ranges[0].reverse();
    uneven.ranges[0][0].hand.reverse();
    uneven.ranges[1][1].weight = 0;
    uneven.addWagers = [{ line: ['check'], total: 123 }];
    const tied = fixture('Ac Kc Qc Jc Tc', 'AsAd,9d8d,7s2d', '9d8d');
    tied.betSizes = [[], []];
    const spots = [uneven, tied, fixture('As 3h 8s 9c 2d'), fixture(), uneven, tied];
    const cases: SolveOptions[] = [
      {},
      { averaging: 'cubic' },
      { averaging: 'recent' },
      { averaging: 'balanced' },
      { averaging: 'accelerated' },
      { averaging: 'accelerated', targetExploitability: 0, checkEvery: 3 },
      { averaging: 'adaptive' },
      { averaging: 'adaptive', targetExploitability: 0.1, recencyBudget: 0.01, checkEvery: 3 },
      { averaging: 'adaptive', targetExploitability: 0, checkEvery: 4 },
    ];
    for (const settings of cases) {
      const references = spots.map((spot) => solveRiverWasm(spot, 31, settings));
      for (const threads of [1, 4]) {
        const runs = solveRiverBatchNative(spots, 31, { binary, threads, ...settings });
        assert.equal(runs.length, spots.length);
        runs.forEach((result, i) => compare(result, references[i]));
      }
    }
    const wide = fixture('Ad 9h 3s 8h 4c', 'random', 'random');
    wide.betSizes = [[1], [0.5]];
    wide.maxRaises = 0;
    const [run] = solveRiverBatchNative([wide], 5, { binary, threads: 4 });
    compare(run, solveRiverWasm(wide, 5));
    const row = run.strategy(run.root)[0];
    row[0] = -1;
    assert.ok(run.strategy(run.root)[0][0] >= 0);
    assert.notEqual(spawnSync(binary, [], { input: Buffer.alloc(8) }).status, 0);
  },
);
