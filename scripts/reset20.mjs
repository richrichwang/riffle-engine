// Test one averaging idea in an isolated copy. The release never loads this code.
// Source of the hypothesis: https://github.com/b-inary/postflop-solver#features
import { readFileSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { solveWideNative } from '../research/solver/native.ts';
import assert from 'node:assert/strict';

const release = process.argv[2];
assert.ok(release, 'supply a local binary from buildNative');
const game = JSON.parse(readFileSync('research/solver/open19-games.json')).find(
  (x) => x.id === 'turn',
);
const dir = mkdtempSync(join(tmpdir(), 'riffle-averaging-'));
try {
  mkdirSync(join(dir, 'wasm'));
  for (const f of ['native.cpp', 'fresh18.hpp', 'nativeSimd.hpp', 'wasm/river.cpp'])
    copyFileSync('research/solver/' + f, join(dir, f));
  const src = readFileSync('research/solver/wideNative.hpp', 'utf8');
  const rule = 'avg = std::pow(double(t) / (t + 1), gamma);';
  assert.ok(src.includes(rule));
  // Riffle scales the entire history AFTER adding the current action. Apply
  // the discount for zero-based index t in advance, including a reset after
  // 1, 4, 16 and 64 updates. Never score an empty accumulator at a boundary.
  const variant = src.replace(
    rule,
    `int start = 1;
    while (start <= t / 4) start *= 4;
    int age = t - start;
    avg = std::pow(double(age) / (age + 1), gamma);`,
  );
  writeFileSync(join(dir, 'wideNative.hpp'), variant);
  const experimental = join(dir, 'trial');
  execFileSync(process.env.CXX || 'c++', [
    '-std=c++17',
    '-O3',
    '-ffp-contract=off',
    '-pthread',
    '-fopenmp',
    '-march=native',
    join(dir, 'native.cpp'),
    '-o',
    experimental,
  ]);
  for (const iterations of [32, 60, 65, 80, 120]) {
    for (const [label, averagePower, binary] of [
      ['default', 4, release],
      ['cubic', 3, release],
      ['restart', 3, experimental],
    ]) {
      const r = solveWideNative(
        { ...game, iterations, budgetMs: 0, averagePower, inspect: [] },
        { binary },
      );
      assert.equal(r.iterations, iterations);
      console.log(
        JSON.stringify({
          label,
          iterations,
          board: game.board,
          exploitability: r.exploitability,
          floorEV: r.floorEV,
        }),
      );
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
