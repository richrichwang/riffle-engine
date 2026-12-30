// Verify the compact reconstruction against explicit accumulation of EVERY
// action in a temporary native build using the identical forecast encoding.
import { readFileSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { solveWideNative } from '../research/solver/native.ts';
import assert from 'node:assert/strict';

const release = process.argv[2];
assert.ok(release);
const dir = mkdtempSync(join(tmpdir(), 'riffle-sums-'));
try {
  mkdirSync(join(dir, 'wasm'));
  for (const f of ['native.cpp', 'nativeSimd.hpp', 'fresh18.hpp', 'wasm/river.cpp'])
    copyFileSync('research/solver/' + f, join(dir, f));
  let source = readFileSync('research/solver/wideNative.hpp', 'utf8');
  for (const [a, b] of [
    ['cols[street][p] += 2 * a - 1;', 'cols[street][p] += 2 * a;'],
    [
      'if (code)\n        write16(code + i, next);',
      'if (code) { write16(code + i, next); put(sums + w + i, avg * (get(sums + w + i) + get(own + i) * y)); }',
    ],
    ['if (!code || j + 1 < a)', ''],
    ['if (!rules.compact) return;', 'return;'],
    ['(training ? src : r + (a - 1) * w)', 'src'],
    ['(d->packed ? a - 1 : 2 * a)', '(d->packed ? a : 2 * a)'],
  ]) {
    assert.ok(source.includes(a), a);
    source = source.replace(a, b);
  }
  writeFileSync(join(dir, 'wideNative.hpp'), source);
  const comparator = join(dir, 'reference');
  execFileSync(process.env.CXX || 'c++', [
    '-std=c++17',
    '-O3',
    '-ffp-contract=off',
    '-pthread',
    '-fopenmp',
    '-march=native',
    join(dir, 'native.cpp'),
    '-o',
    comparator,
  ]);
  const bet = { betSizes: [[0.5], [0.5]], raiseSizes: [], maxRaises: 0 };
  const line = (a, b) => ['check', 'check', a, 'check', 'check', b];
  const flop = {
    ...bet,
    board: 'Js 7c 3h',
    oop: 'AsAd,Ts9s,7d7s:25%,KhQh,6d6c',
    ip: 'KcKd,JcTc,Ah4h,9d8d:50%,AsAd:25%,AsKh',
    pot: 100,
    stack: 300,
    openingPrior: 'uniform',
    turn: bet,
    river: { betSizes: [[0.25, 1], [0.5]], raiseSizes: [0.5], maxRaises: 1 },
    isomorphism: false,
    inspect: [
      [],
      line('9h', '2s'),
      line('2s', '9h'),
      [...line('9h', '2s'), 'bet 25', 'raise to 100'],
      ['bet 50', 'call', '2s', 'bet 100', 'call', '9h'],
    ],
  };
  for (const iterations of [1, 2, 3, 10, 32]) {
    const config = { ...flop, iterations };
    const compact = solveWideNative(config, { binary: release });
    const explicit = solveWideNative(config, { binary: comparator });
    const full = solveWideNative({ ...config, storage: 'float32' }, { binary: release });
    const scores = (x) => [...x.ev, ...x.floorEV, x.exploitability];
    const err = Math.max(...scores(explicit).map((v, i) => Math.abs(v - scores(compact)[i])));
    console.log(
      JSON.stringify({
        iterations,
        compact: scores(compact),
        explicit: scores(explicit),
        float32: scores(full),
        err,
      }),
    );
    assert.ok(err < 0.001);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
