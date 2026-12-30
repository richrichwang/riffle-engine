import assert from 'node:assert/strict';
import test from 'node:test';
import { cardId } from '../../shared/analyzer.js';
import { rangeFromText } from './river.js';
import { solveTurn } from './turn.js';
import { solveWideTurn, type WideTurnConfig } from './wide.js';

const config: WideTurnConfig = {
  board: 'Ks 9d 3c 2h',
  oop: 'JJ:25%,AKs',
  ip: 'QJs:75%,TT',
  betSizes: [[0.25, 0.75], [0.5]],
  raiseSizes: [0.5, 1],
  maxRaises: 2,
  river: { betSizes: [[0.5], [0.5, 1]], raiseSizes: [0.5], maxRaises: 1 },
  pot: 200,
  stack: 500,
  iterations: 3,
  averaging: 'cubic',
};

function close(a: number, b: number, tol = 1e-5) {
  assert.ok(Math.abs(a - b) < tol, a + ' differs from ' + b);
}

test('wide turn agrees with classic on weighted, capped multi-raise play', () => {
  const board = config.board.split(' ').map(cardId);
  const dense = solveTurn(
    {
      ...config,
      board,
      ranges: [rangeFromText(config.oop, board), rangeFromText(config.ip, board)],
    },
    config.iterations,
  );
  for (const backend of ['wasm', 'typescript'] as const) {
    const game = solveWideTurn({ ...config, backend });
    assert.equal(game.backend, backend);
    assert.equal(game.iterations, config.iterations);
    assert.equal(game.runoutsTrained, 48);
    assert.equal(game.runoutsEvaluated, 48);
    assert.equal(game.representatives, 48);
    close(game.ev[0], dense.ev[0], 1e-4);
    close(game.floorEV[0], dense.floorEV[0], 1e-4);
    close(game.floorEV[1], dense.floorEV[1], 1e-4);
    close(game.exploitability, dense.exploitability, 1e-4);
    assert.deepEqual(game.inspect(['bet 50']).actions, [
      'fold',
      'call',
      'raise to 200',
      'raise to 350',
    ]);
    assert.deepEqual(game.inspect(['bet 50', 'raise to 200', 'raise to 500']).actions, [
      'fold',
      'call',
    ]);
    const river = game.inspect(['bet 50', 'raise to 200', 'call', 'Jc']);
    assert.deepEqual(river.actions, ['check', 'bet 300']);
    assert.ok(
      river.rows.length > 0 && river.rows.every(({ hand }) => !hand.includes(cardId('Jc'))),
    );
    assert.throws(() => game.inspect(['check', 'check', '2h']), /Blocked/);
  }
});

test('wide turn restores suit aliases and scores every physical river after export', () => {
  const game = solveWideTurn({ ...config, board: 'Ks 9s 3d 2d', backend: 'wasm' });
  assert.ok(game.representatives < 48);
  const replay = game.replay();
  close(replay.ev[0], game.ev[0]);
  close(replay.exploitability, game.exploitability);
  const seen = new Set<number>();
  const result = game.versus(({ board }) => {
    if (board.length === 5) seen.add(board[4]);
    return null;
  });
  assert.equal(seen.size, 48);
  close(result[0], game.ev[0]);
  close(result[1], game.ev[1]);
});

test('wide turn validates board length and only stops after a full iteration', () => {
  assert.throws(() => solveWideTurn({ ...config, board: 'Ks 9d 3c' }), /four/);
  assert.throws(() => solveWideTurn({ ...config, board: 'Ks 9d 3c 2d 4s' }), /four/);
  assert.throws(() => solveWideTurn({ ...config, timeBudgetMs: 0 }), /timeBudgetMs/);
  const game = solveWideTurn({ ...config, timeBudgetMs: 0.001 });
  assert.equal(game.iterations, 1);
  assert.equal(game.runoutsTrained, 48);
  close(game.replay().exploitability, game.exploitability);
});

test('wide turn selects compact averaging for split sizes and raises', () => {
  const game = solveWideTurn({ ...config, averaging: undefined });
  assert.equal(game.averaging, 'compact');
  assert.equal(game.prediction, 0);
  assert.equal(game.retentionRamp, 32);
  assert.equal(game.negativeRetention, 0.95);
  close(game.replay().exploitability, game.exploitability);
});
