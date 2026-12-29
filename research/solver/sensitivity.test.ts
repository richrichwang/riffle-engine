import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardId } from '../../shared/analyzer.js';
import { solveRiver, type Hand, type WeightedHand } from './river.js';
import { atShare, probeRiver, regions, robustPolicy, scorePolicy } from './sensitivity.js';

function combo(cards: string): WeightedHand {
  const [a, b] = cards.split(' ').map(cardId);
  return { hand: [a, b], weight: 1 };
}

// Pin the two policies so both the action likelihoods and payoffs are known.
const game = solveRiver(
  {
    board: '2c 7d 9h Js Kc'.split(' ').map(cardId),
    ranges: [['As Ah', 'Qd Qc', '3h 3s'].map(combo), ['Qd Td', '4h 3h', 'As Qd'].map(combo)],
    pot: 100,
    stack: 200,
    betSizes: [[0.5], []],
    raiseSizes: [1],
    maxRaises: 1,
  },
  1,
);
game.strategy = (node) => {
  if (node === game.root) return game.hands[0].map(() => [0.5, 0.5]);
  if (node.actions.length === 1) return game.hands[1].map(() => [1]); // check back
  if (node.player === 0) return game.hands[0].map(() => [0.75, 0.25]); // facing shove
  return [
    [0, 0, 1],
    [0.75, 0, 0.25],
    [0, 0, 1],
  ]; // shove nuts always, air 25%
};
const air = (h: Hand) => h.includes(cardId('3h'));
const facing = probeRiver(game, ['bet 50', 'raise to 200'], air);
const [p] = facing.probes;
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-9, `${x} vs ${y}`);

test('blockers and line frequencies condition the read, with EV measured from this decision', () => {
  assert.deepEqual(facing.excluded, game.hands[0].slice(1)); // QQ blocks both non-bluffs, 33 blocks air
  assert.deepEqual(p.hand, game.hands[0][0]); // AA removes As Qd
  near(p.lineProbability, (0.5 * (1 + 0.25)) / 2);
  near(p.share, 0.25 / 1.25);
  assert.deepEqual(p.low, [0, -150]); // 50 chips already paid
  assert.deepEqual(p.high, [0, 350]);
  const [root] = probeRiver(game, [], air).probes;
  assert.deepEqual(root.low, [0, -87.5]); // bet loses 50 on a fold or 200 on a call
  assert.deepEqual(root.high, [100, 84.375]); // 75% immediate folds, 25% bluff shoves
});

test('a 150 call into 350 breaks even at 30% bluffs and admits an exact minimax mix', () => {
  assert.deepEqual(regions(p), [
    { from: 0, to: 0.3, action: 'fold' },
    { from: 0.3, to: 1, action: 'call' },
  ]);
  // Calling loses 50 at 20% bluffs. Folding costs 100 at 50% bluffs.
  const result = robustPolicy(p, [0.2, 0.5]);
  near(result.mix[1], 2 / 3);
  near(result.worstLoss, 100 / 3);
  near(result.baselineLoss, 100 / 3);
  near(scorePolicy(p, p.strategy, [0.2, 0.5]).worstLoss, 75);
});

test('an intersection below the best action does not split the middle region', () => {
  const three = {
    ...p,
    actions: ['fold', 'call', 'raise'],
    strategy: [1, 0, 0],
    low: [0, -1, -4],
    high: [0, 3, 4],
  };
  assert.deepEqual(regions(three), [
    { from: 0, to: 0.25, action: 'fold' },
    { from: 0.25, to: 0.75, action: 'call' }, // fold and raise tie at 0.5
    { from: 0.75, to: 1, action: 'raise' },
  ]);
  assert.deepEqual(robustPolicy(three, [0, 1]).mix, [0, 1, 0]);
});

test('reject invalid actions, terminal lines, intervals and bot probabilities', () => {
  assert.throws(() => probeRiver(game, ['bet 60'], air), /Unknown action/);
  assert.throws(() => probeRiver(game, ['bet 50', 'fold'], air), /end of the hand/);
  assert.throws(() => probeRiver(game, ['check', 'check', 'bet 50'], air), /end of the hand/);
  assert.throws(() => atShare(p, NaN), RangeError);
  assert.throws(() => robustPolicy(p, [0.4, 0.2]), RangeError);
  assert.throws(() => scorePolicy(p, [1.1, -0.1], [0, 1]), RangeError);
});
