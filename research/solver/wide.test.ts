import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardId, cardName, rankHand } from '../../shared/analyzer.js';
import { solveFlopConfig } from './flop.js';
import { solveWideFlop, type WideFlopConfig } from './wide.js';
import { rangeFromText } from './ranges.js';

const check: WideFlopConfig['turn'] = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 };
const menu: WideFlopConfig['turn'] = { ...check, betSizes: [[0.5], [0.5]] };
const spot: WideFlopConfig = {
  board: 'Js 7c 3h',
  oop: 'AsAd,Ts9s,7d7s:25%,KhQh',
  ip: 'KcKd,JcTc,Ah4h,9d8d:50%',
  pot: 100,
  stack: 250,
  ...menu,
  turn: menu,
  river: { ...menu, betSizes: [[1], [1]] },
  iterations: 3,
};
const near = (x: number, y: number, eps = 1e-5) =>
  assert.ok(Math.abs(x - y) <= eps, x + ' vs ' + y);
test('compact full traversals match the Float64 reference on a separate three-street tree', () => {
  const c = { ...spot, raiseSizes: [1], maxRaises: 1 };
  const reference = solveFlopConfig({ ...c, averaging: 'standard', suitIsomorphism: false }),
    g = solveWideFlop({ ...c, averaging: 'cubic' });
  near(g.ev[0], reference.ev[0]);
  near(g.exploitability, reference.exploitability);
  near(g.floorEV[0] + g.floorEV[1] + 2 * g.exploitability, 100, 1e-8);
  assert.equal(g.runoutsTrained, 2352);
  assert.equal(g.runoutsEvaluated, 2352);
  for (const line of [
    [],
    ['bet 50'],
    ['bet 50', 'call', '2d'],
    ['check', 'check', '2d', 'bet 50', 'call', '7s'],
  ]) {
    const view = g.inspect(line),
      control = reference.inspect(line);
    assert.deepEqual(view.board, control.board);
    assert.deepEqual(view.actions, control.actions);
    assert.equal(view.player, control.player);
    for (const hand of control.rows) {
      const found = view.rows.find((row) => row.hand.join() === hand.hand.join());
      assert.ok(found);
      hand.mix.forEach((v, i) => near(v, found.mix[i]));
    }
  }
});

test('a sampled solve evaluates all held-out runouts, blockers and weights independently', () => {
  const c = {
    ...spot,
    ...check,
    turn: check,
    river: check,
    ip: 'AsKh:50%,KcKd',
    samples: 1,
    iterations: 1,
  };
  const g = solveWideFlop(c),
    board = c.board.split(' ').map(cardId);
  assert.equal(g.runoutsTrained, 49);
  assert.equal(g.runoutsEvaluated, 2352);
  let count = 0,
    weighted = 0,
    total = 0;
  for (const a of rangeFromText(c.oop, board))
    for (const b of rangeFromText(c.ip, board)) {
      const dead = new Set([...board, ...a.hand, ...b.hand]);
      if (dead.size !== 7) continue;
      for (let i = 0; i < 52; i++)
        if (!dead.has(i))
          for (let j = 0; j < 52; j++)
            if (i !== j && !dead.has(j)) {
              const score =
                rankHand([...board, i, j, ...a.hand]) - rankHand([...board, i, j, ...b.hand]);
              weighted += a.weight * b.weight * (1 + Math.sign(score)) * 50;
              total += a.weight * b.weight;
              count++;
            }
    }
  assert.equal(count, 6 * 45 * 44);
  near(g.ev[0], weighted / total, 1e-8);
  near(g.exploitability, 0, 1e-8);
});

