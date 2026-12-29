import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardId } from '../../shared/analyzer.js';
import { solveTurn } from './turn.js';

test('the best responder must decide before learning which river card lands', () => {
  // One update starts both seats uniform. AA can check or jam for 100.
  // KK can only check back, or can fold or call facing the jam.
  const { ev, exploitability } = solveTurn(
    {
      board: ['2c', '7d', '9h', 'Js'].map(cardId),
      ranges: [
        [{ hand: [cardId('As'), cardId('Ah')], weight: 1 }],
        [{ hand: [cardId('Ks'), cardId('Kh')], weight: 1 }],
      ],
      pot: 100,
      stack: 100,
      betSizes: [[1], []],
      raiseSizes: [],
      maxRaises: 0,
      river: { betSizes: [[], []], raiseSizes: [], maxRaises: 0 },
    },
    1,
  );

  // Only the two remaining kings win for KK. Giving it prior knowledge
  // of those rivers lets it call selectively and inflates the reported gap.
  const win = 42 / 44;
  const check = win * 100;
  const jam = (100 + (300 * win - 100)) / 2;
  const oopResponse = Math.max(check, jam);
  const ipResponse = (100 - check + Math.max(0, 300 * (1 - win) - 100)) / 2;
  assert.ok(Math.abs(ev[0] - (check + jam) / 2) < 1e-9);
  assert.ok(Math.abs(exploitability - (oopResponse + ipResponse - 100) / 2) < 1e-9);
});
