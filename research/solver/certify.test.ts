import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cardId } from '../../shared/analyzer.js';
import { solveRiver, type Hand, type RiverSpot } from './river.js';
import { evaluateArena } from './arena.js';
import {
  bookTables,
  certify,
  evaluate,
  fullBook,
  gameFile,
  judge,
  limits,
  prepare,
  solutionTables,
  target,
  type Game,
  type Tables,
} from './certify.js';
import { certifyPlain } from './certifyPlain.js';
import { generatePanel, panelSpot, rng } from './riverPanel.js';
import type { Playbook } from './playbook.js';

const dir = mkdtempSync(join(tmpdir(), 'riffle-certify-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
let serial = 0;
/** Write the five files of one certificate and return their paths. */
function bundle(game: Game, full: [Playbook, Playbook], book: [Playbook, Playbook]) {
  const base = join(dir, 'g' + serial++);
  const files = {
    game: base + '-game.json',
    full: [base + '-full0.json', base + '-full1.json'] as [string, string],
    book: [base + '-book0.json', base + '-book1.json'] as [string, string],
  };
  writeFileSync(files.game, JSON.stringify(gameFile(game.spot)));
  full.forEach((b, p) => writeFileSync(files.full[p], JSON.stringify(b)));
  book.forEach((b, p) => writeFileSync(files.book[p], JSON.stringify(b)));
  return files;
}
/** A crude export for tests: round every row to tenths and pool equal plans. */
function tenths(full: Playbook): Playbook {
  const rules = new Map<string, { hands: string[]; rows: number[][] }>();
  for (const rule of full.rules) {
    const rows = rule.rows.map((row) => {
      const out = row.map((v) => Math.floor(v * 10));
      const order = row.map((v, i) => ({ i, rem: v * 10 - out[i] })).sort((a, b) => b.rem - a.rem);
      let extra = 10 - out.reduce((s, v) => s + v, 0);
      for (let k = 0; extra > 0; k++, extra--) out[order[k].i]++;
      return out;
    });
    const key = JSON.stringify(rows);
    if (!rules.has(key)) rules.set(key, { hands: [], rows });
    rules.get(key)!.hands.push(...rule.hands);
  }
  return { ...full, denominator: 10, rules: [...rules.values()] };
}

test('the pass rules are exact at their boundaries', () => {
  assert.equal(target(40), 39.6);
  assert.equal(target(-10), -10.1);
  assert.equal(target(0), 0);
  const pot = 125;
  const ok = (r: ReturnType<typeof judge>) => r.valueOK && r.floorOK && r.absoluteOK;
  assert.ok(ok(judge({ value: 40, floor: 40 }, { value: 39.6, floor: 39.9 }, pot)));
  assert.ok(!judge({ value: 40, floor: 40 }, { value: 39.599999, floor: 39.95 }, pot).valueOK);
  // The absolute limit is 0.001 x pot per seat. These values are exact in
  // binary: a drop of exactly 0.125 passes at pot 125, the next double fails.
  assert.equal(limits.absolute * pot, 0.125);
  assert.ok(judge({ value: 40, floor: 40 }, { value: 40, floor: 39.875 }, pot).absoluteOK);
  assert.ok(!judge({ value: 40, floor: 40 }, { value: 40, floor: 39.87499999999999 }, pot).absoluteOK);
  // The relative floor rule binds first when the baseline is small.
  const small = judge({ value: 5, floor: 5 }, { value: 5, floor: 4.94 }, 100);
  assert.ok(small.absoluteOK && !small.floorOK);
  // A zero baseline permits no deterioration at all.
  assert.ok(ok(judge({ value: 0, floor: 0 }, { value: 0, floor: 0 }, pot)));
  assert.ok(!judge({ value: 0, floor: 0 }, { value: -1e-12, floor: 0 }, pot).valueOK);
  assert.ok(!judge({ value: 0, floor: 0 }, { value: 0, floor: -1e-12 }, pot).floorOK);
  assert.deepEqual(limits, { solved: 0.0005, relative: 0.01, absolute: 0.001 });
});

// A two-action river small enough to score by hand. The table holds the OOP
// showdown share, or null when the two hands share a card.
const combo = (s: string, weight: number) => ({ hand: s.split(' ').map(cardId) as Hand, weight });
const tiny: RiverSpot = {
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
const equity = [
  [0, 0, 0, 0],
  [null, 0.5, 0, 0],
  [1, 1, null, 0],
  [1, 1, 1, 1],
];
type Plan = { bet: number; call: number }[];
function byHand(oop: Plan, ip: Plan) {
  let score = 0,
    mass = 0;
  for (const [i, h] of oop.entries())
    for (const [j, v] of ip.entries()) {
      const e = equity[i][j];
      if (e === null) continue;
      const w = tiny.ranges[0][i].weight * tiny.ranges[1][j].weight;
      const called = 200 * e - 60;
      const check = (1 - v.bet) * 80 * e + v.bet * h.call * called;
      const jam = (1 - v.call) * 80 + v.call * called;
      score += w * ((1 - h.bet) * check + h.bet * jam);
      mass += w;
    }
  return score / mass;
}
test('both evaluators match a hand-scored game and an exhaustive best response', () => {
  const game = prepare(tiny);
  const random = rng(77);
  const plan = (): Plan => Array.from({ length: 4 }, () => ({ bet: random(), call: random() }));
  for (let trial = 0; trial < 6; trial++) {
    const plans = [plan(), plan()];
    // OOP decides at the root and after check, bet. IP after check and after bet.
    const tables: Tables = [];
    for (const d of game.decisions) {
      const line = game.lines[d.id].join('>');
      const open = d.actions[0] === 'check';
      tables[d.id] = Float64Array.from(
        plans[d.player].flatMap((h) => (open ? [1 - h.bet, h.bet] : [1 - h.call, h.call])),
      );
      assert.ok(['', 'check', 'check>bet 60', 'bet 60'].includes(line));
    }
    const full: [Playbook, Playbook] = [fullBook(game, 0, tables), fullBook(game, 1, tables)];
    const files = bundle(game, full, full);
    const fast = certify(files),
      plain = certifyPlain(files);
    const expected = byHand(plans[0], plans[1]);
    // Exhaustive best responses: 2^8 pure plans for the responding seat.
    const pure = Array.from({ length: 256 }, (_, bits) =>
      Array.from({ length: 4 }, (_, k) => ({ bet: (bits >> (2 * k)) & 1, call: (bits >> (2 * k + 1)) & 1 })),
    );
    const floor0 = Math.min(...pure.map((ip) => byHand(plans[0], ip)));
    const floor1 = 80 - Math.max(...pure.map((oop) => byHand(oop, plans[1])));
    for (const result of [fast, plain]) {
      assert.ok(Math.abs(result.seats[0].baseValue - expected) < 1e-9);
      assert.ok(Math.abs(result.seats[1].baseValue - (80 - expected)) < 1e-9);
      assert.ok(Math.abs(result.seats[0].baseFloor - floor0) < 1e-9);
      assert.ok(Math.abs(result.seats[1].baseFloor - floor1) < 1e-9);
    }
    assert.equal(plain.decisions, 4);
    assert.equal(plain.terminals, 5);
  }
});

function shrink(spot: RiverSpot, seed: number, keep: number): RiverSpot {
  const random = rng(seed);
  const ranges = spot.ranges.map((range) => {
    const list = range.slice();
    while (list.length > keep) list.splice(Math.floor(random() * list.length), 1);
    return list;
  }) as RiverSpot['ranges'];
  return { ...spot, ranges };
}
const smallGames = generatePanel('unit', 4242, 6).games.map((g, i) => ({
  id: g.id,
  spot: shrink(panelSpot(g), 100 + i, 18 + 2 * i),
}));

test('24 small games: fast and plain evaluators agree within 0.00001 of pot', () => {
  assert.equal(smallGames.length, 24);
  let ties = 0,
    blocked = 0,
    raised = 0,
    worst = 0;
  for (const { id, spot } of smallGames) {
    const game = prepare(spot);
    const sol = solveRiver(spot, 300, { averaging: 'adaptive' });
    const tables = solutionTables(game, sol.strategy);
    const full: [Playbook, Playbook] = [fullBook(game, 0, tables), fullBook(game, 1, tables)];
    const book: [Playbook, Playbook] = [tenths(full[0]), tenths(full[1])];
    const files = bundle(game, full, book);
    const fast = certify(files),
      plain = certifyPlain(files);
    const limit = 1e-5 * spot.pot;
    const gap = (a: number, b: number) => {
      worst = Math.max(worst, Math.abs(a - b) / spot.pot);
      assert.ok(Math.abs(a - b) <= limit, id + ': ' + a + ' vs ' + b);
    };
    for (const p of [0, 1] as const) {
      const f = fast.seats[p],
        s = plain.seats[p];
      gap(f.baseValue, s.baseValue);
      gap(f.baseFloor, s.baseFloor);
      gap(f.value, s.value);
      gap(f.floor, s.floor);
      // The solver's own numbers for the unrounded policy are a third source.
      gap(f.baseValue, sol.ev[p]);
      gap(f.baseFloor, sol.floorEV[p]);
    }
    gap(fast.baseExploitability, plain.baseExploitability);
    gap(fast.exploitability, plain.exploitability);
    gap(fast.baseExploitability, sol.exploitability);
    assert.ok(Math.abs(fast.accounting) < 1e-9);
    assert.equal(plain.decisions, game.decisions.length);
    // The arena evaluator is a fourth source for the exported pair.
    const exported = [0, 1].map((p) => bookTables(game, book[p]));
    const rows = (t: Tables, d: (typeof game.decisions)[number]) =>
      game.hands[d.player].map((_, k) =>
        Array.from(t[d.id]!.subarray(k * d.actions.length, (k + 1) * d.actions.length)),
      );
    const arena = evaluateArena(game, [
      { name: 'book', strategy: (d) => rows(exported[d.player], d) },
    ]);
    gap(arena.profiles[0].floorEV[0], fast.seats[0].floor);
    gap(arena.profiles[0].floorEV[1], fast.seats[1].floor);
    // Count what the panel exercises.
    const { strength } = game.match;
    for (const [i, a] of game.hands[0].entries())
      for (const [j, b] of game.hands[1].entries()) {
        if (a.some((c) => b.includes(c))) blocked++;
        else if (strength[0][i] === strength[1][j]) ties++;
      }
    if (game.decisions.some((d) => game.lines[d.id].filter((x) => x.startsWith('raise')).length >= 1 && d.actions.some((x) => x.startsWith('raise')))) raised++;
  }
  assert.ok(ties > 0 && blocked > 0 && raised > 0, JSON.stringify({ ties, blocked, raised }));
  assert.ok(worst < 1e-9, 'largest disagreement ' + worst);
});

test('values are unchanged by relabeling suits and consistent across seats', () => {
  const { spot } = smallGames[5];
  const game = prepare(spot);
  const sol = solveRiver(spot, 200, { averaging: 'adaptive' });
  const tables = solutionTables(game, sol.strategy);
  const base = [0, 1].map((p) => evaluate(game, p as 0 | 1, tables, tables));
  assert.ok(Math.abs(base[0].value! + base[1].value! - spot.pot) < 1e-9);
  // A best response is at least as good as the fixed opponent for the responder.
  assert.ok(base[0].floor <= base[0].value! + 1e-12 && base[1].floor <= base[1].value! + 1e-12);
  // The returned response attains the floor when replayed as a fixed policy.
  for (const p of [0, 1] as const) {
    const reply = evaluate(game, p, tables, base[p].response);
    assert.ok(Math.abs(reply.value! - base[p].floor) < 1e-9);
  }
  const perm = [2, 0, 3, 1];
  const map = (c: number) => (c >> 2) * 4 + perm[c & 3];
  const moved: RiverSpot = {
    ...spot,
    board: spot.board.map(map),
    ranges: spot.ranges.map((range) =>
      range.map(({ hand, weight }) => ({ hand: hand.map(map) as Hand, weight })),
    ) as RiverSpot['ranges'],
  };
  const other = prepare(moved);
  for (const p of [0, 1] as const) {
    const again = evaluate(other, p, tables, tables);
    assert.ok(Math.abs(again.value! - base[p].value!) < 1e-9);
    assert.ok(Math.abs(again.floor - base[p].floor) < 1e-9);
  }
});

test('a certificate describes the files on disk and rejects malformed ones', () => {
  const { spot } = smallGames[2];
  const game = prepare(spot);
  const sol = solveRiver(spot, 2000, { averaging: 'adaptive', targetExploitability: 1e-4 * spot.pot });
  const tables = solutionTables(game, sol.strategy);
  const full: [Playbook, Playbook] = [fullBook(game, 0, tables), fullBook(game, 1, tables)];
  const files = bundle(game, full, full);
  const same = certify(files);
  // The unrounded policy is its own playbook: ratio 1 and no loss at all.
  assert.ok(same.verified && same.solvedOK);
  assert.equal(same.ratio, 1);
  assert.equal(same.increase, 0);
  for (const s of same.seats) assert.equal(s.floorDrop, 0);
  // Replace seat 0's file on disk with a pure first-action plan.
  const bad: Playbook = {
    ...full[0],
    denominator: 1,
    rules: [
      {
        hands: full[0].rules.flatMap((r) => r.hands),
        rows: full[0].decisions.map((d) => d.actions.map((_, a) => Number(a === 0))),
      },
    ],
  };
  writeFileSync(files.book[0], JSON.stringify(bad));
  const after = certify(files);
  assert.notEqual(after.sha256.book[0], same.sha256.book[0]);
  assert.equal(after.sha256.book[1], same.sha256.book[1]);
  assert.ok(after.ratio > 1);
  assert.ok(!after.verified && after.seats[0].floorDrop > limits.absolute * spot.pot);
  const plain = certifyPlain(files);
  assert.ok(Math.abs(plain.seats[0].floor - after.seats[0].floor) < 1e-9);
  // Malformed files fail closed in both evaluators.
  const broken: [string, (b: Playbook) => unknown][] = [
    ['missing hand', (b) => ({ ...b, rules: b.rules.slice(1) })],
    ['duplicate hand', (b) => ({ ...b, rules: [...b.rules, b.rules[0]] })],
    ['wrong seat', (b) => ({ ...b, seat: 1 })],
    ['wrong pot', (b) => ({ ...b, pot: b.pot + 1 })],
    ['wrong board', (b) => ({ ...b, board: b.board.slice().reverse() })],
    ['extra action', (b) => ({ ...b, decisions: b.decisions.map((d, i) => (i ? d : { ...d, actions: [...d.actions, 'bet 1'] })) })],
    ['negative weight', (b) => ({ ...b, rules: b.rules.map((r, i) => (i ? r : { ...r, rows: r.rows.map((row) => row.map((v, a) => (a ? v + 2 * row[0] : -v))) })) })],
    ['row sum', (b) => ({ ...b, rules: b.rules.map((r, i) => (i ? r : { ...r, rows: r.rows.map((row) => row.map((v) => v / 2)) })) })],
    ['fraction with denominator', (b) => ({ ...b, denominator: 10, rules: b.rules.map((r) => ({ ...r, rows: r.rows.map((row) => row.map((v) => v * 10)) })) })],
    ['not an object', () => null],
  ];
  for (const [name, change] of broken) {
    writeFileSync(files.book[0], JSON.stringify(change(full[0])));
    assert.throws(() => certify(files), Error, name);
    if (name !== 'extra action') assert.throws(() => certifyPlain(files), Error, name);
  }
  writeFileSync(files.book[0], '{"format":"riffle-1"');
  assert.throws(() => certify(files));
  // A grouped or rounded file is not accepted as the baseline.
  writeFileSync(files.book[0], JSON.stringify(full[0]));
  writeFileSync(files.full[0], JSON.stringify(bad));
  assert.throws(() => certify(files), /baseline/);
  writeFileSync(files.full[0], JSON.stringify(full[0]));
  assert.equal(JSON.stringify(certify(files)), JSON.stringify(same));
  assert.ok(readFileSync(files.game, 'utf8').includes('riffle-river-game-1'));
});
