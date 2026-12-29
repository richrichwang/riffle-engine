import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardId, cardName, rankHand } from '../../shared/analyzer.js';
import { solveFlop, solveFlopConfig, type FlopConfig, type FlopSpot } from './flop.js';
import { solveTurn } from './turn.js';
import type { Hand, WeightedHand } from './river.js';

const cards = (s: string) => s.split(' ').map(cardId);
const hand = (s: string) => cards(s) as Hand;
const combo = (s: string, weight = 1) => ({ hand: hand(s), weight });
const check: FlopSpot['turn'] = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 };
const fixture: FlopSpot = {
  board: cards('2c 7d 9h'),
  pot: 100,
  stack: 100,
  ranges: [[combo('As Ah')], [combo('Ks Kh')]],
  ...check,
  turn: check,
  river: check,
};
const checks = ['check', 'check'];
function near(x: number, y: number, tol = 1e-8) {
  assert.ok(Math.abs(x - y) < tol, x + ' vs ' + y);
}

// Explicitly enumerate legal private deals and every ordered runout. No solver
// accounting or board permutations are reused by the reference calculation.
function checkdown(board: number[], ranges: [WeightedHand[], WeightedHand[]]) {
  let mass = 0,
    win = 0,
    orders = 0;
  for (const mine of ranges[0])
    for (const theirs of ranges[1]) {
      const dead = new Set([...board, ...mine.hand, ...theirs.hand]);
      if (dead.size !== 7) continue;
      const w = mine.weight * theirs.weight;
      for (let a = 0; a < 52; a++)
        if (!dead.has(a))
          for (let b = 0; b < 52; b++)
            if (a !== b && !dead.has(b)) {
              const own = rankHand([...board, a, b, ...mine.hand]);
              const other = rankHand([...board, a, b, ...theirs.hand]);
              mass += w;
              win += w * (own > other ? 1 : own === other ? 0.5 : 0);
              orders++;
            }
    }
  return { equity: win / mass, orders, mass: mass / (45 * 44) };
}

test('check-down uses weighted card removal over exactly 45 × 44 completions per private deal', () => {
  const ranges: FlopSpot['ranges'] = [
    [combo('As Ah', 1), combo('Th 8h', 0.5)],
    [combo('Ks Kh', 1), combo('As Qd', 0.25), combo('Td 8d', 0.5)],
  ];
  const baseline = checkdown(fixture.board, ranges);
  assert.equal(baseline.orders, 5 * 45 * 44);
  const s = solveFlop({ ...fixture, ranges }, 12, { targetExploitability: 0.001, checkEvery: 2 });
  assert.equal(s.iterations, 2);
  near(s.ev[0], baseline.equity * 100);
  near(s.exploitability, 0);
  near(
    s.inspect().rows.reduce((sum, r) => sum + r.mass, 0),
    baseline.mass,
  );
  const turns = s.runouts(checks);
  assert.equal(turns.length, 49);
  near(
    turns.reduce((sum, t) => sum + t.probability, 0),
    1,
  );
  near(
    turns.reduce((sum, t) => sum + t.probability * t.ev[0], 0),
    s.ev[0],
  );
  const known = s.runouts(checks, 1, hand('Qd As'));
  assert.equal(known.length, 45); // only Th8h remains compatible
  assert.ok(known.every((t) => !cards('Th 8h Qd As').includes(t.card)));
  for (const turn of known) near(turn.probability, 1 / 45);
  const rivers = s.runouts([...checks, 'Js', ...checks], 1, hand('As Qd'));
  assert.equal(rivers.length, 44);
  for (const r of rivers) near(r.probability, 1 / 44);
  const line = [...checks, 'Js', ...checks, '6d'];
  const view = s.inspect(line);
  assert.deepEqual(view.board, cards('2c 7d 9h Js 6d'));
  near(
    view.rows.reduce((sum, r) => sum + r.mass, 0),
    baseline.mass / (45 * 44),
  );
  assert.equal(view.rows[0].mix[0], 1);
  near(view.rows[1].ev[0], (100 * (1 + 0.25 + 0.5 / 2)) / (1 + 0.25 + 0.5));
});

