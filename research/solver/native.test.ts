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
  assert.equal(actual.policyIteration, ref.policyIteration);
  assert.deepEqual(actual.averageExponents, ref.averageExponents);
  for (const node of actual.decisions)
    assert.deepEqual(actual.strategy(node), ref.strategy(ref.decisions[node.id]));
}

test('Native validates options, ranges and jobs before executing a binary', () => {
  const spot = fixture();
  const binary = 'unused';
  assert.deepEqual(solveRiverBatchNative([], 1, { binary }), []);
  for (const threads of [-1, 0, 1.5, 257, NaN])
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
      { averaging: 'refined' },
      { averaging: 'stable' },
      { averaging: 'predictive' },
      { averaging: 'tapered' },
      { averaging: 'tapered', targetExploitability: 0, checkEvery: 3 },
      { averaging: 'predictive', targetExploitability: 0, checkEvery: 3 },
      { averaging: 'stable', targetExploitability: 0, checkEvery: 3 },
      { averaging: 'refined', targetExploitability: 0, checkEvery: 3 },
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
    const unstable = fixture(
      'Ks 7c 3c Ah 4c',
      '77+,A8s+,A2s:0.5,A3s:0.5,A4s,A5s,K9s+,QTs+,JTs,T9s,98s:0.5,87s:0.5,AJo+,KQo,ATo:0.5,KJo:0.5',
      '44+,A8s+,A5s,A4s,K9s+,Q9s+,J9s+,T8s+,98s,87s,76s,65s,AJo+,KQo,AA:0.25,KK:0.25,AKs:0.25,AKo:0.5,44:0.5',
    );
    const bets = [0.25, 0.75, 1.25];
    Object.assign(unstable, {
      pot: 100,
      stack: 125,
      betSizes: [bets, bets],
      raiseSizes: [1],
      maxRaises: 1,
    });
    const mixed = [
      fixture('6c 6d 6h 2c Qs', 'AA,QQ,AKs,87s,T9s,76s', 'KK,QQ,JJ,KJs,98s,A7s'),
      unstable,
      fixture('Ks 7h 7d 4c 2s', 'AA,QQ,AKs,87s,T9s,76s', 'KK,QQ,JJ,KJs,98s,A7s'),
    ];
    for (const spot of [mixed[0], mixed[2]])
      Object.assign(spot, {
        pot: 100,
        stack: 200,
        betSizes: [
          [0.5, 1],
          [0.5, 1],
        ],
        raiseSizes: [1],
        maxRaises: 1,
      });
    const jobs = solveRiverBatchNative(mixed, 500, { binary, threads: 1, averaging: 'tapered' });
    for (const [i, g] of jobs.entries())
      compare(g, solveRiverWasm(mixed[i], 500, { averaging: 'tapered' }));
    assert.deepEqual(jobs[2].averageExponents, [7, 6]);
    assert.equal(jobs[0].policyIteration, 256);
    const [predicted] = solveRiverBatchNative([unstable], 390, { binary, averaging: 'predictive' });
    compare(predicted, solveRiverWasm(unstable, 390, { averaging: 'predictive' }));
    const [stable] = solveRiverBatchNative([unstable], 390, { binary, averaging: 'stable' });
    compare(stable, solveRiverWasm(unstable, 390, { averaging: 'stable' }));
    const [guarded] = solveRiverBatchNative([unstable], 2000, { binary, averaging: 'refined' });
    compare(guarded, solveRiverWasm(unstable, 2000, { averaging: 'refined' }));
    assert.equal(guarded.policyIteration, 1024);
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
