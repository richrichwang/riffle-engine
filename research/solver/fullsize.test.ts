import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildNative, solveWideNative } from './native.js';

const hasCompiler =
  process.platform !== 'win32' && spawnSync(process.env.CXX || 'c++', ['--version']).status === 0;

const menu = { betSizes: [[0.5], [0.5]] as [number[], number[]], raiseSizes: [0.5], maxRaises: 1 };
const flop = {
  board: 'Js 7c 3h',
  oop: 'AA,KK,QQ,AKs,T9s,76s',
  ip: 'JJ,TT,99,AQs,KQs,98s',
  pot: 100,
  stack: 300,
  iterations: 3,
  ...menu,
  turn: menu,
  river: menu,
};

test(
  'The native storage limit is 2 GiB unless the caller names another',
  { skip: hasCompiler ? false : 'Optional C++17 build unavailable' },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'riffle-limit-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const binary = buildNative(join(dir, 'solve'));
    const solve = (memoryMiB?: number) => {
      // Durations and the process's peak memory differ between two runs of the same solve.
      const { setup, clock, elapsed, peakKiB, ...rest } = solveWideNative(flop, { binary, memoryMiB });
      return rest;
    };

    // The limit changes nothing about a solve it allows.
    const plain = solve();
    assert.ok(plain.trackedBytes > 3 * 1024 * 1024 && plain.trackedBytes < 512 * 1024 * 1024);
    assert.deepEqual(solve(2048), plain);
    assert.deepEqual(solve(8192), plain);
    const enough = Math.ceil(plain.trackedBytes / (1024 * 1024));
    assert.deepEqual(solve(enough), plain);

    // A limit below what the tree needs is refused, with a message that does not claim 2 GiB.
    const refused = (memoryMiB: number) => {
      try {
        solveWideNative(flop, { binary, memoryMiB });
      } catch (error) {
        return String((error as { stderr?: string }).stderr);
      }
      return 'solved';
    };
    assert.match(refused(1), /Tree exceeds the requested native storage limit/);
    assert.match(refused(Math.floor(plain.trackedBytes / (1024 * 1024)) - 1), /requested native storage limit/);

    for (const bad of [0, -1, 1.5, 1048577, Number.NaN])
      assert.throws(() => solveWideNative(flop, { binary, memoryMiB: bad }), RangeError);

    // The solver itself rejects anything that is not --memory-mib=N after a wide mode.
    const direct = (...args: string[]) => spawnSync(binary, args, { input: '', encoding: 'utf8' });
    for (const option of ['--memory-mib=', '--memory-mib=0', '--memory-mib=12x', '--memory-mib=99999999', '--memory=5', '5'])
      assert.match(direct('--wide', option).stderr, /Invalid --memory-mib|Unknown option after a wide mode/, option);
    assert.throws(() => execFileSync(binary, ['--wide', '--memory-mib=64', 'extra'], { input: '', stdio: 'pipe' }));
  },
);
