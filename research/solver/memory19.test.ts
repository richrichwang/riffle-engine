import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cardName } from '../../shared/analyzer.js';
import { solveWideFlop, type WideFlopConfig } from './wide.js';

test('Released, unvisited turns expand in physical hand order across every ordered river', () => {
  const check: WideFlopConfig['turn'] = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 };
  const config: WideFlopConfig = {
    ...check,
    turn: check,
    river: { ...check, betSizes: [[0.5, 1], [0.5]] },
    board: 'Ah 9h 6h',
    oop: 'JJ,AKs:0.5',
    ip: 'JJ,TT:0.25',
    pot: 100,
    stack: 200,
    backend: 'wasm',
    smallSums: true,
    iterations: 3,
  };
  const aliased = solveWideFlop(config);
  aliased.releaseWorkspace();
  assert.equal(aliased.workspaceBytes, 0);
  const direct = solveWideFlop({ ...config, suitIsomorphism: false });
  assert.equal(direct.representatives, 2352);
  assert.ok(aliased.representatives < direct.representatives);
  let seen = 0;
  // Visit high cards and suit aliases first. Cold expansion must restore
  // the source turn before the river, including both suit permutations.
  for (let t = 51; t >= 0; t--) {
    if (aliased.board.includes(t)) continue;
    for (let r = 51; r >= 0; r--) {
      if (t === r || aliased.board.includes(r)) continue;
      const path = ['check', 'check', cardName(t), 'check', 'check', cardName(r)];
      assert.deepEqual(aliased.inspect(path), direct.inspect(path));
      assert.deepEqual(aliased.inspect([...path, 'check']), direct.inspect([...path, 'check']));
      ++seen;
    }
  }
  assert.equal(seen, 2352);
  const replay = aliased.replay();
  assert.ok(Math.abs(replay.exploitability - aliased.exploitability) < 1e-6);
  assert.deepEqual(
    aliased.replay(() => null),
    replay,
  );
  assert.deepEqual(
    aliased.versus(() => null),
    direct.versus(() => null),
  );
});

function records(file: string) {
  return readFileSync(new URL(file + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
}
test('Three balanced trials match every v1.8 policy sum, EV and gap in the memory panel', () => {
  const panel = records('stable16').filter((row) => row.mode === 'fixed');
  const data = records('memory19');
  const versions = ['1.8.0', '1.9.0', 'peer'];
  assert.equal(data.length, 3 * versions.length * panel.length);
  for (const { name, config } of panel) {
    const game = data.filter((row) => row.name === name);
    const baseline = game[0];
    assert.match(baseline.policySha256, /^[a-f0-9]{64}$/);
    assert.match(baseline.pathSha256, /^[a-f0-9]{64}$/);
    for (let trial = 1; trial <= 3; trial++) {
      const block = game.filter((row) => row.trial === trial);
      assert.deepEqual(
        block.map((row) => row.version),
        versions.map((_, i) => versions[(trial + i - 1) % versions.length]),
      );
      for (const row of block) {
        assert.equal(row.board, config.board);
        assert.equal(row.steps, 3);
        assert.equal(row.cpu, baseline.cpu);
        assert.equal(row.node, baseline.node);
        assert.equal(row.representatives, baseline.representatives);
        assert.ok(Number.isFinite(row.gap) && row.gap >= 0);
        assert.ok(Number.isFinite(row.ev) && row.elapsedMs > 0);
        const stages = ['base', 'ready', 'solved', 'scored', 'returned', 'held'];
        if (row.version !== 'peer') {
          for (const key of [
            'ev',
            'gap',
            'trainingBytes',
            'policyBytes',
            'bytes',
            'riverPolicyBytes',
            'policySha256',
            'pathSha256',
          ])
            assert.equal(row[key], baseline[key], name + ' ' + key);
          stages.push('inspected', 'released', 'detached');
        }
        let previous = 0;
        for (const stage of stages) {
          const readings = row.phases[stage];
          assert.equal(readings.length, 4);
          assert.ok(readings.every((n: number) => Number.isFinite(n) && n >= 0));
          assert.ok(readings[0] >= previous && readings[1] > 0);
          previous = readings[0];
        }
      }
    }
  }
});
