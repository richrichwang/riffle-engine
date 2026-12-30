import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

type Sample = { arm: 'v18' | 'v19'; elapsed: number };
type Record = {
  i: number;
  mode: 'plain' | 'loaded';
  n: number;
  gap: number;
  policy: number;
  rows: number;
  cells: number;
  pot: number;
  decisions: number;
  samples: Sample[];
};

function archive(name: string): Record[] {
  return readFileSync(new URL(name + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
}

test('Cold rerun preserves every weighted 512-step reference and all paired timings', () => {
  const previous = archive('fresh18');
  const records = archive('cold19');
  assert.equal(records.length, 72);
  for (const mode of ['plain', 'loaded']) {
    const games = records.filter((x) => x.mode === mode);
    assert.equal(games.length, 36);
    assert.equal(new Set(games.map((x) => x.i)).size, 36);
    for (const [j, game] of games.entries()) {
      const ref = previous.find((x) => x.i === game.i && x.mode === mode);
      assert.ok(ref);
      assert.equal(game.n, 512);
      for (const key of ['cells', 'gap', 'policy', 'rows', 'pot', 'decisions'] as const)
        assert.equal(game[key], ref[key]);
      assert.equal(game.samples.length, 6);
      for (const [i, sample] of game.samples.entries()) {
        const first = (j + Math.floor(i / 2)) % 2;
        assert.equal(sample.arm, i % 2 === first ? 'v18' : 'v19');
        assert.ok(Number.isFinite(sample.elapsed) && sample.elapsed > 0);
      }
    }
  }
});
