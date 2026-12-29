import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rankHand } from '../../shared/analyzer.js';
import { solveFlopConfig, type FlopConfig } from './flop.js';

const checks: FlopConfig['turn'] = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 };
const game: FlopConfig = {
  board: 'Jh 8h 5s',
  pot: 100,
  stack: 50,
  oop: 'Th9h, AsAd:50%, 8s8c, AcQc',
  ip: 'KsKd, AhKh, JsQs, AcKc',
  betSizes: [[0.5], [0.5]],
  raiseSizes: [],
  maxRaises: 0,
  turn: checks,
  river: checks,
  iterations: 10,
  averaging: 'adaptive',
};
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-8, x + ' vs ' + y);

test('adaptive flop policy and both response floors agree with a direct all-in game', () => {
  const ref = solveFlopConfig(game);
  const {
    board,
    ranges: [oop, ip],
  } = ref.spot;
  // No betting after the flop. Enumerate every runout for each legal
  // private pair once, independently of the solver's chance traversal.
  const deals = oop.flatMap((a, i) =>
    ip.flatMap((b, j) => {
      const dead = new Set([...board, ...a.hand, ...b.hand]);
      if (dead.size !== 7) return [];
      let n = 0,
        score = 0;
      for (let t = 0; t < 52; t++)
        if (!dead.has(t))
          for (let r = 0; r < 52; r++)
            if (t !== r && !dead.has(r)) {
              n++;
              const run = [...board, t, r];
              score += Math.sign(rankHand([...run, ...a.hand]) - rankHand([...run, ...b.hand]));
            }
      assert.equal(n, 45 * 44);
      return [{ i, j, weight: a.weight * b.weight, equity: (1 + score / n) / 2 }];
    }),
  );
  const mass = deals.reduce((s, d) => s + d.weight, 0);
  const measure = (solution: typeof ref) => {
    const probs = (...line: string[]) => solution.inspect(line).rows.map((row) => row.mix[1]);
    const bet = probs(),
      call = probs('bet 50'),
      stab = probs('check'),
      defend = probs('check', 'bet 50');
    // Plans hold fixed probabilities of betting and calling. Only one
    // plan can be selected per hand across all hidden opponent hands.
    const value = (
      d: (typeof deals)[number],
      hero = [bet[d.i], defend[d.i]],
      villain = [stab[d.j], call[d.j]],
    ) => {
      const [b, c] = hero,
        [v, k] = villain,
        jam = 200 * d.equity - 50;
      return (
        d.weight *
        (b * (k * jam + (1 - k) * 100) + (1 - b) * (v * c * jam + (1 - v) * 100 * d.equity))
      );
    };
    const plans = [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
    ];
    const upper =
      oop.reduce(
        (s, _, i) =>
          s +
          Math.max(
            ...plans.map((plan) => deals.reduce((v, d) => v + (d.i === i ? value(d, plan) : 0), 0)),
          ),
        0,
      ) / mass;
    const lower =
      ip.reduce(
        (s, _, j) =>
          s +
          Math.min(
            ...plans.map((plan) =>
              deals.reduce((v, d) => v + (d.j === j ? value(d, undefined, plan) : 0), 0),
            ),
          ),
        0,
      ) / mass;
    near(deals.reduce((v, d) => v + value(d), 0) / mass, solution.ev[0]);
    near((upper - lower) / 2, solution.exploitability);
    return { upper, lower };
  };
  const profiles = new Set<string>();
  for (const iterations of [7, 10, 20, 80]) {
    const adaptive = solveFlopConfig({ ...game, iterations });
    const a = measure(adaptive);
    const b = measure(solveFlopConfig({ ...game, iterations, averaging: 'standard' }));
    assert.ok(a.lower >= b.lower - 1e-8 && a.upper <= b.upper + 1e-8);
    profiles.add(adaptive.averageExponents.join());
  }
  assert.equal(profiles.size, 4);
});

test('adaptive checkpoints preserve training and improve the shallow weighted fixture', () => {
  const input: FlopConfig = {
    ...game,
    board: 'Ah 8h 4h',
    oop: 'KQs,76s:50%',
    ip: 'QJs:25%,T9s',
    turn: { ...checks, betSizes: [[0.5], [0.5]] },
    river: { ...checks, betSizes: [[1], [1]] },
    iterations: 40,
  };
  const a = solveFlopConfig(input),
    b = solveFlopConfig({ ...input, averaging: 'standard' });
  const c = solveFlopConfig({ ...input, targetExploitability: 0, checkEvery: 7 });
  near(a.exploitability, c.exploitability);
  near(a.ev[0], c.ev[0]);
  assert.deepEqual(a.inspect(), c.inspect());
  assert.ok(a.exploitability < b.exploitability * 0.4);
  const early = solveFlopConfig({ ...input, targetExploitability: 0.02, checkEvery: 10 });
  assert.equal(early.iterations, 30);
  assert.ok(early.exploitability <= 0.02);
  assert.throws(
    () => solveFlopConfig({ ...input, averaging: 'invalid' as 'adaptive' }),
    /averaging/,
  );
});
