// Export small games, policies and the values Riffle's own evaluators report
// for them, one JSON object per line. scripts/independent-check.py reads the
// stream and recomputes every value by plain enumeration.
//
//   node --import tsx scripts/independent-export.mjs [--native path/to/binary] > games.ndjson
//
// Without --native the script builds the native executable in a temporary
// directory. Pass --no-native to skip the C++ path (reported as skipped).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cardId, cardName } from '../shared/analyzer.ts';
import { buildTree, rangeFromText, solveRiver, validateSpot } from '../research/solver/river.ts';
import { hasRiverWasm, solveRiverWasm } from '../research/solver/wasm.ts';
import { evaluateArena } from '../research/solver/arena.ts';
import { solveWideFlop, solveWideTurn } from '../research/solver/wide.ts';
import { hasWideWasm } from '../research/solver/wideKernel.ts';
import {
  buildNative,
  solveFreshRiverNative,
  solveWideNative,
} from '../research/solver/native.ts';

const args = process.argv.slice(2);
const emit = (record) => process.stdout.write(JSON.stringify(record) + '\n');
const cards = (text) => text.trim().split(/\s+/).map(cardId);

// ---------------------------------------------------------------------------
// A fixed pseudo-random policy that both languages can compute. The Python
// checker recomputes it from the same key, so no probabilities cross the pipe.
function fnv(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
/** Weights 0..3 per action, so many actions get exactly zero probability. */
function hashMix(salt, line, board, hand, count) {
  const lo = Math.min(hand[0], hand[1]),
    hi = Math.max(hand[0], hand[1]);
  const key = salt + '|' + line.join('/') + '|' + board.join(',') + '|' + lo + ',' + hi;
  const w = Array.from({ length: count }, (_, j) => fnv(key + '#' + j) % 4);
  const sum = w.reduce((a, b) => a + b, 0);
  return sum ? w.map((x) => x / sum) : w.map(() => 1 / count);
}
/** sigma[s] is the new suit of old suit s. */
const mapCard = (sigma) => (c) => (c & ~3) | sigma[c & 3];
const inverse = (sigma) => {
  const inv = [0, 0, 0, 0];
  sigma.forEach((to, from) => (inv[to] = from));
  return inv;
};

// ---------------------------------------------------------------------------
// Native binary (optional).
let binary = null,
  scratch = null,
  nativeNote = null;
if (args.includes('--no-native')) nativeNote = 'skipped by --no-native';
else if (args.includes('--native')) binary = args[args.indexOf('--native') + 1];
else {
  try {
    scratch = mkdtempSync(join(tmpdir(), 'riffle-independent-'));
    binary = buildNative(join(scratch, 'solve'));
  } catch (error) {
    nativeNote = 'native build failed: ' + String(error.message).split('\n')[0];
  }
}

// ---------------------------------------------------------------------------
// River games (five board cards). Ranges are text unless `ranges` is numeric.
const river = [
  {
    id: 'river-akq-analytic',
    tags: ['analytic value 0.75 pot'],
    board: '2s 3h 7d 8c Js',
    oop: 'AsAh,QsQh',
    ip: 'KsKh',
    pot: 100,
    stack: 100,
    betSizes: [[1], [1]],
    raiseSizes: [],
    maxRaises: 0,
    exhaustive: true,
  },
  {
    id: 'river-board-plays',
    tags: ['ties: royal flush on board, every showdown splits'],
    board: 'As Ks Qs Js Ts',
    oop: '22,33,7h6h',
    ip: '44,55,9d8d',
    pot: 80,
    stack: 160,
    betSizes: [[0.5], [0.75]],
    raiseSizes: [1],
    maxRaises: 1,
  },
  {
    id: 'river-broadway-ties',
    tags: ['ties: shared straights', 'blockers: shared tens'],
    board: 'Ah Kd Qc Js 9s',
    oop: 'ATs,KTo,T9s:0.5,88',
    ip: 'QTs,JTo,T8s,77:0.25',
    pot: 100,
    stack: 250,
    betSizes: [[0.5, 1], [0.5]],
    raiseSizes: [1],
    maxRaises: 1,
  },
  {
    id: 'river-identical-ranges',
    tags: ['blockers: same combos in both ranges', 'ties: equal ranks'],
    board: '7s 7h 2d 2c Kd',
    oop: 'AA,KK,AKs,AKo:0.5,QQ',
    ip: 'AA,KK,AKs,AKo:0.5,QQ',
    pot: 100,
    stack: 100,
    betSizes: [[0.75], [0.75]],
    raiseSizes: [],
    maxRaises: 0,
  },
  {
    id: 'river-flush-blockers',
    tags: ['blockers: nut flush card held by both ranges'],
    board: 'Ah 9h 4h 2c 2d',
    oop: 'KhQh,KhJs,QhJh,KsKd,Th8h:0.3,AcKc',
    ip: 'KhTh,JhTh,9s9d,KdQd:0.6,8h7h',
    pot: 90,
    stack: 300,
    betSizes: [[0.33, 1], [0.66]],
    raiseSizes: [0.5],
    maxRaises: 2,
  },
  {
    id: 'river-weights-sizes-raises',
    tags: ['unequal weights', 'two sizes', 'two raises'],
    board: 'Qs Jh 5d 3c 2h',
    oop: 'QQ:0.25,JJ:0.5,AQs,KQs:0.75,T9s,A5s:0.4',
    ip: '55,33:0.5,QJs,KJs:0.3,AKo:0.2,98s',
    pot: 60,
    stack: 180,
    betSizes: [
      [0.33, 0.75],
      [0.5, 1],
    ],
    raiseSizes: [0.5, 1],
    maxRaises: 2,
  },
  {
    id: 'river-short-stack-all-in',
    tags: ['all-in caps merge sizes'],
    board: '8s 3h 2h 7s 2s',
    oop: 'AA,88,As5s,9h9d,JTs',
    ip: 'KK,77,Ks4s,A8o:0.5,65s',
    pot: 100,
    stack: 40,
    betSizes: [[0.5, 2], [1]],
    raiseSizes: [1],
    maxRaises: 3,
  },
  {
    id: 'river-deep-three-raises',
    tags: ['three raises', 'deep stack'],
    board: 'Kc 9d 6s 4h 2c',
    oop: 'KK,99,AKs,QJs,87s:0.5',
    ip: '66,44,KQs,A9s:0.7,T8s',
    pot: 20,
    stack: 400,
    betSizes: [[0.5], [0.75]],
    raiseSizes: [0.6],
    maxRaises: 3,
  },
  {
    id: 'river-showdown-only',
    tags: ['no bets', 'seat reversal swaps EV exactly', 'ties'],
    board: 'Td 9d 4c 4s Ah',
    oop: 'AK,TT,98s,KQs:0.5,A9o',
    ip: 'AQ,99,JTs,A4s:0.25,KQs',
    pot: 50,
    stack: 100,
    betSizes: [[], []],
    raiseSizes: [],
    maxRaises: 0,
  },
  {
    id: 'river-thirty-hands',
    tags: ['wider ranges'],
    board: 'Kc 8d 5s 3h 2c',
    oop: 'TT+,AQs+,KQs,AJo+',
    ip: '99-66,AJs-A9s,KJs+,QJs,JTs',
    pot: 100,
    stack: 200,
    betSizes: [
      [0.5, 1],
      [0.5, 1],
    ],
    raiseSizes: [1],
    maxRaises: 1,
  },
  {
    id: 'river-one-hand-each',
    tags: ['degenerate ranges'],
    board: 'Jc 7d 5h 3s 2d',
    oop: 'AsKs',
    ip: 'QdQh',
    pot: 40,
    stack: 60,
    betSizes: [[0.5, 1.5], [1]],
    raiseSizes: [1],
    maxRaises: 1,
    exhaustive: true,
  },
  {
    id: 'river-quads-kicker',
    tags: ['ties: board quads, kicker decides or splits'],
    board: '9s 9h 9d 9c 4s',
    oop: 'AKs,AQo:0.5,KQs,44,J8s',
    ip: 'AJs,KTs,QJo:0.7,55,A2s',
    pot: 100,
    stack: 150,
    betSizes: [[0.6], [0.6]],
    raiseSizes: [0.75],
    maxRaises: 1,
  },
  {
    id: 'river-added-wagers-zero-weight',
    tags: ['custom wager lines', 'a zero-weight hand', 'unequal weights'],
    board: 'Qh Td 6c 3s 3d',
    numeric: true,
    oop: 'QQ,AQs:0.5,KJs,76s:0.4',
    ip: 'TT,QJs,A3s:0.3,98s',
    zeroWeight: [[cardId('2c'), cardId('2h')], null],
    pot: 64,
    stack: 200,
    betSizes: [[0.5], [0.5]],
    raiseSizes: [1],
    maxRaises: 2,
    addWagers: [
      { line: ['check'], total: 17 },
      { line: ['bet 32'], total: 130 },
      { line: [], total: 200 },
    ],
    exportOnlyTypeScript: true,
  },
  {
    id: 'river-three-hands',
    tags: ['exhaustive best response', 'blockers'],
    board: 'Ad Kh 8s 5c 2d',
    oop: 'AhQh,KsQs,7d6d',
    ip: 'AsJs,KdTd,9h9c',
    pot: 30,
    stack: 30,
    betSizes: [[1], [1]],
    raiseSizes: [],
    maxRaises: 0,
    exhaustive: true,
  },
];

const turns = [
  {
    id: 'turn-no-raises',
    tags: ['two streets', 'one size'],
    board: 'Qs 8d 7s 2h',
    oop: 'QQ,88,AsKs,Ts9s,JdTd',
    ip: '77,AQs,9s6s,KdQd,J9s:0.5',
    pot: 60,
    stack: 120,
    betSizes: [[0.5], [0.5]],
    raiseSizes: [],
    maxRaises: 0,
    river: { betSizes: [[0.75], [0.75]], raiseSizes: [], maxRaises: 0 },
  },
  {
    id: 'turn-raises-two-sizes',
    tags: ['raises on both streets', 'unequal weights'],
    board: 'Kh Td 4c 4s',
    oop: 'KK:0.5,TT,AKs,QJs:0.75,A4s:0.4',
    ip: '44:0.5,KQs,JTs,98s:0.6,AA:0.25',
    pot: 50,
    stack: 200,
    betSizes: [[0.33, 1], [0.5]],
    raiseSizes: [1],
    maxRaises: 1,
    river: { betSizes: [[0.5], [1]], raiseSizes: [0.75], maxRaises: 1 },
  },
  {
    id: 'turn-all-in-runout',
    tags: ['all-in on the turn, river dealt without betting'],
    board: '9c 6d 5h 2s',
    oop: '99,87s,AsKs,QQ',
    ip: '66,T8s,AdQd,JJ:0.5',
    pot: 100,
    stack: 50,
    betSizes: [[1], [1]],
    raiseSizes: [1],
    maxRaises: 1,
    river: { betSizes: [[1], [1]], raiseSizes: [], maxRaises: 0 },
  },
  {
    id: 'turn-shared-combos',
    tags: ['blockers: same combos in both ranges'],
    board: 'As Jd 7c 3h',
    oop: 'AJs,77,KQs,AKo:0.5',
    ip: 'AJs,77,KQs,T9s',
    pot: 40,
    stack: 100,
    betSizes: [[0.75], [0.75]],
    raiseSizes: [],
    maxRaises: 0,
    river: { betSizes: [[1], [1]], raiseSizes: [1], maxRaises: 1 },
  },
  {
    id: 'turn-straight-board-ties',
    tags: ['ties: four to a straight on board'],
    board: 'Ts Jd Qh Kc',
    oop: 'AQs,99,KQo:0.5,T9s,A2s',
    ip: 'AJs,98s,KK,QJs:0.5,A5s',
    pot: 80,
    stack: 160,
    betSizes: [[0.5], [0.5, 1]],
    raiseSizes: [],
    maxRaises: 0,
    river: { betSizes: [[0.5], [0.5]], raiseSizes: [], maxRaises: 0 },
  },
  {
    id: 'turn-flush-draws',
    tags: ['blockers: river card removes hands', 'flush completes'],
    board: 'Ah 9h 4h 2c',
    oop: 'KhQs,QhJh,AcKc,9s9d,Td8d',
    ip: 'KhTs,JhTh,AdQd,4s4d,8h7c:0.5',
    pot: 60,
    stack: 90,
    betSizes: [[0.66], [0.66]],
    raiseSizes: [1],
    maxRaises: 1,
    river: { betSizes: [[1], [1]], raiseSizes: [], maxRaises: 0 },
  },
  {
    id: 'turn-two-raises-deep',
    tags: ['two raises on the turn'],
    board: '8d 8c 3s Kd',
    oop: 'KK,A8s,QdJd,77',
    ip: '33,K8s:0.5,AdTd,99',
    pot: 20,
    stack: 300,
    betSizes: [[0.5], [0.5]],
    raiseSizes: [0.5],
    maxRaises: 2,
    river: { betSizes: [[0.5], [0.5]], raiseSizes: [], maxRaises: 0 },
  },
  {
    id: 'turn-fifteen-hands',
    tags: ['wider weighted ranges'],
    board: 'Jc 9s 5d 2h',
    oop: 'JJ,99,AJs:0.75,KQs,T8s:0.5',
    ip: '55,QTs,A9s:0.6,KJs,87s:0.4',
    pot: 100,
    stack: 100,
    betSizes: [[0.5], [0.5]],
    raiseSizes: [1],
    maxRaises: 1,
    river: { betSizes: [[0.5], [0.5]], raiseSizes: [], maxRaises: 0 },
  },
];

const flops = [
  {
    id: 'flop-three-streets',
    tags: ['three streets', 'two chance layers'],
    board: 'Ks 7d 2c',
    oop: 'AsKd,QhQd,7s7h,JcTc',
    ip: 'AdAh,KhQs,2s2h,9c8c',
    pot: 20,
    stack: 100,
    betSizes: [[0.5], [0.5]],
    raiseSizes: [],
    maxRaises: 0,
    turn: { betSizes: [[0.5], [0.5]], raiseSizes: [], maxRaises: 0 },
    river: { betSizes: [[0.5], [0.5]], raiseSizes: [], maxRaises: 0 },
    nativeFull: false,
  },
  {
    id: 'flop-all-in-runouts',
    tags: ['all-in on the flop, turn and river dealt without betting'],
    board: 'Th 9h 3c',
    oop: 'AhKh,TsTd,QcJc,5s5d,8h7h',
    ip: 'AcTc,9s9d,KsQs,JhTc:0.5,6h5h',
    pot: 100,
    stack: 60,
    betSizes: [[1], [1]],
    raiseSizes: [],
    maxRaises: 0,
    turn: { betSizes: [[1], [1]], raiseSizes: [], maxRaises: 0 },
    river: { betSizes: [[1], [1]], raiseSizes: [], maxRaises: 0 },
    nativeFull: false,
  },
  {
    id: 'flop-raise-then-check-down',
    tags: ['flop raise', 'later streets without bets'],
    board: 'Qd 8s 4h',
    oop: 'QsQh,8d8c,AdKd,JsTs:0.5',
    ip: '4s4d,AhQc,KsJs,9h7h:0.5',
    pot: 40,
    stack: 200,
    betSizes: [[0.5, 1], [0.75]],
    raiseSizes: [1],
    maxRaises: 1,
    turn: { betSizes: [[], []], raiseSizes: [], maxRaises: 0 },
    river: { betSizes: [[], []], raiseSizes: [], maxRaises: 0 },
    nativeFull: true,
  },
  {
    id: 'flop-monotone-blockers',
    tags: ['blockers: suited board', 'ties'],
    board: 'Ac 8c 5c',
    oop: 'KcQd,AsAd,7c6c,KsKd',
    ip: 'KcJh,AhAd,9c9d,QcJc:0.5',
    pot: 30,
    stack: 45,
    betSizes: [[1], [1]],
    raiseSizes: [],
    maxRaises: 0,
    turn: { betSizes: [[], [1]], raiseSizes: [], maxRaises: 0 },
    river: { betSizes: [[], []], raiseSizes: [], maxRaises: 0 },
    nativeFull: true,
  },
];

// ---------------------------------------------------------------------------
const explicit = (range) =>
  range.map(({ hand, weight }) => cardName(hand[0]) + cardName(hand[1]) + ':' + weight).join(',');
const values = ({ ev, floorEV, exploitability }) => ({ ev, floorEV, exploitability });
const handOf = (text) => [cardId(text.slice(0, 2)), cardId(text.slice(2, 4))];

function riverSpot(c) {
  const board = cards(c.board);
  const ranges = [rangeFromText(c.oop, board), rangeFromText(c.ip, board)];
  (c.zeroWeight ?? []).forEach((hand, p) => hand && ranges[p].push({ hand, weight: 0 }));
  const { pot, stack, betSizes, raiseSizes, maxRaises } = c;
  const spot = { board, ranges, pot, stack, betSizes, raiseSizes, maxRaises };
  if (c.addWagers) spot.addWagers = c.addWagers;
  return spot;
}

function riverGame(id, base, variant, spot, c, salt, sigma) {
  const { root, decisions } = buildTree(spot);
  const hands = spot.ranges.map((r) => r.map((x) => x.hand));
  const lines = new Map(),
    terminals = [];
  (function walk(node, line) {
    if (node.kind !== 'decision') return void terminals.push({ l: line, ...node });
    lines.set(node.id, line);
    node.children.forEach((child, j) => walk(child, [...line, node.actions[j]]));
  })(root, []);
  const game = { spot, root, decisions, hands };
  const back = sigma ? mapCard(inverse(sigma)) : (x) => x;
  const original = spot.board.map(back);
  const externalRows = (d) =>
    hands[d.player].map((hand) =>
      hashMix(salt, lines.get(d.id), original, hand.map(back), d.actions.length),
    );
  const exported = (strategy) =>
    decisions.map((d) => ({
      l: lines.get(d.id),
      b: spot.board,
      p: d.player,
      a: d.actions,
      h: hands[d.player],
      r: Array.from(strategy(d), (row) => Array.from(row)),
    }));
  const policies = [];
  {
    const arena = evaluateArena(game, [{ name: 'external', strategy: externalRows }]);
    const [profile] = arena.profiles;
    policies.push({
      name: 'external',
      salt,
      sigma: sigma ?? null,
      states: decisions.map((d) => ({ l: lines.get(d.id), b: spot.board, p: d.player, a: d.actions })),
      engine: [
        {
          evaluator: 'evaluateArena',
          ev: profile.selfEV,
          floorEV: profile.floorEV,
          exploitability: profile.exploitability,
        },
      ],
    });
  }
  if (!variant) {
    const solvers = [['solveRiver', solveRiver]];
    if (hasRiverWasm()) solvers.push(['solveRiverWasm', solveRiverWasm]);
    for (const [name, solve] of solvers) {
      let sol;
      try {
        sol = solve(spot, 30);
      } catch (error) {
        policies.push({ name, skipped: String(error.message) });
        continue;
      }
      const [profile] = evaluateArena(sol, [{ name, strategy: sol.strategy }]).profiles;
      policies.push({
        name,
        decisions: exported(sol.strategy),
        engine: [
          { evaluator: name + ' report', ...values(sol) },
          {
            evaluator: 'evaluateArena',
            ev: profile.selfEV,
            floorEV: profile.floorEV,
            exploitability: profile.exploitability,
          },
        ],
      });
    }
    if (c.id === 'river-akq-analytic') {
      const sol = solveRiver(spot, 4000);
      policies.push({
        name: 'solveRiver 4000 updates (convergence, reported separately)',
        convergence: { analyticValue: [75, 25] },
        decisions: exported(sol.strategy),
        engine: [{ evaluator: 'solveRiver report', ...values(sol) }],
      });
    }
    if (binary && !c.exportOnlyTypeScript) {
      try {
        const { pot, stack, betSizes, raiseSizes, maxRaises } = c;
        const { solution } = solveFreshRiverNative(
          { board: c.board, oop: c.oop, ip: c.ip, pot, stack, betSizes, raiseSizes, maxRaises },
          { binary, iterations: 16 },
        );
        policies.push({
          name: 'native fresh river',
          decisions: solution.decisions.map((d) => ({
            l: d.line,
            b: spot.board,
            p: d.player,
            a: d.actions,
            h: solution.hands[d.player],
            r: d.rows,
          })),
          engine: [{ evaluator: 'native report', ...values(solution) }],
        });
      } catch (error) {
        policies.push({ name: 'native fresh river', skipped: String(error.message).split('\n')[0] });
      }
    } else if (!c.exportOnlyTypeScript)
      policies.push({ name: 'native fresh river', skipped: nativeNote });
  }
  emit({
    kind: 'game',
    id,
    base,
    variant,
    tags: c.tags,
    exhaustive: !!c.exhaustive && !variant,
    board: spot.board,
    pot: spot.pot,
    stack: spot.stack,
    menus: [{ betSizes: spot.betSizes, raiseSizes: spot.raiseSizes, maxRaises: spot.maxRaises }],
    addWagers: spot.addWagers ?? [],
    ranges: spot.ranges,
    engineTerminals: terminals,
    policies,
  });
}

const sigmas = [
  [1, 2, 3, 0],
  [3, 2, 0, 1],
  [2, 0, 1, 3],
];
river.forEach((c, i) => {
  const spot = riverSpot(c);
  riverGame(c.id, c.id, null, spot, c, c.id);
  // Suit permutation: the same game after relabeling suits, scored with the same policy.
  const sigma = sigmas[i % sigmas.length],
    f = mapCard(sigma);
  const permuted = {
    ...spot,
    board: spot.board.map(f),
    ranges: spot.ranges.map((r) => r.map(({ hand, weight }) => ({ hand: hand.map(f), weight }))),
  };
  riverGame(c.id + '/suits', c.id, 'suits', permuted, c, c.id, sigma);
  // Seat reversal: ranges and per-seat bet menus trade places. Custom wager lines are seat-specific.
  if (!c.addWagers) {
    const reversed = {
      ...spot,
      ranges: [spot.ranges[1], spot.ranges[0]],
      betSizes: [spot.betSizes[1], spot.betSizes[0]],
    };
    riverGame(c.id + '/seats', c.id, 'seats', reversed, c, c.id + '/seats');
  }
});

// ---------------------------------------------------------------------------
// Turn and flop games use the wide solver. Its replay accepts any policy.
/** Insert the dealt cards where a street closes, as inspect() expects. */
function withCards(line, board, start) {
  const out = [];
  let dealt = start,
    checked = false;
  for (const action of line) {
    out.push(action);
    const closes = action === 'call' || (action === 'check' && checked);
    if (action === 'check') checked = true;
    if (closes) {
      checked = false;
      if (dealt < board.length) out.push(cardName(board[dealt++]));
    }
  }
  return out;
}

function wideGame(id, base, variant, c, salt, sigma) {
  const flop = !!c.turn;
  const solve = flop ? solveWideFlop : solveWideTurn;
  const board = cards(c.board);
  const ranges = [rangeFromText(c.oop, board), rangeFromText(c.ip, board)];
  const { pot, stack, betSizes, raiseSizes, maxRaises } = c;
  const menu = { board: c.board, oop: c.oop, ip: c.ip, pot, stack, betSizes, raiseSizes, maxRaises };
  const config = { ...menu, river: c.river, ...(flop ? { turn: c.turn } : {}) };
  const back = sigma ? mapCard(inverse(sigma)) : (x) => x;
  const policies = [];
  const backends = ['typescript', ...(hasWideWasm() ? ['wasm'] : [])];
  let states = null;
  for (const backend of variant ? ['typescript'] : backends) {
    const result = solve({ ...config, iterations: variant ? 1 : 6, backend });
    // Record every decision the evaluator visits. Returning null keeps Riffle's policy.
    const seen = new Map();
    const replayed = result.replay((s) => {
      const key = s.line.join('/') + '|' + s.board.join(',');
      if (!seen.has(key))
        seen.set(key, { l: [...s.line], b: [...s.board], p: s.player, a: [...s.actions] });
      return null;
    });
    states ??= [...seen.values()];
    if (!variant) {
      policies.push({
        name: 'wide ' + backend,
        decisions: [...seen.values()].map((s) => {
          const view = result.inspect(withCards(s.l, s.b, board.length));
          return { ...s, h: view.rows.map((row) => row.hand), r: view.rows.map((row) => row.mix) };
        }),
        engine: [
          { evaluator: 'wide ' + backend + ' report', ...values(result) },
          { evaluator: 'replay', ...values(replayed) },
        ],
      });
    }
    if (backend === 'typescript') {
      const external = result.replay((s) => {
        const original = s.board.map(back);
        const out = new Float64Array(s.hands.length * s.actions.length);
        s.hands.forEach((hand, k) =>
          out.set(hashMix(salt, s.line, original, hand.map(back), s.actions.length), k * s.actions.length),
        );
        return out;
      });
      policies.unshift({
        name: 'external',
        salt,
        sigma: sigma ?? null,
        states,
        engine: [{ evaluator: 'replay(external)', ...values(external) }],
      });
    }
  }
  if (!variant) {
    const name = 'native wide';
    if (!binary) policies.push({ name, skipped: nativeNote });
    else if (states.length > 20000 && !c.nativeFull)
      policies.push({ name, skipped: 'policy export limited to 20,000 decisions per game' });
    else {
      try {
        const paths = states.map((s) => withCards(s.l, s.b, board.length));
        const result = solveWideNative({ ...config, iterations: 6, inspect: paths }, { binary });
        policies.push({
          name,
          decisions: states.map((s, i) => {
            const policy = result.policies[i];
            if (policy.player !== s.p || policy.actions.join() !== s.a.join())
              throw new Error('native menu differs at ' + paths[i].join(' '));
            return {
              ...s,
              h: policy.rows.map((row) => handOf(row[0])),
              r: policy.rows.map((row) => row.slice(1)),
            };
          }),
          // The native process prints 12 significant digits.
          engine: [{ evaluator: 'native report', ...values(result) }],
        });
      } catch (error) {
        policies.push({ name, skipped: String(error.message).split('\n')[0] });
      }
    }
  }
  emit({
    kind: 'game',
    id,
    base,
    variant,
    tags: c.tags,
    exhaustive: false,
    board,
    pot,
    stack,
    menus: [
      { betSizes, raiseSizes, maxRaises },
      ...(flop ? [c.turn] : []),
      c.river,
    ],
    addWagers: [],
    ranges,
    engineTerminals: null,
    policies,
  });
}

[...turns, ...flops].forEach((c, i) => {
  wideGame(c.id, c.id, null, c, c.id);
  const board = cards(c.board);
  const ranges = [rangeFromText(c.oop, board), rangeFromText(c.ip, board)];
  const sigma = sigmas[(i + 1) % sigmas.length],
    f = mapCard(sigma);
  const relabel = (range) =>
    explicit(range.map(({ hand, weight }) => ({ hand: hand.map(f), weight })));
  wideGame(
    c.id + '/suits',
    c.id,
    'suits',
    { ...c, board: board.map(f).map(cardName).join(' '), oop: relabel(ranges[0]), ip: relabel(ranges[1]) },
    c.id,
    sigma,
  );
  const swap = (m) => m && { ...m, betSizes: [m.betSizes[1], m.betSizes[0]] };
  wideGame(
    c.id + '/seats',
    c.id,
    'seats',
    { ...c, oop: c.ip, ip: c.oop, betSizes: [c.betSizes[1], c.betSizes[0]], turn: swap(c.turn), river: swap(c.river) },
    c.id + '/seats',
  );
});

// ---------------------------------------------------------------------------
// Malformed inputs must be refused before any value is reported.
const good = riverSpot(river[5]);
const goodGame = { spot: good, ...buildTree(good), hands: good.ranges.map((r) => r.map((x) => x.hand)) };
const uniform = (d) => goodGame.hands[d.player].map(() => d.actions.map(() => 1 / d.actions.length));
const broken = (edit) => (d) => {
  const rows = uniform(d);
  return d.id === 1 ? edit(rows, d) : rows;
};
const wideGood = { ...turns[0], iterations: 1, backend: 'typescript' };
const hand = (a, b) => ({ hand: [cardId(a), cardId(b)], weight: 1 });
const malformed = [
  ['river: duplicate board card', () => validateSpot({ ...good, board: [...good.board.slice(0, 4), good.board[0]] }, 1)],
  ['river: four board cards', () => validateSpot({ ...good, board: good.board.slice(0, 4) }, 1)],
  ['river: board card id 52', () => validateSpot({ ...good, board: [...good.board.slice(0, 4), 52] }, 1)],
  ['river: hand uses a board card', () => validateSpot({ ...good, ranges: [[{ hand: [good.board[0], 1], weight: 1 }], good.ranges[1]] }, 1)],
  ['river: hand repeats a card', () => validateSpot({ ...good, ranges: [[{ hand: [1, 1], weight: 1 }], good.ranges[1]] }, 1)],
  ['river: duplicate hand in a range', () => validateSpot({ ...good, ranges: [[hand('Ac', 'Kc'), hand('Kc', 'Ac')], good.ranges[1]] }, 1)],
  ['river: negative weight', () => validateSpot({ ...good, ranges: [[{ ...hand('Ac', 'Kc'), weight: -1 }], good.ranges[1]] }, 1)],
  ['river: NaN weight', () => validateSpot({ ...good, ranges: [[{ ...hand('Ac', 'Kc'), weight: NaN }], good.ranges[1]] }, 1)],
  ['river: zero total weight', () => validateSpot({ ...good, ranges: [[{ ...hand('Ac', 'Kc'), weight: 0 }], good.ranges[1]] }, 1)],
  ['river: every pair of hands blocked', () => validateSpot({ ...good, ranges: [[hand('Ac', 'Kc')], [hand('Ac', 'Kd')]] }, 1)],
  ['river: one range missing', () => validateSpot({ ...good, ranges: [good.ranges[0]] }, 1)],
  ['river: zero pot', () => validateSpot({ ...good, pot: 0 }, 1)],
  ['river: negative stack', () => validateSpot({ ...good, stack: -5 }, 1)],
  ['river: infinite stack', () => validateSpot({ ...good, stack: Infinity }, 1)],
  ['river: negative bet size', () => validateSpot({ ...good, betSizes: [[-0.5], [1]] }, 1)],
  ['river: NaN raise size', () => validateSpot({ ...good, raiseSizes: [NaN] }, 1)],
  ['river: fractional raise cap', () => validateSpot({ ...good, maxRaises: 1.5 }, 1)],
  ['river: zero iterations', () => solveRiver(good, 0)],
  ['river: wager line through a terminal', () => buildTree({ ...good, addWagers: [{ line: ['check', 'check'], total: 10 }] })],
  ['river: wager above the stack', () => buildTree({ ...good, addWagers: [{ line: [], total: good.stack + 1 }] })],
  ['river: short raise that is not all-in', () => buildTree({ ...good, addWagers: [{ line: ['bet 20'], total: 30 }] })],
  ['arena: no policies', () => evaluateArena(goodGame, [])],
  ['arena: duplicate policy names', () => evaluateArena(goodGame, [{ name: 'a', strategy: uniform }, { name: 'a', strategy: uniform }])],
  ['arena: a missing hand row', () => evaluateArena(goodGame, [{ name: 'a', strategy: broken((rows) => rows.slice(1)) }])],
  ['arena: a missing action', () => evaluateArena(goodGame, [{ name: 'a', strategy: broken((rows) => rows.map((r) => r.slice(1))) }])],
  ['arena: negative probability', () => evaluateArena(goodGame, [{ name: 'a', strategy: broken((rows) => rows.map((r) => r.map((_, j) => (j === 0 ? -0.5 : 1.5 / (r.length - 1))))) }])],
  ['arena: probabilities sum to 1.01', () => evaluateArena(goodGame, [{ name: 'a', strategy: broken((rows) => rows.map((r) => r.map((p, j) => p + (j === 0 ? 0.01 : 0)))) }])],
  ['arena: NaN probability', () => evaluateArena(goodGame, [{ name: 'a', strategy: broken((rows) => rows.map((r) => r.map(() => NaN))) }])],
  ['wide: unknown card', () => solveWideTurn({ ...wideGood, board: 'Qs 8d 7s 2x' })],
  ['wide: repeated board card', () => solveWideTurn({ ...wideGood, board: 'Qs 8d 7s Qs' })],
  ['wide: five cards given to the turn solver', () => solveWideTurn({ ...wideGood, board: 'Qs 8d 7s 2h 3c' })],
  ['wide: invalid range text', () => solveWideTurn({ ...wideGood, oop: 'QQ,ZZ' })],
  ['wide: weight above one', () => solveWideTurn({ ...wideGood, oop: 'QQ:1.5' })],
  ['wide: missing river menu', () => solveWideTurn({ ...wideGood, river: undefined })],
  ['wide: negative pot', () => solveWideTurn({ ...wideGood, pot: -60 })],
  ['wide: unknown backend', () => solveWideTurn({ ...wideGood, backend: 'gpu' })],
  ['wide: replay with a non-function', () => solveWideTurn(wideGood).replay({})],
  ['wide: policy with a wrong row count', () => solveWideTurn(wideGood).replay(() => new Float64Array(1))],
  ['wide: policy with negative probabilities', () => solveWideTurn(wideGood).replay((s) => new Float64Array(s.hands.length * s.actions.length).fill(-1))],
  ['wide: policy with NaN', () => solveWideTurn(wideGood).replay((s) => new Float64Array(s.hands.length * s.actions.length).fill(NaN))],
  ['wide: inspect a blocked river card', () => solveWideTurn(wideGood).inspect(['check', 'check', 'Qs'])],
  ['wide: inspect an unknown action', () => solveWideTurn(wideGood).inspect(['bet 999'])],
  ['wide: inspect past a terminal', () => solveWideTurn(wideGood).inspect(['bet 30', 'fold', 'check'])],
];
if (binary) {
  const fresh = { board: 'Qs Jh 5d 3c 2h', oop: 'QQ,JJ', ip: '55,33', pot: 60, stack: 180, betSizes: [[0.5], [0.5]], raiseSizes: [1], maxRaises: 1 };
  malformed.push(
    ['native wrapper: zero threads', () => solveWideNative({ ...turns[0], iterations: 1 }, { binary, threads: 0 })],
    ['native wrapper: exponent notation', () => solveWideNative({ ...turns[0], pot: 1e21, iterations: 1 }, { binary })],
    ['native wrapper: one iteration for a fresh river', () => solveFreshRiverNative(fresh, { binary, iterations: 1 })],
    ['native: repeated board card', () => solveFreshRiverNative({ ...fresh, board: 'Qs Jh 5d 3c Qs' }, { binary, iterations: 2 })],
    ['native: unknown range text', () => solveFreshRiverNative({ ...fresh, oop: 'QQ,ZZ' }, { binary, iterations: 2 })],
    ['native: every hand blocked by the board', () => solveFreshRiverNative({ ...fresh, oop: 'QsJh' }, { binary, iterations: 2 })],
    ['native: wide solve with an unknown card', () => solveWideNative({ ...turns[0], board: 'Qs 8d 7s 2x', iterations: 1 }, { binary })],
  );
}
const refusals = malformed.map(([name, attempt]) => {
  try {
    const value = attempt();
    return { name, refused: false, detail: 'returned ' + JSON.stringify(value)?.slice(0, 80) };
  } catch (error) {
    const first = String(error.message).split('\n')[0];
    const text = binary ? first.split(resolve(binary)).join('solve').split(binary).join('solve') : first;
    return { name, refused: true, detail: (error.name + ': ' + text).slice(0, 160) };
  }
});
if (binary) {
  // Raw process checks: garbage must end with a nonzero status, never a signal.
  const raw = [
    ['native process: unknown mode', ['--nonsense'], ''],
    ['native process: truncated wide request', ['--wide'], '4\nQs 8d 7s 2h\n'],
    ['native process: binary garbage on the batch protocol', [], Buffer.from([1, 2, 3, 4, 5, 6, 7])],
    ['native process: fresh river with missing arguments', ['--fresh', 'Qs Jh 5d 3c 2h'], ''],
    ['native process: fresh river with non-numeric pot', ['--fresh', 'Qs Jh 5d 3c 2h', 'QQ', '55', 'abc', '100', '0.5', '0.5', '-', '0', '8'], ''],
  ];
  for (const [name, argv, input] of raw) {
    const run = spawnSync(binary, argv, { input, timeout: 20000 });
    const refused = run.status !== null && run.status !== 0 && run.signal === null;
    refusals.push({
      name,
      refused,
      detail: `status ${run.status}, signal ${run.signal}, stderr ${String(run.stderr).trim().split('\n')[0].slice(0, 100)}`,
    });
  }
}
emit({ kind: 'malformed', native: binary ? 'tested' : nativeNote, results: refusals });
if (scratch) rmSync(scratch, { recursive: true, force: true });
