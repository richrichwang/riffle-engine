import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardId } from '../../shared/analyzer.js';
import { solveRiver, type Hand, type RiverSpot, type TreeNode } from './river.js';
import { compressStrategy } from './compression.js';

// Audit a two-action river without using the optimizer, payoff kernels,
// best-response evaluator, or any of its hand-ordering code.
const combo = (s: string, weight: number) => ({ hand: s.split(' ').map(cardId) as Hand, weight });
const spot: RiverSpot = {
  board: 'Ks 7h 7d 4c 2s'.split(' ').map(cardId),
  ranges: [
    [combo('Jc Tc', 0.5), combo('Qs Qh', 1), combo('Ad Kd', 0.75), combo('Kc Kh', 0.25)],
    [combo('Qs Js', 0.5), combo('Qc Qd', 0.25), combo('Ad Kd', 1), combo('7s 6s', 0.75)],
  ],
  pot: 80,
  stack: 60,
  betSizes: [[0.75], [0.75]],
  raiseSizes: [],
  maxRaises: 0,
};
// Both ranges above are already weakest to strongest. The cells hold the
// OOP showdown share or null when the two hands share a card.
const equity = [
  [0, 0, 0, 0],
  [null, 0.5, 0, 0],
  [1, 1, null, 0],
  [1, 1, 1, 1],
];
type Policy = { bet: number; call: number }[];
function ev(oop: Policy, ip: Policy) {
  let score = 0,
    mass = 0;
  for (const [i, h] of oop.entries())
    for (const [j, v] of ip.entries()) {
      const e = equity[i][j];
      if (e === null) continue;
      const w = spot.ranges[0][i].weight * spot.ranges[1][j].weight;
      const called = 200 * e - 60;
      const check = (1 - v.bet) * 80 * e + v.bet * h.call * called;
      const jam = (1 - v.call) * 80 + v.call * called;
      score += w * ((1 - h.bet) * check + h.bet * jam);
      mass += w;
    }
  return score / mass;
}

// Enumerate every subset of the three possible cuts and assign one of
// the four pure contingent plans independently to each resulting bucket.
function enumerate() {
  const all: Policy[][] = [[], [], [], []];
  for (let mask = 0; mask < 8; mask++) {
    const bins = [0];
    for (let i = 0; i < 3; i++) bins.push(bins[i] + ((mask >> i) & 1));
    const count = bins[3] + 1;
    for (let bits = 0; bits < 4 ** count; bits++) {
      all[count - 1].push(
        bins.map((b) => ({ bet: (bits >> (2 * b)) & 1, call: (bits >> (2 * b + 1)) & 1 })),
      );
    }
  }
  return all;
}
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, a + ' vs ' + b);
const pure = enumerate();

test('compression frontier and mixed safety certificate agree with exhaustive policies on both seats', () => {
  const sol = solveRiver(spot, 400, { averaging: 'adaptive' });
  function probs(line: string[]) {
    let node: TreeNode = sol.root;
    for (const a of line) {
      assert.equal(node.kind, 'decision');
      node = node.children[node.actions.indexOf(a)];
    }
    assert.equal(node.kind, 'decision');
    return sol.strategy(node).map((r) => r[1]);
  }
  const start = [[], ['check']];
  const defend = [['check', 'bet 60'], ['bet 60']];
  const original = start.map((line, p) => {
    const call = probs(defend[p]);
    return probs(line).map((bet, i) => ({ bet, call: call[i] }));
  });
  close(ev(original[0], original[1]), sol.ev[0]);
  for (const p of [0, 1] as const) {
    const objective = (hero: Policy, opponent = original[1 - p]) =>
      p === 0 ? ev(hero, opponent) : 80 - ev(opponent, hero);
    // One opponent plan per private hand. It cannot observe the other hand.
    const floor = (hero: Policy) =>
      Math.min(...pure[3].map((opponent) => objective(hero, opponent)));
    const frontier = pure.map((plans) => Math.max(...plans.map((plan) => objective(plan))));
    for (const retain of [1, 0.99, 0.75]) {
      const result = compressStrategy(sol, { seat: p, retain });
      const threshold = sol.ev[p] * retain;
      const count = frontier.findIndex((v) => v >= threshold - 1e-8) + 1;
      assert.equal(result.ruleCount, count);
      assert.equal(result.frontier.length, count);
      result.frontier.forEach((r, i) => close(r.ev, frontier[i]));
      function read(
        rules: { hands: Hand[]; plan: { line: string[]; action?: string; mix?: number[] }[] }[],
      ) {
        assert.deepEqual(
          rules.flatMap((r) => r.hands),
          sol.hands[p],
        );
        return rules.flatMap((r) => {
          function value(line: string[], action: string) {
            const step = r.plan.find((s) => s.line.join() === line.join());
            // Responding after a skipped own action is unreachable.
            return step?.mix?.[1] ?? Number(step?.action === action);
          }
          return r.hands.map(() => ({
            bet: value(start[p], 'bet 60'),
            call: value(defend[p], 'call'),
          }));
        });
      }
      const plan = read(result.rules);
      close(objective(plan), result.ev);
      close(floor(plan), result.floorEV);
      close(floor(original[p]), result.originalFloorEV);
      const safe = read(result.protectedPlan.rules);
      close(objective(safe), result.protectedPlan.ev);
      close(floor(safe), result.protectedPlan.floorEV);
      assert.ok(objective(safe) >= threshold - 1e-8);
      assert.ok(floor(safe) >= floor(original[p]) * retain - 1e-8);
    }
  }
});
