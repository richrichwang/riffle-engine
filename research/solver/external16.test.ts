import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardName } from '../../shared/analyzer.js';
import { compareExternal, type Game, type Profile } from './external16.js';
import { solveWideTurn, solveWideFlop } from './wide.js';

const config: Game = {
  board: '2s 7c 9h Js Kc',
  pot: 100,
  stack: 100,
  oop: 'AsAd,3s4s',
  ip: 'QcQd',
  betSizes: [[1], []],
  raiseSizes: [],
  maxRaises: 0,
};
const input: Profile = {
  format: 'riffle-full-policy-1',
  source: 'enumeration check',
  game: config,
  nodes: [
    {
      board: config.board,
      player: 0,
      line: [],
      actions: ['check', 'bet 100'],
      rows: [
        ['4s3s', 0.5, 0.5],
        ['AdAs', 0, 1],
      ],
    },
    {
      board: config.board,
      player: 1,
      line: ['bet 100'],
      actions: ['fold', 'call'],
      rows: [['QdQc', 0.5, 0.5]],
    },
  ],
};
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-5, a + ' vs ' + b);
test('The external reader accepts reversed cards and arbitrary row order with exact seat-swapped EV', () => {
  const row = compareExternal(config, input, 2000);
  close(row.external.ev[0], 75);
  close(row.external.floorEV[0], 75);
  close(row.external.ev[1], 25);
  close(row.external.floorEV[1], 25);
  close(row.external.exploitability, 0);
  close(row.edge, 0);
});
test('Missing, duplicate, extra, incompatible and invalid policy data is rejected', () => {
  const fail = (edit: (profile: Profile) => void) => {
    const p = structuredClone(input);
    edit(p);
    assert.throws(() => compareExternal(config, p, 1));
  };
  fail((p) => p.game.stack++);
  fail((p) => p.nodes.pop());
  fail((p) => p.nodes.push(p.nodes[0]));
  fail((p) => p.nodes.push({ ...p.nodes[1], line: ['check'] }));
  fail((p) => p.nodes[0].rows.pop());
  fail((p) => (p.nodes[0].rows[0][0] = 'AsAd'));
  fail((p) => (p.nodes[0].rows[0][0] = 'AsAh'));
  fail((p) => (p.nodes[0].rows[0][1] = NaN));
  fail((p) => (p.nodes[0].rows[0][1] = 0.499));
  fail((p) => (p.nodes[0].player = 1));
  fail((p) => (p.nodes[0].actions[1] = 'bet 99'));
  fail((p) => (p.nodes[0].line = ['fold']));
  fail((p) => (p.nodes[0].board = '2s 7c 9h Js Kh'));
  const other = { ...config, rake: 0.01 };
  assert.throws(() => compareExternal(other, { ...input, game: other }, 1), /no-rake/);
});
test('Physical turn and flop profiles reproduce self-play and all best-response floors', () => {
  const off: Game['river'] = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 };
  const river: Game['river'] = { ...off, betSizes: [[0.7], []] };
  for (const flop of [false, true]) {
    // On flops, confine bets to the starting street to keep the test compact.
    const game = flop
      ? { ...config, board: '2s 7s 9s', turn: off, river: off }
      : { ...config, board: '2s 7s 9s Jh', river };
    const solved = flop
      ? solveWideFlop({ ...game, turn: off, iterations: 3 })
      : solveWideTurn({ ...game, iterations: 3 });
    const profile: Profile = { format: 'riffle-full-policy-1', game, source: 'self', nodes: [] };
    solved.versus(({ actions, hands, player, board, line }) => {
      const path = [...line];
      if (board.length === 5 && !flop) path.splice(2, 0, cardName(board[4]));
      const decision = solved.inspect(path);
      assert.equal(decision.rows.length, hands.length);
      profile.nodes.push({
        board: board.map(cardName).join(' '),
        line: [...line],
        player,
        actions: [...actions],
        rows: decision.rows.map(({ hand, mix }) => [hand.map(cardName).join(''), ...mix]),
      });
      return null;
    });
    const result = compareExternal(game, profile, 3);
    close(result.edge, 0);
    close(result.riffle.exploitability, result.external.exploitability);
    for (const p of [0, 1]) {
      close(result.riffle.ev[p], result.external.ev[p]);
      close(result.riffle.floorEV[p], result.external.floorEV[p]);
    }
    if (!flop) {
      assert.ok(result.decisions > 50);
      profile.nodes.pop();
      assert.throws(() => compareExternal(game, profile, 3), /Missing decision/);
    }
  }
});

test('Published comparison archives agree on their game, coverage, replay and exploitability', () => {
  const load = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
  const compact = load('external16-edge.json');
  const packed = load('external16-edge-packed.json');
  assert.equal(packed.averaging, 'packedPredictive');
  assert.equal(packed.trainingBytes, compact.trainingBytes);
  const predictive = load('external16-edge-predictive.json');
  const reference = load('external16-v16.json');
  const longer = load('external16-v16-220.json');
  assert.deepEqual(reference.config, load('external16.json'));
  assert.deepEqual(longer.config, reference.config);
  assert.deepEqual(longer.hands, reference.hands);
  assert.deepEqual(Object.keys(longer.root).sort(), Object.keys(reference.root).sort());
  assert.equal(longer.iterations, 220);
  assert.ok(reference.exploitability > reference.config.pot / 1000);
  assert.ok(longer.exploitability < longer.config.pot / 1000);
  for (const ev of [105.11, 105.115]) {
    assert.ok(longer.floorEV[0] <= ev && longer.config.pot - longer.floorEV[1] >= ev);
  }
  assert.equal(reference.iterations, 150);
  assert.deepEqual(reference.hands, [273, 416]);
  assert.equal(Object.keys(reference.root).length, 273);
  for (const key of ['board', 'pot', 'stack', 'oop', 'ip', 'lines', 'tree', 'hands'])
    assert.deepEqual(compact[key], predictive[key]);
  for (const row of [compact, predictive, packed]) {
    for (const field of ['board', 'pot', 'stack', 'oop', 'ip', 'lines', 'tree', 'hands'])
      assert.deepEqual(row[field], compact[field]);
    assert.deepEqual(row.hands, [498, 322]);
    assert.equal(row.iterations, 60);
    assert.equal(row.lines.length, 5);
    close(row.exploitability, row.replay.exploitability);
  }
  for (const row of [compact, predictive, packed, reference, longer]) {
    const pot = row.config?.pot ?? row.pot;
    assert.equal(row.runoutsTrained, 2352);
    assert.equal(row.runoutsEvaluated, 2352);
    close(row.ev[0] + row.ev[1], pot);
    close(pot - row.floorEV[0] - row.floorEV[1], 2 * row.exploitability);
  }
});
