import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardId } from '../../shared/analyzer.js';
import { solveRiver } from './river.js';
import type { RiverSpot, TreeNode, WeightedHand } from './river.js';

function combo(cards: string, weight: number): WeightedHand {
  const [a, b] = cards.split(' ').map(cardId);
  return { hand: a < b ? [a, b] : [b, a], weight };
}

const spot: RiverSpot = {
  board: 'Ks 7h 7d 4c 2s'.split(' ').map(cardId),
  ranges: [
    [combo('Kc Kh', 0.25), combo('Ad Kd', 0.75), combo('Qs Qh', 1), combo('Jc Tc', 0.5)],
    [
      combo('Ad Kd', 1),
      combo('As Kc', 0.5),
      combo('7s 6s', 0.75),
      combo('Qc Qd', 0.25),
      combo('Qs Js', 0.5),
    ],
  ],
  pot: 80,
  stack: 120,
  betSizes: [[0.5, 1], [1]],
  raiseSizes: [1],
  maxRaises: 1,
};

// Hand-counted OOP showdown shares. A null cell is a blocked deal.
const shares = [
  // Columns are AdKd, AsKc, 7s6s, QcQd and QsJs.
  [1, null, 1, 1, 1], // Kings full
  [null, 0.5, 0, 1, 1], // AK
  [0, 0, 0, 0.5, null], // QQ
  [0, 0, 0, 0, 0], // JT
];

// Each plan specifies a distribution per decision for a single private hand.
type Plan = number[][];
function purePlans([count, ...rest]: number[]): Plan[] {
  if (!count) return [[]];
  const tails = purePlans(rest);
  return Array.from({ length: count }, (_, i) => {
    const row = Array<number>(count).fill(0);
    row[i] = 1;
    return tails.map((tail) => [row, ...tail]);
  }).flat();
}

// Compute net winnings directly from stakes. Never read solver terminal payoffs.
function payoff(share: number, oop: Plan, ip: Plan) {
  const [open, defend80, vsJam40, vsJam80] = oop;
  const [afterCheck, vs40, vs80, vsCheckJam] = ip;
  function bet(
    equity: number,
    size: number,
    [fold, call, jam]: number[],
    [giveUp, stackOff]: number[],
  ) {
    const showdown = (amount: number) => equity * (80 + 2 * amount) - amount;
    return fold * 80 + call * showdown(size) + jam * (-size * giveUp + stackOff * showdown(120));
  }
  // When IP bets, OOP receives what remains of the pot after IP's net winnings.
  const checked =
    afterCheck[0] * share * 80 + afterCheck[1] * (80 - bet(1 - share, 80, defend80, vsCheckJam));
  return (
    open[0] * checked +
    open[1] * bet(share, 40, vs40, vsJam40) +
    open[2] * bet(share, 80, vs80, vsJam80)
  );
}

test('weighted river values and exploitability agree with exhaustive pure responses', () => {
  // The adaptive fixtures cover all four combinations of OOP and IP exponents,
  // including the two cases where seats select different average strategies.
  for (const [iterations, averaging, exponents] of [
    [2, 'standard', [2, 2]],
    [500, 'standard', [2, 2]],
    [2, 'adaptive', [2, 2]],
    [4, 'adaptive', [5, 2]],
    [5, 'adaptive', [5, 5]],
    [15, 'adaptive', [2, 5]],
    [500, 'adaptive', [5, 2]],
  ] as const) {
    const solution = solveRiver(spot, iterations, { averaging });
    assert.deepEqual(solution.averageExponents, exponents);
    function rows(...actions: string[]) {
      let node: TreeNode = solution.root;
      for (const action of actions) {
        assert.equal(node.kind, 'decision');
        assert.ok(node.actions.includes(action), `missing action ${action}`);
        node = node.children[node.actions.indexOf(action)];
      }
      assert.equal(node.kind, 'decision');
      return solution.strategy(node);
    }

    const transpose = (...nodes: number[][][]) =>
      nodes[0].map((_, i) => nodes.map((node) => node[i]));
    const oop = transpose(
      rows(),
      rows('check', 'bet 80'),
      rows('bet 40', 'raise to 120'),
      rows('bet 80', 'raise to 120'),
    );
    const ip = transpose(
      rows('check'),
      rows('bet 40'),
      rows('bet 80'),
      rows('check', 'bet 80', 'raise to 120'),
    );
    const deals = shares.flatMap((row, i) =>
      row.flatMap((share, j) =>
        share === null
          ? []
          : [{ i, j, share, weight: spot.ranges[0][i].weight * spot.ranges[1][j].weight }],
      ),
    );
    const mass = deals.reduce((sum, d) => sum + d.weight, 0);
    const value =
      deals.reduce((sum, d) => sum + d.weight * payoff(d.share, oop[d.i], ip[d.j]), 0) / mass;

    // Optimize each hand over 36 pure plans. Pick one plan across all compatible
    // opposing hands, so the responder never gets to see the hidden cards.
    function bestResponse(player: 0 | 1) {
      const plans = purePlans(player === 0 ? [3, 3, 2, 2] : [2, 3, 3, 2]);
      let total = 0;
      for (const k of spot.ranges[player].keys()) {
        const possible = deals.filter(({ i, j }) => (player === 0 ? i : j) === k);
        const scores = plans.map((plan) =>
          possible.reduce(
            (sum, { i, j, weight, share }) =>
              sum +
              weight *
                (player === 0 ? payoff(share, plan, ip[j]) : 80 - payoff(share, oop[i], plan)),
            0,
          ),
        );
        total += Math.max(...scores);
      }
      return total / mass;
    }
    const gap = (bestResponse(0) + bestResponse(1) - 80) / 2;
    const check = (metric: string, actual: number, reference: number) =>
      assert.ok(
        Math.abs(actual - reference) < 1e-9,
        `${metric} at iteration ${iterations}: ${actual} vs ${reference}`,
      );
    check('OOP EV', solution.ev[0], value);
    check('IP EV', solution.ev[1], 80 - value);
    check('exploitability', solution.exploitability, gap);
    check('OOP floor', solution.floorEV[0], 80 - bestResponse(1));
    check('IP floor', solution.floorEV[1], 80 - bestResponse(0));
    assert.ok(
      iterations === 500 ? gap < 0.01 : gap > 1,
      `gap after ${iterations} iterations: ${gap}`,
    );
  }
});