test('seeded river batches use reproducible policies and retain unsampled best-response exposure', () => {
  const c = { ...spot, samples: 2, iterations: 6, seed: 9001 };
  const first = solveWideFlop(c),
    second = solveWideFlop(c),
    third = solveWideFlop({ ...c, seed: 314 });
  assert.deepEqual(first.ev, second.ev);
  assert.deepEqual(first.rows, second.rows);
  assert.notDeepEqual(first.rows, third.rows);
  assert.ok(first.runoutsTrained <= 49 * 2 * 6);
  assert.ok(first.exploitability > 0);
  assert.ok(first.floorEV.every((v, p) => v <= first.ev[p] + 1e-10));
  assert.equal(JSON.parse(JSON.stringify(first)).rows.length, 4);
  assert.throws(() => first.inspect(['check', 'check', 'Js']), /Blocked/);
  assert.throws(() => first.inspect(['check', 'check']), /decision/);
  assert.throws(() => first.inspect(['bet 123']), /Choose/);
});

test('a swapped external policy reproduces both self-play EVs, including earlier investments', () => {
  const c = {
    ...spot,
    samples: 8,
    iterations: 5,
    turn: check,
    river: { ...check, betSizes: [[0.5], []] as [number[], number[]] },
  };
  const g = solveWideFlop(c);
  const vsSelf = g.versus(({ board, line, player, hands, actions }) => {
    const history: string[] = [];
    let street = 3;
    for (const action of line) {
      history.push(action);
      if (action === 'call' || (action === 'check' && history.at(-2) === 'check')) {
        const card = board[street++];
        if (card !== undefined) history.push(cardName(card));
      }
    }
    const view = g.inspect(history);
    assert.equal(player, view.player);
    assert.equal(hands.length, view.rows.length);
    assert.deepEqual(actions, view.actions);
    return view.rows.flatMap((r) => r.mix);
  });
  near(vsSelf[0], g.ev[0], 1e-8);
  near(vsSelf[1], g.ev[1], 1e-8);
  const unchanged = g.versus(() => null);
  near(unchanged[0], g.ev[0], 1e-8);
  near(unchanged[1], g.ev[1], 1e-8);
  assert.throws(() => g.versus(() => []), /length/);
  assert.throws(
    () => g.versus(({ hands, actions }) => new Array(hands.length * actions.length).fill(0)),
    /sum/,
  );
});

test('compact allocation and user inputs fail closed before oversized training', () => {
  for (const samples of [0, 49, 4.5, Infinity])
    assert.throws(() => solveWideFlop({ ...spot, samples }), /samples/);
  assert.throws(() => solveWideFlop({ ...spot, seed: -1 }), /seed/);
  assert.throws(() => solveWideFlop({ ...spot, board: 'As As 2s' }), /three/);
  assert.throws(
    () => solveWideFlop({ ...spot, ip: 'random', oop: 'random', stack: 500 }),
    /limits/,
  );
  assert.throws(() => solveWideFlop({ ...spot, raiseSizes: [1, 2], maxRaises: 63 }), /limits/);
});

test('best responses price withheld river betting lines without seeing future cards early', () => {
  const c: WideFlopConfig = {
    ...spot,
    ...check,
    turn: check,
    river: menu,
    oop: 'AsAd,Th9h',
    ip: 'KcKd,JcTc',
    iterations: 2,
    samples: 5,
  };
  // The two batches never overlap. Each visited river has only the
  // first (uniform) contribution to its average and others default uniform.
  // The entire profile must equal the one-pass full-tree reference.
  const sampled = solveWideFlop(c);
  const reference = solveFlopConfig({ ...c, averaging: 'standard', iterations: 1 });
  assert.equal(sampled.runoutsTrained, 490);
  near(sampled.ev[0], reference.ev[0], 1e-8);
  near(sampled.exploitability, reference.exploitability, 1e-8);
  const covered = solveWideFlop({ ...c, samples: 13, iterations: 4 });
  assert.equal(covered.runoutsTrained, 2352);
  assert.ok(covered.exploitability < sampled.exploitability);
});

