import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { cardName } from '../../shared/analyzer.js';

function records(stem: string) {
  return readFileSync(new URL(stem + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row));
}
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-4, x + ' vs ' + y);
const games = records('unseen16');

test('Six additional boards match the seed, remain separate from the preview and balance order', () => {
  let state = 16160231;
  const signature = (board: string) => board.split(' ').slice(0, 3).sort().join(' ');
  const used = new Set(records('wide16').map((x) => signature(x.config.board)));
  assert.equal(games.length, 12);
  for (let i = 0; i < 6; i++) {
    const deck = Array.from({ length: 52 }, (_, k) => cardName(k));
    const cards = [];
    for (let j = 0; j < 5; j++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      cards.push(deck.splice(Math.floor((state / 2 ** 32) * deck.length), 1)[0]);
    }
    const group = games.filter((g) => g.i === i);
    const board = cards.slice(0, i < 3 ? 3 : 4).join(' ');
    assert.ok(!used.has(signature(board)));
    used.add(signature(board));
    assert.deepEqual(
      group.map((g) => g.trial),
      ['fixed', 'timed'],
    );
    assert.deepEqual(group[0].config, group[1].config);
    assert.deepEqual(group[0].order, i % 2 ? ['riffle', 'peer'] : ['peer', 'riffle']);
    assert.deepEqual(group[1].order, group[0].order.slice().reverse());
    for (const key of [
      'deals',
      'policies',
      'decisions',
      'nonAllInRaises',
      'rows',
      'probabilities',
      'actionBranches',
    ]) {
      assert.deepEqual(group[0].replay[key], group[1].replay[key]);
    }
    for (const g of group) {
      assert.equal(g.seed, 16160231);
      assert.equal(g.config.board, board);
      assert.equal(g.config.pot, 256);
      assert.equal(g.config.stack, i < 3 ? 320 : i === 5 ? 1024 : 768);
      assert.equal(g.peerVersion, '0.5.0');
      assert.equal(g.riffle.runoutsTrained, i < 3 ? 2352 : 48);
      assert.equal(g.riffle.averaging, i < 3 ? 'packedPredictive' : 'compact');
      assert.equal(g.riffle.trainingBytes, 2 * g.riffle.policyBytes);
      assert.equal(g.budgetMs, g.trial === 'timed' ? 4000 : undefined);
      for (const p of [g.peer, g.riffle]) {
        assert.ok(p.setup > 0 && p.clock > p.setup && p.elapsed >= p.clock);
        if (g.trial === 'fixed') assert.equal(p.iterations, i < 3 ? 20 : 56);
        else assert.ok(p.clock >= g.budgetMs && p.iterations >= 1);
      }
    }
  }
});
test('Both-seat replay on every new game covers all streets and reproduces scores', () => {
  for (const { riffle: r, peer: p, replay: s, config: c } of games) {
    assert.equal(s.decisions.length, c.turn ? 3 : 2);
    assert.ok(s.nonAllInRaises.every((v: number) => v > 0));
    assert.equal(
      s.policies,
      s.decisions.reduce((a: number, b: number) => a + b, 0),
    );
    assert.ok(s.deals > 0 && s.rows > s.policies && s.probabilities >= 2 * s.rows);
    for (const player of [r, p]) {
      near(player.ev[0] + player.ev[1], c.pot);
      assert.ok(player.exploitability >= 0);
    }
    near(r.exploitability, (c.pot - r.floorEV[0] - r.floorEV[1]) / 2);
    near(s.self.exploitability, r.exploitability);
    for (const k of [0, 1]) {
      near(s.self.ev[k], r.ev[k]);
      near(s.self.floorEV[k], r.floorEV[k]);
      assert.ok(s.versus[k] >= r.floorEV[k] - 1e-4);
    }
    near(s.edge, (s.versus[0] + s.versus[1] - c.pot) / 2);
    assert.ok(s.edge >= -r.exploitability - 1e-4 && s.edge <= p.exploitability + 1e-4);
  }
});
