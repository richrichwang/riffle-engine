import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildNative, solveWideNative, type NativeWideSpot } from './native.js';

const hasCompiler =
  process.platform !== 'win32' && spawnSync(process.env.CXX || 'c++', ['--version']).status === 0;
const skip = hasCompiler ? false : 'Optional C++17 build unavailable';

let dir = '';
let binary = '';
before(() => {
  if (!hasCompiler) return;
  dir = mkdtempSync(join(tmpdir(), 'riffle-compact16-'));
  binary = buildNative(join(dir, 'solve'));
});
after(() => dir && rmSync(dir, { recursive: true, force: true }));

const narrow = { betSizes: [[0.5], [0.5]] as [number[], number[]], raiseSizes: [], maxRaises: 0 };
const flop = {
  board: 'Js 7c 3h',
  oop: 'AA,KK,QQ,AKs,T9s,76s',
  ip: 'JJ,TT,99,AQs,KQs,98s',
  pot: 100,
  stack: 300,
  ...narrow,
  turn: narrow,
  river: narrow,
};
// Two sizes and a raise, so river decisions have two, three and four actions.
const broad = {
  betSizes: [[0.5, 1], [0.5, 1]] as [number[], number[]],
  raiseSizes: [0.5],
  maxRaises: 2,
};
const turn = {
  board: 'Js 7c 3h 9h',
  oop: 'TT+,AJs+,KQs,T8s,76s,A5s,KJo',
  ip: '99+,ATs+,QJs,T9s,98s,AKo',
  pot: 100,
  stack: 600,
  ...broad,
  river: broad,
};
type Storage = NonNullable<NativeWideSpot['storage']>;
const solve = (spot: object, storage: Storage, iterations: number, options: object = {}) => {
  const { setup, clock, elapsed, peakKiB, ...rest } = solveWideNative(
    { ...spot, storage, iterations } as NativeWideSpot,
    { binary, ...options },
  );
  return rest;
};

test('compact16 cuts river storage and solves the same game', { skip }, () => {
  for (const [spot, iterations, most] of [
    [flop, 200, 0.6],
    [turn, 300, 0.6],
  ] as const) {
    const wide = solve(spot, 'compact', iterations);
    const half = solve(spot, 'compact16', iterations);
    assert.equal(half.storage, 'compact16');
    assert.ok(half.strategyBytes < most * wide.strategyBytes, `${half.strategyBytes / wide.strategyBytes}`);
    assert.ok(half.trackedBytes < wide.trackedBytes);
    // Two solutions of one game: each seat's bracket holds the other's value.
    for (const p of [0, 1])
      assert.ok(Math.abs(wide.ev[p] - half.ev[p]) <= wide.exploitability + half.exploitability + 0.002);
    assert.ok(half.exploitability > 0 && half.exploitability < 1.25 * wide.exploitability + 0.002);
    for (const { rows, actions } of half.policies)
      for (const [, ...weights] of rows) {
        assert.equal(weights.length, actions.length);
        assert.ok(weights.every((x) => x >= 0 && x <= 1));
        assert.ok(Math.abs(weights.reduce((a, b) => a + b) - 1) < 1e-9);
      }
  }
});

test('compact16 repeats exactly and does not depend on the worker count', { skip }, () => {
  const first = solve(turn, 'compact16', 40);
  assert.deepEqual(solve(turn, 'compact16', 40), first);
  if (process.platform !== 'linux') return; // workers need OpenMP
  const board = solve(flop, 'compact16', 20);
  const { threads, trackedBytes, ...many } = solve(flop, 'compact16', 20, { threads: 3 });
  const { threads: one, trackedBytes: less, ...single } = board;
  assert.deepEqual([threads, one], [3, 1]);
  assert.deepEqual(many, single);
});

// Rounding to nearest loses every change under half a unit, and a long solve
// makes only small changes: it stalled at about three times the float error.
test('compact16 keeps improving on a long solve', { skip }, () => {
  const wide = solve(turn, 'compact', 1500);
  const half = solve(turn, 'compact16', 1500);
  assert.ok(half.exploitability < 1.6 * wide.exploitability, `${half.exploitability} ${wide.exploitability}`);
});

// After a few updates the two solves have not drifted apart yet, so this sees
// the rebuilt averages themselves. By update 64 even compact and float32 differ
// by 0.02 to 0.03 a hand here.
test('compact16 rebuilds the same averages as the other storage', { skip }, () => {
  const inspect = [
    [],
    ['check', 'check', '2c'],
    ['check', 'check', '2c', 'check'],
    ['check', 'check', '2c', 'bet 50'],
  ];
  const wide = solve({ ...turn, inspect }, 'compact', 4);
  const half = solve({ ...turn, inspect }, 'compact16', 4);
  for (const [k, { rows, actions }] of half.policies.entries()) {
    assert.deepEqual(actions, wide.policies[k].actions);
    let gap = 0;
    for (const [i, [hand, ...weights]] of rows.entries()) {
      assert.equal(hand, wide.policies[k].rows[i][0]);
      gap += Math.max(...weights.map((x, j) => Math.abs(x - (wide.policies[k].rows[i][j + 1] as number))));
    }
    assert.ok(gap / rows.length < 0.003, `${inspect[k]}: ${gap / rows.length}`);
  }
});

test('compact16 fits a tree the default storage is refused for', { skip }, () => {
  const wide = solve(flop, 'compact', 2), half = solve(flop, 'compact16', 2);
  const memoryMiB = Math.ceil(half.trackedBytes / 2 ** 20);
  assert.ok(memoryMiB * 2 ** 20 < wide.trackedBytes);
  assert.throws(() => solve(flop, 'compact', 2, { memoryMiB }), /storage limit/);
  assert.deepEqual(solve(flop, 'compact16', 2, { memoryMiB }), half);
  assert.throws(() => solve(flop, 'compact8' as Storage, 2), /Invalid storage mode/);
});
