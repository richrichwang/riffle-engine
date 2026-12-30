import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const text = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const data = (name: string) =>
  text(name + '20.ndjson')
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x));

test('Executable and both fixture sets match the freeze used by the benchmark', () => {
  for (const line of text('freeze20.sha256').trim().split('\n')) {
    const [hash, path] = line.split('  ');
    if (path === 'riffle-2.0-linux-test-binary') {
      for (const row of data('blind')) assert.equal(row.executableSha256.riffle, hash);
    } else if (path.endsWith('-games.json')) {
      // Git may convert line endings when checking out on Windows.
      assert.equal(
        createHash('sha256')
          .update(text('../../' + path).replaceAll('\r\n', '\n'))
          .digest('hex'),
        hash,
      );
    }
  }
});

test('Control games and scaling repeats contain balanced samples and reproducible fixed policies', () => {
  const rematch = data('rematch');
  assert.equal(rematch.length, 42);
  for (const id of ['edge', 'rainbow', 'turn']) {
    const fixed = rematch.filter((r) => r.id === id && r.mode === 'fixed' && r.engine === 'Riffle');
    assert.equal(fixed.length, 3);
    assert.equal(new Set(fixed.map((r) => r.exploitability)).size, 1);
    for (const n of [1, 4])
      for (const mode of ['fixed', 'timed']) {
        const rows = rematch.filter((r) => r.id === id && r.mode === mode && r.threads === n);
        for (const name of ['OpenSolver', 'Riffle']) {
          const group = rows.filter((r) => r.engine === name);
          assert.equal(group.length, n === 1 ? 1 : 2);
          for (const r of group) {
            assert.ok(r.peakKiB > 0 && r.clock > r.setup);
            if (mode === 'fixed') assert.equal(r.iterations, 60);
            else assert.ok(r.clock >= r.budgetMs);
          }
        }
      }
  }
  const fixed = data('blind').filter((r) => r.mode === 'fixed');
  const repeats = data('scaling');
  assert.equal(repeats.length, 24);
  for (const r of fixed) {
    const others = repeats.filter((x) => x.id === r.id && x.threads === r.threads);
    assert.deepEqual(others.map((x) => x.trial).sort(), [2, 3]);
    for (const x of others) {
      assert.deepEqual(x.executableSha256, r.executableSha256);
      assert.deepEqual(x.riffle.floorEV, r.riffle.floorEV);
      assert.equal(x.open.iterations, x.riffle.iterations);
    }
  }
});

test('Reconstructed river totals agree with the explicit-sums build and cross-play replay', () => {
  const panel = data('sums');
  assert.deepEqual(
    panel.map((r) => r.iterations),
    [1, 2, 3, 10, 32],
  );
  for (const r of panel)
    for (const [i, v] of r.compact.entries()) {
      assert.ok(Math.abs(v - r.explicit[i]) < 0.001);
    }
  const pairs = data('cross');
  assert.equal(pairs.length, 4);
  for (const p of pairs) {
    assert.ok(Math.abs(p.edge - (p.versus[0] + p.versus[1] - p.config.pot) / 2) < 1e-9);
    for (const which of ['native', 'peer']) {
      assert.ok(Math.abs(p.replay[which].exploitability - p[which].exploitability) < 0.001);
    }
  }
});
