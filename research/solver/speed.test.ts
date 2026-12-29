import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardId } from '../../shared/analyzer.js';
import { Matchups, validateSpot, type Hand, type RiverSpot } from './river.js';

const ids = (s: string) => s.split(' ').map(cardId);
const combo = (s: string) => ids(s) as Hand;

test('both showdown sweeps exclude ties, shared cards and stale scratch values', () => {
  // All ties on the first board. The second board mixes ties, one-card
  // blockers and combinations that beat or lose to the entire other range.
  const hands: [Hand[], Hand[]] = [
    ['As Ah', 'Qs Jh', '2s 3s', '2d 3d', '7s 6c', '5s 4d'].map(combo),
    ['Jh Qs', 'As Ad', '3s 3h', '7s 7d', 'Qh Js'].map(combo),
  ];
  const buffer = new Float64Array(8).fill(-100);
  for (const board of ['Ac Kc Qc Jc Tc', 'Kh Kd 9s 8h 4c']) {
    const match = new Matchups(ids(board), hands);
    for (const player of [0, 1] as const) {
      const reach = Float64Array.from(hands[1 - player], (_, i) => (i % 4) / 8);
      for (const weights of [reach, reach.slice().reverse(), new Float64Array(reach.length)]) {
        const fast = match.showdown(player, weights, buffer);
        assert.equal(fast, buffer);
        assert.deepEqual(fast.slice(0, hands[player].length), match.showdownSlow(player, weights));
        assert.equal(buffer[7], -100);
      }
    }
  }
});

test('the shared validator requires the requested street and enforces board blockers', () => {
  const turn: RiverSpot = {
    board: ids('Kh Kd 9s 8h'),
    ranges: [[{ hand: combo('As Ah'), weight: 1 }], [{ hand: combo('3s 3d'), weight: 1 }]],
    pot: 30,
    stack: 90,
    betSizes: [[1], [1]],
    raiseSizes: [],
    maxRaises: 0,
  };
  validateSpot(turn, 1, 4);
  assert.throws(() => validateSpot(turn, 1), /five distinct/);
  assert.throws(
    () => validateSpot({ ...turn, board: ids('Kh Kd 9s 8h 2d') }, 1, 4),
    /four distinct/,
  );
  assert.throws(
    () => validateSpot({ ...turn, board: ids('Kh Kd 9s As') }, 1, 4),
    /outside the board/,
  );
});
