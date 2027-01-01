import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildNative, solveWideNative } from './native.js';

const hasCompiler =
  process.platform !== 'win32' && spawnSync(process.env.CXX || 'c++', ['--version']).status === 0;

// On this turn tree the opponent stops reaching every showdown of one river
// subtree while a fold in it stays reachable. Builds without AVX2 gather
// such a subtree into one batch; a batch of folds alone used to read a row
// that was never set and the process died. The expected numbers are those
// of the solver before batching was added, which evaluates terminals singly.
const spot = {
  board: '6d Jd 8h Ah',
  oop: 'AA,KK,QQ:0.25,JJ,TT,99,88,77,66,55,44,AKs,AQs,AJs,ATs,A9s,A8s,A2s,KQs,QJs,JTs,J9s,T9s:0.5,T8s,98s:0.25,76s,65s:0.75,AKo,AQo:0.75,AJo:0.5,KQo:0.5',
  ip: 'AA,KK,QQ,JJ,TT,99,88,77,66,55,AKs,AQs,AJs,ATs,A9s,A8s,A5s,A3s:0.75,A2s,KQs,KJs,QJs,QTs,Q9s,JTs,T9s,98s,65s,54s:0.75,AKo,AQo:0.5,AJo:0.5,ATo,KQo:0.25,KJo:0.75',
  pot: 768,
  stack: 1920,
  betSizes: [[0.5], [0.25, 1]],
  raiseSizes: [0.75, 1],
  maxRaises: 1,
  river: { betSizes: [[0.5], [0.25, 0.75, 1]], raiseSizes: [0.5], maxRaises: 2 },
  iterations: 48,
};

test(
  'A river batch of folds without a showdown',
  { skip: hasCompiler ? false : 'Optional C++17 build unavailable' },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'riffle-foldbatch-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const binary = buildNative(join(dir, 'solve'));
    let first: ReturnType<typeof solveWideNative> | undefined;
    // Only Linux builds carry OpenMP.
    for (const threads of process.platform === 'linux' ? [1, 2] : [1]) {
      const result = solveWideNative(spot as Parameters<typeof solveWideNative>[0], {
        binary,
        threads,
      });
      assert.equal(result.iterations, 48);
      // Linux builds reproduce the earlier solver to the last printed digit
      // here. Other compilers follow a slightly different rounding path.
      const close = (x: number, y: number) => assert.ok(Math.abs(x - y) <= 0.05, x + ' vs ' + y);
      close(result.ev[0], 354.338370136);
      close(result.ev[1], 413.661629864);
      close(result.floorEV[0], 349.504910951);
      close(result.floorEV[1], 409.316583027);
      close(result.exploitability, 4.58925301099);
      assert.ok(Math.abs(result.ev[0] + result.ev[1] - 768) <= 1e-6);
      first ??= result;
      assert.deepEqual(result.ev, first.ev);
      assert.equal(result.exploitability, first.exploitability);
    }
  },
);
