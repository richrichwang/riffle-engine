import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cardId, cardName } from '../../shared/analyzer.js';
import { rangeFromText } from './ranges.js';

const file = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const read = (name: string) =>
  file(name + '.ndjson')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s));
const games = JSON.parse(file('open19-games.json'));
const peer = read('open19-peer');
const controls = read('open19-profile');
const threaded = read('open19-threaded');
const close = (x: number, y: number, tolerance = 0.002) =>
  assert.ok(Math.abs(x - y) < tolerance, String(x) + ' vs ' + String(y));

test('OpenSolver fixtures preserve the existing wide-range flop and change one factor on the rainbow flop', () => {
  const prior = JSON.parse(file('external16-edge-packed.json'));
  const [legacy, rainbow, turn] = games;
  for (const key of ['board', 'pot', 'stack', 'lines', 'oop', 'ip']) {
    assert.deepEqual(legacy[key], prior[key]);
  }
  assert.deepEqual(rainbow, { ...legacy, board: 'Ac Td 4h', id: 'rainbow' });
  assert.equal(turn.lines.length, 20);
  assert.equal(turn.board, 'Qs 8d 7s 2h');
  assert.equal(turn.oop, legacy.oop);
  assert.equal(turn.ip, legacy.ip);
});

test('OpenSolver logs record all trials, both responses and the requested stopping condition', () => {
  assert.equal(peer.length, 15);
  assert.equal(controls.length, 8);
  assert.equal(threaded.length, 3);
  for (const r of threaded) {
    assert.equal(r.variant, 'threads4');
    const single = peer.find((s) => s.mode === 'fixed' && s.id === r.id);
    assert.deepEqual(r.nodeCount, single.nodeCount);
    assert.equal(r.binarySha256, single.binarySha256);
  }
  for (const g of games) {
    const cases = peer.filter((r) => r.id === g.id);
    assert.deepEqual(cases.map((r) => r.mode + r.trial).sort(), [
      'fixed1',
      'fixed2',
      'timed1',
      'timed2',
      'uniform1',
    ]);
    assert.ok(
      cases.every((r) => r.variant === 'default' && r.binarySha256 === peer[0].binarySha256),
    );
    for (const r of cases) assert.deepEqual(r.nodeCount, cases[0].nodeCount);
  }
  for (const r of [...peer, ...controls, ...threaded]) {
    const turn = r.id === 'turn';
    assert.equal(r.upstream, '91580f6b6b0b536d4e92b95d886576ac9a35b680');
    assert.equal(r.version, 'OpenSolver 0.1.0');
    assert.ok(r.clockMs > r.setupMs && r.scoredMs > r.clockMs - 0.501);
    assert.ok(r.peakKiB > 0 && r.iterations > 0);
    if (r.mode === 'timed') {
      assert.equal(r.budgetMs, turn ? 1000 : 12000);
      assert.ok(r.clockMs >= r.budgetMs - 0.501);
    } else {
      assert.equal(r.budgetMs, null);
      assert.equal(r.iterations, r.mode === 'uniform' ? 1 : 60);
    }
    close(r.ev[0] + r.ev[1], 60);
    close((r.bestResponse[0] + r.bestResponse[1] - 60) / 2, r.exploitability);
    close(
      Number(r.report.find((s: string) => s.startsWith('Exploitable for: ')).split(': ')[1]),
      r.exploitability,
    );
    for (const p of [0, 1]) assert.ok(r.bestResponse[p] >= r.ev[p] - 0.001);
  }
});

test('OpenSolver node counts reconcile with the cumulative wager menus and exact suit reductions', () => {
  for (const r of [...peer, ...controls, ...threaded]) {
    const reduced = r.id === 'edge' && r.variant !== 'expanded';
    const fromTurn = r.id === 'turn';
    const turns = fromTurn ? 1 : reduced ? 36 : 49;
    // The two unseen suits are interchangeable on Qs 8d 7s. After a turn
    // in one of them, 13 of the 36 representatives have 48 distinct rivers.
    const rivers = fromTurn ? 48 : reduced ? 13 * 48 + 23 * 35 : 49 * 48;
    const counts = r.nodeCount.map((s: string) => Number(s.trim().split(/\s+/).at(-1)));
    // H_DEC, V_DEC, SPLIT, END and ROOT are each followed by 3 street counts.
    assert.equal(counts.length, 21);
    assert.equal(counts[1] + counts[5], fromTurn ? 0 : 6);
    assert.equal(counts[2] + counts[6], turns * (fromTurn ? 10 : 15));
    assert.equal(counts[3] + counts[7], rivers * (fromTurn ? 59 : 24));
    assert.equal(counts[9], fromTurn ? 0 : 5);
    assert.equal(counts[10], turns * (fromTurn ? 9 : 10));
    assert.equal(counts[15], rivers * (fromTurn ? 91 : 18));
    assert.equal(counts[20], counts[0] + counts[4] + counts[8] + counts[12] + 1);
  }
  for (const variant of ['default', 'expanded', 'nofast', 'novec']) {
    const rows = controls.filter((r) => r.variant === variant);
    assert.deepEqual(
      rows.map((r) => r.trial),
      [1, 2],
    );
    for (const r of rows) {
      assert.equal(r.id, 'edge');
      assert.equal(r.mode, 'fixed');
      assert.equal(r.exploitability, rows[0].exploitability);
    }
  }
});

test('OpenSolver root hands agree combo by combo with Riffle, and the first average is uniform', () => {
  const audits = read('open19-audit');
  assert.deepEqual(
    audits.map((r) => r.id),
    ['edge', 'rainbow', 'turn'],
  );
  for (const [i, r] of audits.entries()) {
    const g = games[i];
    const board = g.board.split(' ').map(cardId);
    const first = peer.find((row) => row.id === r.id && row.mode === 'uniform');
    assert.equal(r.menus, board.length === 3 ? 45 : 69);
    assert.equal(r.beforeTraining.length, 5);
    for (const line of r.beforeTraining) assert.ok(first.report.includes(line));
    for (const [seat, text] of [g.oop, g.ip].entries()) {
      const hands = rangeFromText(text, board)
        .map(({ hand, weight }) => {
          assert.equal(weight, 1);
          return hand.map(cardName).sort().join('');
        })
        .sort();
      assert.equal(hands.length, r.hands[seat]);
      assert.equal(
        createHash('sha256').update(hands.join(',')).digest('hex'),
        r.sortedHandsSha256[seat],
      );
    }
  }
});