test('flop jam closes betting and a best response chooses before either future card is visible', () => {
  const jam = ['bet 100', 'call'];
  const s = solveFlop({ ...fixture, betSizes: [[1], []] }, 1);
  // KK wins iff the runout contains at least one K and no A. The board
  // cannot make a flush or straight. At this iteration all decisions mix 50:50.
  const kk = (43 * 42 - 41 * 40) / (45 * 44);
  const check = 100 * (1 - kk);
  const shove = (100 + (300 * (1 - kk) - 100)) / 2;
  const oopBest = Math.max(check, shove);
  const ipBest = (100 * kk + Math.max(0, 300 * kk - 100)) / 2;
  near(s.ev[0], (check + shove) / 2);
  near(s.exploitability, (oopBest + ipBest - 100) / 2);
  assert.deepEqual(s.lines, [checks, jam]);
  assert.deepEqual(s.playableLines, [checks]);
  const facing = s.inspect(['bet 100']).rows[0];
  near(facing.ev[0], 0);
  near(facing.ev[1], 300 * kk - 100);
  assert.deepEqual(s.describe(jam), {
    kind: 'chance',
    pot: 300,
    board: fixture.board,
    next: ['chance'],
  });
  assert.deepEqual(s.describe([...jam, 'Kd']).next, ['showdown']);
  assert.equal(s.describe([...jam, 'Kd', 'Ac']).kind, 'showdown');
  assert.equal(s.runouts(jam).length, 45);
  assert.throws(() => s.inspect([...jam, 'Kd']), /decision/);
  const rivers = s.runouts([...jam, 'Kd']);
  assert.equal(rivers.length, 44);
  for (const r of rivers) near(r.ev[1], cardName(r.card)[0] === 'A' ? 0 : 300);
});

test('forced flop checks decompose into the corresponding separately trained turn subgames', () => {
  const turn: FlopSpot['turn'] = { ...check, betSizes: [[0.5], [1]] };
  const river: FlopSpot['river'] = { ...check, betSizes: [[0.5], [1]] };
  const ranges: FlopSpot['ranges'] = [
    [combo('As Ah'), combo('Th 8h')],
    [combo('Ks Kh'), combo('Td 8d')],
  ];
  const game = solveFlop({ ...fixture, ranges, turn, river }, 3);
  const runs = game.runouts(checks);
  let ev = 0,
    gap = 0;
  for (const r of runs) {
    const board = [...fixture.board, r.card];
    const allowed = ([a, b]: Hand) => a !== r.card && b !== r.card;
    const actual = solveTurn(
      {
        ...fixture,
        ...turn,
        river,
        board,
        ranges: [
          ranges[0].filter((h) => allowed(h.hand)),
          ranges[1].filter((h) => allowed(h.hand)),
        ],
      },
      3,
    );
    near(r.ev[0], actual.ev[0]);
    ev += r.probability * actual.ev[0];
    gap += r.probability * actual.exploitability;
    const path = [...checks, cardName(r.card)];
    assert.deepEqual(game.streetLines(path).playableLines, actual.playableLines);
    const first = game.inspect(path).rows;
    for (const [i, row] of actual.inspect().rows.entries()) {
      for (let j = 0; j < row.mix.length; j++) {
        near(first[i].mix[j], row.mix[j]);
        near(first[i].ev[j], row.ev[j]);
      }
      near(first[i].mass, row.mass / 45);
    }
  }
  near(ev, game.ev[0]);
  near(gap, game.exploitability);
});

