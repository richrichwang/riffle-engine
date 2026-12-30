// Reuse the three earlier flop control trees. Compares thread scaling, not solver strength.
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir, availableParallelism } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { buildNative, solveWideNative } from '../research/solver/native.ts';
const dir = mkdtempSync(join(tmpdir(), 'riffle-test-'));
try {
  const binary = buildNative(join(dir, 'engine'));
  const games = JSON.parse(
    readFileSync(new URL('../research/solver/parallel21-games.json', import.meta.url), 'utf8'),
  ).slice(0, 3);
  const counts = [...new Set([1, Math.min(4, availableParallelism()), Math.min(256, availableParallelism())])];
  const expected = new Map();
  for (let rep = 0; rep < counts.length; rep++) {
    for (const [i, g] of games.entries()) {
      for (let j = 0; j < counts.length; j++) {
        const threads = counts[(rep + i + j) % counts.length];
        const result = solveWideNative({ ...g, budgetMs: 0 }, { binary, threads });
        const { ev, floorEV, iterations, exploitability, clock, peakKiB } = result;
        assert.equal(threads, result.threads);
        assert.equal(iterations, g.iterations);
        const checks = { ev, floorEV, exploitability };
        if (!expected.has(g.id)) expected.set(g.id, checks);
        assert.deepEqual(checks, expected.get(g.id));
        console.log(JSON.stringify({ id:g.id, rep, threads, clock, peakKiB, iterations, ...checks }));
      }
    }
  }
} finally {
  rmSync(dir, { recursive:true, force:true });
}