test('full WASM preserves typed results through the fused river, split sizes, raises and odd hand counts', () => {
  const multiple: WideFlopConfig['turn'] = {
    ...menu,
    betSizes: [
      [0.25, 0.8],
      [0.4, 1],
    ],
    raiseSizes: [1],
    maxRaises: 1,
  };
  for (const river of [menu, multiple, check]) {
    const c = { ...spot, turn: check, oop: spot.oop + ',2d2h', river, iterations: 4 };
    const a = solveWideFlop({ ...c, backend: 'typescript' });
    const b = solveWideFlop({ ...c, backend: 'wasm', suitIsomorphism: false });
    assert.equal(b.representatives, 2352);
    assert.deepEqual(a.ev, b.ev);
    assert.deepEqual(a.floorEV, b.floorEV);
    assert.deepEqual(
      a.inspect(['check', 'check', '4h', 'check', 'check', 'Kd']),
      b.inspect(['check', 'check', '4h', 'check', 'check', 'Kd']),
    );
    near(b.versus(() => null)[0], b.ev[0], 1e-10);
  }
});

test('equivalent suits restore physical turn and river policies, asymmetric weights disable invalid swaps', () => {
  const c = {
    ...spot,
    board: 'Js 7s 3s',
    oop: 'AA,KQs,77,65s',
    ip: 'JJ,AQs,99,87s',
    iterations: 2,
  };
  const a = solveWideFlop({ ...c, backend: 'wasm' });
  const b = solveWideFlop({ ...c, backend: 'typescript' });
  assert.equal(a.representatives, 675);
  near(a.ev[0], b.ev[0], 1e-7);
  near(a.exploitability, b.exploitability, 1e-7);
  for (const board of [
    ['2h', '9d'],
    ['2c', '9d'],
    ['Ah', 'Ad'],
    ['2s', 'Qc'],
  ]) {
    const line = ['check', 'check', board[0], 'check', 'check', board[1]];
    const x = a.inspect(line),
      y = b.inspect(line);
    y.rows.forEach((row, i) => near(row.mix[0], x.rows[i].mix[0], 1e-6));
  }
  const foreign: Parameters<typeof a.versus>[0] = ({ board, hands, actions }) => {
    if (board.length !== 5) return null;
    return hands.flatMap((h) =>
      actions.map((_, i) => Number(i === (board[3] + h[0]) % actions.length)),
    );
  };
  a.versus(foreign).forEach((v, i) => near(v, b.versus(foreign)[i], 1e-7));
  const asym = solveWideFlop({ ...c, oop: 'AcAd,KhQh:50%,KdQd:25%', iterations: 1 });
  assert.equal(asym.representatives, 2352);
});

test('soft clock returns a complete solve after a tiny budget and validates controls', () => {
  const timed = solveWideFlop({ ...spot, timeBudgetMs: 0.001 });
  assert.equal(timed.iterations, 1);
  assert.equal(timed.backend, 'wasm');
  assert.deepEqual(timed.ev, solveWideFlop({ ...spot, iterations: 1 }).ev);
  assert.ok(timed.timingMs.total > 0);
  assert.equal(solveWideFlop({ ...spot, samples: 1 }).backend, 'typescript');
  for (const timeBudgetMs of [0, -1, NaN, Infinity])
    assert.throws(() => solveWideFlop({ ...spot, timeBudgetMs }), /timeBudgetMs/);
  assert.throws(() => solveWideFlop({ ...spot, backend: 'wasm', samples: 47 }), /samples/);
  assert.throws(() => solveWideFlop({ ...spot, averaging: 'bad' as any }), /averaging/);
});

test('an independent all-board replay certifies the actual exported strategy even when tied regrets split', () => {
  const fixture = {
    ...spot,
    board: 'Js 7s 3s',
    oop: 'AA,KQs,77,65s',
    ip: 'JJ,AQs,99,87s',
    iterations: 5,
  };
  const fast = solveWideFlop(fixture),
    audit = fast.replay();
  near(audit.ev[0], fast.ev[0], 1e-9);
  near(audit.floorEV[0], fast.floorEV[0], 1e-9);
  near(audit.floorEV[1], fast.floorEV[1], 1e-9);
  // At the third update, differently ordered reductions can resolve
  // indifference differently. Without suit merging every row should agree.
  const physical = solveWideFlop({ ...fixture, suitIsomorphism: false });
  const ref = solveWideFlop({ ...fixture, backend: 'typescript' });
  assert.deepEqual(physical.ev, ref.ev);
  assert.deepEqual(physical.floorEV, ref.floorEV);
});