test('three betting streets retain prior investments, distinct histories and legal raise sizes', () => {
  const menu: FlopSpot['turn'] = { betSizes: [[0.5], []], maxRaises: 1, raiseSizes: [0.5] };
  const c: FlopConfig = {
    board: 'Jh 8h 5s',
    pot: 100,
    stack: 450,
    oop: 'Th9h,AsAd',
    ip: 'KsKd,JsQs',
    ...menu,
    turn: menu,
    river: menu,
    iterations: 2,
  };
  const s = solveFlopConfig(c);
  const root = s.inspect().rows;
  near(
    root.reduce((sum, h) => sum + h.mass * (h.mix[0] * h.ev[0] + h.mix[1] * h.ev[1]), 0) / 4,
    s.ev[0],
  );
  assert.deepEqual(s.describe(['bet 50']).next, ['fold', 'chance', 'action']);
  assert.equal(s.describe(['bet 50', 'fold']).kind, 'fold');
  assert.deepEqual(s.describe(['bet 50', 'call']).next, ['action']);
  assert.deepEqual(s.inspect(['bet 50']).actions, ['fold', 'call', 'raise to 150']);
  const flop = ['bet 50', 'call', '2c'];
  assert.deepEqual(s.inspect(flop).actions, ['check', 'bet 100']);
  assert.deepEqual(s.inspect([...flop, 'bet 100']).actions, ['fold', 'call', 'raise to 300']);
  const river = [...flop, 'bet 100', 'call', '3s'];
  assert.deepEqual(s.inspect(river).actions, ['check', 'bet 200']);
  const facing = s.inspect([...river, 'bet 200']);
  assert.deepEqual(facing.actions, ['fold', 'call', 'raise to 300']);
  const jam = s.inspect([...river, 'bet 200', 'raise to 300']);
  assert.deepEqual(jam.actions, ['fold', 'call']);
  for (const row of jam.rows) near(row.ev[0], 0);
  // Th9h loses to either opposing hand on this board and must pay another 100.
  near(jam.rows[0].ev[1], -100);
  near(jam.rows[1].ev[1], 900);
  const first = s.runouts(['bet 50', 'call']);
  near(
    first.reduce((sum, t) => sum + t.probability, 0),
    1,
  );
  for (const row of first) near(row.ev[0] + row.ev[1], 200);
  const second = s.runouts([...flop, 'bet 100', 'call']);
  near(
    second.reduce((sum, r) => sum + r.probability, 0),
    1,
  );
  for (const row of second) near(row.ev[0] + row.ev[1], 400);
});

test('flop input and path guards reject impossible cards, oversized menus and illegal actions', () => {
  assert.throws(() => solveFlop({ ...fixture, board: cards('As Qh') }, 1), /three distinct/);
  assert.throws(
    () =>
      solveFlop(
        {
          ...fixture,
          river: { ...check, betSizes: [[1], [1]], maxRaises: 24, raiseSizes: [1, 2] },
        },
        1,
      ),
    /too large/,
  );
  assert.throws(() => solveFlop(fixture, 1, { checkEvery: 0 }), /interval/);
  const s = solveFlop(fixture, 1);
  assert.throws(() => s.inspect(['bet 100']), /Unknown action/);
  assert.throws(() => s.inspect([...checks, 'As']), /blocked/);
  assert.throws(() => s.inspect([...checks, '4d', ...checks, '4d']), /blocked/);
  assert.throws(() => s.runouts(checks, 0, hand('Ks Kh')), /range/);
  assert.throws(() => s.runouts(checks, 0), /both/);
  assert.throws(() => s.runouts(['check']), /path/);
});

// Crossing the small-matrix cutoff should preserve symmetry on an
// identical weighted range with many overlapping hand pairs.
test('wide-range showdown sweeps split a checked pot between identical ranges', () => {
  const range = 'QQ+,AKs:50%,T9s';
  const s = solveFlopConfig({
    board: '2c 7d 8h',
    pot: 75,
    stack: 250,
    oop: range,
    ip: range,
    ...check,
    turn: check,
    river: check,
    iterations: 1,
  });
  near(s.ev[0], 37.5);
  near(s.exploitability, 0);
  for (const r of s.runouts(checks)) near(r.ev[0], 37.5);
});
