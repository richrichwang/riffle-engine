import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardId } from '../../shared/analyzer.js';
import { Matchups, actionFrequencies, buildTree, rangeFromText, solveRiver } from './river.js';
import type { DecisionNode, Hand, RiverSpot, WeightedHand } from './river.js';

const near = (actual: number, expected: number, tolerance: number, label = '') =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label} ${actual} is not within ${tolerance} of ${expected}`,
  );
const cards = (text: string) => text.split(' ').map(cardId);
const hand = (text: string): Hand => {
  const [a, b] = cards(text);
  return a < b ? [a, b] : [b, a];
};
const weighted = (list: string[], weight: number): WeightedHand[] =>
  list.map((h) => ({ hand: hand(h), weight }));

test('the fast showdown and fold arithmetic match the pair-by-pair reference', () => {
  const board = cards('Ks 7h 7d 4c 2s');
  const all: Hand[] = [];
  for (let a = 0; a < 52; a++)
    for (let b = a + 1; b < 52; b++) if (!board.includes(a) && !board.includes(b)) all.push([a, b]);
  assert.equal(all.length, 1081);
  let seed = 7;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const some = all.filter(() => random() < 0.4);
  const match = new Matchups(board, [all, some]);
  for (const u of [0, 1] as const) {
    const reach = Float64Array.from(match.hands[1 - u], () => (random() < 0.2 ? 0 : random()));
    const fast = match.showdown(u, reach);
    const slow = match.showdownSlow(u, reach);
    fast.forEach((x, k) => near(x, slow[k], 1e-9, 'showdown'));
    const compatible = match.compatible(u, reach);
    match.hands[u].forEach((mine, k) => {
      let expected = 0;
      match.hands[1 - u].forEach((theirs, j) => {
        if (!mine.includes(theirs[0]) && !mine.includes(theirs[1])) expected += reach[j];
      });
      near(compatible[k], expected, 1e-9, 'compatible');
    });
  }
});

test('the betting tree has the nodes counted by hand', () => {
  const base = {
    board: [],
    ranges: [[], []] as [WeightedHand[], WeightedHand[]],
    pot: 100,
    stack: 1000,
  };
  // One bet size each, no raises: OOP open, IP open after a check, and two facing-a-bet nodes.
  assert.equal(
    buildTree({ ...base, betSizes: [[1], [1]], raiseSizes: [], maxRaises: 0 }).decisions.length,
    4,
  );
  // One raise allowed: each facing-a-bet node gains one child node.
  assert.equal(
    buildTree({ ...base, betSizes: [[1], [1]], raiseSizes: [1], maxRaises: 1 }).decisions.length,
    6,
  );
  // Bets larger than the stack collapse into one all-in.
  const capped = buildTree({
    ...base,
    stack: 50,
    betSizes: [[1, 2], []],
    raiseSizes: [1],
    maxRaises: 2,
  });
  assert.deepEqual(capped.root.actions, ['check', 'bet 50']);
});

// A river game with an analytic solution: the bettor holds the nuts or air,
// the defender holds a bluff-catcher, and only the bettor may bet.
const toyBoard = cards('2c 7d 9h Js Kc');
const nuts = ['Qd Td', 'Qh Th'];
const air = ['4h 3h', '5d 4d'];
const catchers = ['As Ah', 'Ad Ac'];
function toy(pot: number, bet: number, nutsShare: number): RiverSpot {
  return {
    board: toyBoard,
    ranges: [
      [...weighted(nuts, nutsShare / 2), ...weighted(air, (1 - nutsShare) / 2)],
      weighted(catchers, 0.5),
    ],
    pot,
    stack: bet,
    betSizes: [[bet / pot], []],
    raiseSizes: [],
    maxRaises: 0,
  };
}
const isAir = (h: Hand) => air.some((text) => hand(text).join() === h.join());

for (const [pot, bet, share] of [
  [100, 100, 0.5],
  [100, 50, 0.3],
  [60, 40, 0.6],
]) {
  test(`toy river game, pot ${pot}, bet ${bet}, nuts ${share}: matches the hand-derived equilibrium`, () => {
    const solution = solveRiver(toy(pot, bet, share), 3000);
    const betName = `bet ${bet}`;
    const facing = solution.root.children[1] as DecisionNode;
    const call = pot / (pot + bet);
    const bluff = (share * bet) / ((1 - share) * (pot + bet));
    const value = (share * pot * (pot + 2 * bet)) / (pot + bet);
    near(actionFrequencies(solution, facing).call, call, 0.01, 'call frequency');
    near(
      actionFrequencies(solution, solution.root, isAir)[betName],
      bluff,
      0.01,
      'bluff frequency',
    );
    near(
      actionFrequencies(solution, solution.root, (h) => !isAir(h))[betName],
      1,
      0.01,
      'value bets',
    );
    near(solution.ev[0], value, pot * 0.002, 'bettor value');
    near(solution.ev[0] + solution.ev[1], pot, 1e-9, 'the pot is split');
    assert.ok(solution.exploitability < pot * 0.002, `exploitability ${solution.exploitability}`);
  });
}

test('a real spot: exploitability falls with iterations and ends under 0.3% of the pot', () => {
  const board = cards('Ks 7h 7d 4c 2s');
  const spot: RiverSpot = {
    board,
    ranges: [
      rangeFromText('AA, KK, AK, KQ, KJ, QQ, JJ, TT, 99, A7s, 76s, QJs, JTs, T9s', board),
      rangeFromText('KK, AK, KQ, KJ, KT, 77, 44, A7s, 87s, QQ, JJ, TT, 98s, 65s', board),
    ],
    pot: 100,
    stack: 200,
    betSizes: [
      [0.5, 1],
      [0.5, 1],
    ],
    raiseSizes: [1],
    maxRaises: 1,
  };
  const early = solveRiver(spot, 20);
  const late = solveRiver(spot, 400);
  assert.ok(
    late.exploitability < early.exploitability / 3,
    `${early.exploitability} -> ${late.exploitability}`,
  );
  assert.ok(late.exploitability < 0.3, `exploitability ${late.exploitability}`);
  near(late.ev[0] + late.ev[1], 100, 1e-9);
  for (const node of late.decisions)
    for (const row of late.strategy(node))
      near(
        row.reduce((a, b) => a + b, 0),
        1,
        1e-9,
      );
});
