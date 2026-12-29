import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardId } from '../../shared/analyzer.js';
import { rangeFromText } from './river.js';
import { solveTurn, type TurnSpot, type TurnOptions } from './turn.js';

function spot(board: string, oop: string, ip: string): TurnSpot {
  const cards = board.split(' ').map(cardId);
  return {
    board: cards,
    ranges: [rangeFromText(oop, cards), rangeFromText(ip, cards)],
    pot: 60,
    stack: 150,
    betSizes: [[0.25], [0.25]],
    raiseSizes: [1],
    maxRaises: 0,
    river: {
      betSizes: [
        [0.5, 1.5],
        [0.5, 1.5],
      ],
      raiseSizes: [1],
      maxRaises: 1,
    },
  };
}
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-8, x + ' vs ' + y);

test('one turn update gives correct seat-specific floors against a best response', () => {
  const game = spot('2c 7d 9h Js', 'AsAh', 'KsKh');
  game.pot = game.stack = 100;
  game.betSizes = [[1], []];
  game.river = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 };
  // Uniform jam or check. AA wins on 42 of 44 rivers. KK folds to the
  // jam and must check back otherwise. Against uniform KK, AA always jams.
  for (const schedule of ['classic', 'warm'] as const) {
    const result = solveTurn(game, 1, { schedule });
    const share = 42 / 44;
    near(result.floorEV[0], (100 * share + 100) / 2);
    near(result.floorEV[1], 100 - (100 + 300 * share - 100) / 2);
    near(100 - result.floorEV[0] - result.floorEV[1], 2 * result.exploitability);
  }
});
test('turn warm schedule improves the diagnostic case without changing the classic default', () => {
  const game = spot('7d Kh As Th', 'AA,KTs,66', 'AKs,JJ,65s');
  const original = solveTurn(game, 100);
  const warm = solveTurn(game, 100, { schedule: 'warm' });
  const classic = solveTurn(game, 100, { schedule: 'classic' });
  assert.deepEqual(original.floorEV, classic.floorEV);
  assert.ok(original.exploitability > 0.4 && original.exploitability < 0.44);
  assert.ok(warm.exploitability < 0.5 * original.exploitability);
  assert.equal(warm.decisionCount, original.decisionCount);
  for (const x of [original, warm]) {
    near(60 - x.floorEV[0] - x.floorEV[1], 2 * x.exploitability);
    for (const p of [0, 1]) assert.ok(x.floorEV[p] <= x.ev[p] + 1e-8);
  }
});
test('turn schedule honors checkpoints and invalid settings fail before training', () => {
  const game = spot('7d Kh As Th', 'AA:50%,KTs', 'AKs,JJ:75%');
  const early = solveTurn(game, 40, {
    schedule: 'warm',
    targetExploitability: 1000,
    checkEvery: 9,
  });
  assert.equal(early.iterations, 9);
  const forced = solveTurn(game, 9, { schedule: 'warm' });
  assert.deepEqual(early.floorEV, forced.floorEV);
  assert.deepEqual(early.ev, forced.ev);
  assert.throws(
    () => solveTurn(game, 1, { schedule: 'other' } as unknown as TurnOptions),
    /schedule/,
  );
});
