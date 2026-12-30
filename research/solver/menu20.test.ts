import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const file = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const rows = (name: string) =>
  file(name + '.ndjson')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s));
const close = (x: number, y: number, tol = 1e-3) =>
  assert.ok(Math.abs(x - y) < tol, x + ' vs ' + y);
const pilot = rows('menu20-pilot');
const ablation = rows('menu20-ablation');
const compact = rows('menu20-compact');
const panel = rows('menu20');
const original = rows('stable18');
const holdout = file('menu20-games.json');
const games = JSON.parse(holdout);

test('Frozen menu games use six distinct new boards and six distinct menus', () => {
  assert.equal(
    createHash('sha256').update(holdout).digest('hex'),
    'ecb12db40ef0ce1805d0f9e04be5e75a54a104c989114d0a6789fd55696df83c',
  );
  assert.equal(games.length, 6);
  const seen = new Set(
    [...original, ...rows('unseen18'), ...rows('cross19')].map((r) => r.config.board),
  );
  const menuSet = new Set<string>();
  let flops = 0;
  for (const { id, config: c, iterations, budgetMs } of games) {
    assert.equal(c.board, games[id].config.board);
    assert.ok(!seen.has(c.board));
    seen.add(c.board);
    if (c.turn) flops++;
    const { betSizes, raiseSizes, maxRaises, turn, river } = c;
    menuSet.add(JSON.stringify({ betSizes, raiseSizes, maxRaises, turn, river }));
    assert.equal(iterations, c.turn ? 20 : 56);
    assert.equal(budgetMs, 4000);
  }
  assert.equal(menuSet.size, 6);
  assert.equal(flops, 3);
});

test('Full precision pilot varies only negative regret retention and isolates both streets', () => {
  assert.equal(pilot.length, 42);
  for (const id of [2, 7, 9]) {
    const controls = pilot.filter((r) => r.id === id && r.iterations === 56);
    assert.deepEqual(
      controls.map((r) => r.retentionRamp).sort((a, b) => a - b),
      [2, 4, 8, 12, 16, 24, 32, 48, 64, 96],
    );
    const prior = rows('match19').find(
      (r) => r.engine === 'riffle' && r.id === id && r.mode === 'fixed',
    );
    close(controls.find((r) => r.retentionRamp === 32).exploitability, prior.exploitability);
  }
  assert.equal(compact.length, 15);
  for (const id of [2, 7, 9]) {
    const sample = compact.filter((row) => row.id === id);
    assert.deepEqual(
      sample.map((row) => row.retentionRamp),
      [8, 12, 16, 24, 32],
    );
    for (const row of sample) {
      assert.equal(row.iterations, 56);
      close((256 - row.floorEV[0] - row.floorEV[1]) / 2, row.exploitability);
    }
  }
  assert.equal(ablation.length, 10);
  for (const r of ablation) {
    assert.equal(r.id, 7);
    close((256 - r.floorEV[0] - r.floorEV[1]) / 2, r.exploitability);
    if (r.turnRamp === r.riverRamp) {
      const x = pilot.find(
        (s) => s.id === 7 && s.iterations === 56 && s.retentionRamp === r.turnRamp,
      );
      close(x.exploitability, r.exploitability, 1e-6);
    }
  }
});

test('Matched controls and holdouts preserve action counts, scores and both limits', () => {
  assert.equal(panel.length, 27);
  for (const id of ['old2', 'old7', 'old9', '0', '1', '2', '3', '4', '5']) {
    const old = id.startsWith('old');
    const index = old ? Number(id.slice(3)) : Number(id);
    const game = old
      ? {
          config: original[2 * index].config,
          budgetMs: original[2 * index + 1].budget,
          iterations: 56,
        }
      : games[index];
    const sample = panel.filter((r) => r.id === id);
    assert.deepEqual(
      sample.map((r) => r.mode),
      ['uniform', 'fixed', 'timed'],
    );
    assert.notEqual(sample[1].nativeFirst, sample[2].nativeFirst);
    if (old) {
      const chosen = compact.find((r) => r.id === index && r.retentionRamp === 12);
      const priorPeer = rows('match19').find(
        (r) => r.id === index && r.mode === 'fixed' && r.engine === 'peer',
      );
      close(sample[1].native.exploitability, chosen.exploitability, 1e-6);
      close(sample[1].peer.exploitability, priorPeer.exploitability, 1e-6);
    }
    for (const r of sample) {
      assert.equal(r.version, '0.5.0');
      assert.equal(r.native.threads, 1);
      assert.equal(r.native.storage, 'compact');
      assert.deepEqual(r.actions, sample[0].actions);
      assert.deepEqual(r.native.decisions, sample[0].native.decisions);
      assert.deepEqual(r.native.hands, sample[0].native.hands);
      assert.equal(r.board, game.config.board);
      for (const values of [r.peer, r.native]) {
        assert.ok(values.setup <= values.clock && values.clock <= values.elapsed);
        close(values.ev[0] + values.ev[1], game.config.pot);
        close((game.config.pot - values.floorEV[0] - values.floorEV[1]) / 2, values.exploitability);
        if (r.mode === 'fixed') assert.equal(values.iterations, game.iterations);
        if (r.mode === 'timed') {
          assert.equal(r.budgetMs, game.budgetMs);
          assert.ok(values.clock >= r.budgetMs && values.iterations >= 1);
        }
      }
      if (r.mode === 'uniform') {
        assert.equal(r.native.iterations, 1);
        assert.equal(r.peer.iterations, 0);
        for (const seat of [0, 1])
          for (const metric of ['ev', 'floorEV'])
            close(r.native[metric][seat], r.peer[metric][seat]);
        close(r.native.exploitability, r.peer.exploitability);
      }
    }
  }
});
