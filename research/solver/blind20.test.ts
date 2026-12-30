import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { cardId, cardName } from '../../shared/analyzer.js';
import { rangeFromText } from './ranges.js';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const lines = (file: string) =>
  read(file)
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row));
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

test('The unseen OpenSolver panel reproduces its pre-run fixture hash and hand maps', () => {
  const source = read('blind20-games.json');
  assert.equal(hash(source), '83e0981def549a9c789b6fc11c9c1abdfa345ddd93eade9960956d3330a85cdd');
  const gs = JSON.parse(source);
  const audit = lines('blind20-audit.ndjson');
  assert.equal(gs.length, 6);
  assert.equal(audit.length, 6);
  for (const [index, g] of gs.entries()) {
    const board = g.board.split(' ').map(cardId);
    assert.equal(board.length, index < 3 ? 3 : 4);
    assert.equal(new Set(board).size, board.length);
    const a = audit[index];
    assert.equal(a.id, g.id);
    assert.ok(a.maxAbsDelta < 0.002);
    assert.equal(
      a.menus,
      a.decisions.reduce((x: number, y: number) => x + y, 0),
    );
    const perSeat = [g.oop, g.ip].map((text) => rangeFromText(text, board));
    assert.deepEqual(
      a.hands,
      perSeat.map((items) => items.length),
    );
    // Mirror Python's sorted, space-delimited JSON for the exact quarter weights.
    const rows = perSeat.map((hands) =>
      hands
        .map(({ hand, weight }) => {
          const key = hand.map(cardName).sort().join('');
          return '"' + key + '": ' + (weight === 1 ? '1.0' : String(weight));
        })
        .sort(),
    );
    assert.equal(a.weightDigest, hash('[{' + rows.map((x) => x.join(', ')).join('}, {') + '}]'));
    for (const seat of [0, 1]) {
      assert.ok(Math.abs(a.riffleEV[seat] - a.peerEV[seat]) < 0.002);
      assert.ok(Math.abs(a.riffleFloor[seat] - a.peerFloor[seat]) < 0.002);
    }
  }
});

test('All six unseen games retain every one- and four-core comparison', () => {
  const games = JSON.parse(read('blind20-games.json'));
  const data = lines('blind20.ndjson');
  assert.equal(data.length, 24);
  const target = read('freeze20.sha256')
    .split('\n')
    .find((x) => x.endsWith('riffle-2.0-linux-test-binary'));
  assert.ok(target);
  assert.equal(data[0].executableSha256.riffle, target.split(' ')[0]);
  for (const n of [1, 4])
    for (const mode of ['fixed', 'timed']) {
      const subset = data.filter((r) => r.threads === n && r.mode === mode);
      assert.equal(subset.length, 6);
      assert.equal(subset.filter((r) => r.order[0] === 'riffle').length, 3);
      for (const [index, g] of games.entries()) {
        const item = subset.find((r) => r.id === g.id);
        assert.ok(item);
        assert.equal(item.cpus.length, n);
        assert.equal(new Set(item.cpus).size, n);
        assert.deepEqual(item.executableSha256, data[0].executableSha256);
        assert.equal(item.riffle.storage, 'compact');
        assert.equal(item.openSolverCommit, '91580f6b6b0b536d4e92b95d886576ac9a35b680');
        for (const e of [item.open, item.riffle]) {
          assert.ok(e.clock >= e.setup && e.clock <= e.elapsed + 0.002 && e.peakKiB > 0);
          assert.ok(Math.abs(e.ev[0] + e.ev[1] - g.pot) < 0.002);
          assert.ok(Math.abs((g.pot - e.floorEV[0] - e.floorEV[1]) / 2 - e.exploitability) < 0.002);
          if (mode === 'fixed') assert.equal(e.iterations, index < 3 ? 32 : 48);
          else {
            assert.equal(item.budgetMs, index < 3 ? 3000 : 1000);
            assert.ok(e.clock + 0.005 >= item.budgetMs);
          }
        }
      }
    }
});
