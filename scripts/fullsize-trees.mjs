// Full-size flop trees for the comparison in research/solver/fullsize.md: heads-up, 100
// big blinds, three streets. Writes a tree file; solves nothing.
//
//   node --import tsx scripts/fullsize-trees.mjs --development > dev.json
//   node --import tsx scripts/fullsize-trees.mjs --seed N [--per-shape K] [--shapes A,B]
//        [--exclude FILE,FILE] [--purpose measured] > fresh.json
//   node --import tsx scripts/fullsize-trees.mjs --boards "SRPM=Ks 7d 2c;3BPM=Td 9d 6h" > own.json
//   node --import tsx scripts/fullsize-trees.mjs --shapes        (lists the shapes)
//
// A shape is a situation (pot, stack, both ranges) and a bet menu for each street in
// Riffle's convention (research/solver/river.ts `buildTree`): a bet is a share of the pot at
// the start of the street's betting round, a raise is the call plus a share of the pot after
// the call, amounts are rounded to whole chips, a wager that passes the stack is the stack,
// and `maxRaises` caps the raises on a street. ALLIN is a share no stack survives.
//
// --seed draws K flops per shape from the given seed. A drawn flop is skipped if it equals,
// up to a relabeling of suits, an earlier one of this file, a development flop of this
// script, or the first three cards of any board in the files named by --exclude (tree files
// of any earlier run: every "board" in them is read).
//
// For every tree the file states its shape: decisions per street, decisions and policy
// entries over all runouts, live hands, and what the tree should need in memory by each
// solver's storage rule (an estimate; the measured figures are in the run's tables).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { abstractTree } from './peers2-tree.mjs';

const HERE = fileURLToPath(import.meta.url);
export const ALLIN = 1000;
const A = ALLIN;
const menu = (oop, ip, raiseSizes, maxRaises) => ({ betSizes: [oop, ip], raiseSizes, maxRaises });

// Ranges. The two README situations use the ranges their authors published; the single-raised
// pot is a button open against a big-blind call, written for this benchmark.
const PFS_OOP = '66+,A8s+,A5s-A4s,AJo+,K9s+,KQo,QTs+,JTs,96s+,85s+,75s+,65s,54s';
const PFS_IP = 'QQ-22,AQs-A2s,ATo+,K5s+,KJo+,Q8s+,J8s+,T7s+,96s+,86s+,75s+,64s+,53s+';
const TEXAS_OOP =
  'AA,KK,QQ,JJ,TT,99:0.75,88:0.75,77:0.5,66:0.25,55:0.25,AK,AQs,AQo:0.75,AJs,AJo:0.5,ATs:0.75,A6s:0.25,A5s:0.75,A4s:0.75,A3s:0.5,A2s:0.5,KQs,KQo:0.5,KJs,KTs:0.75,K5s:0.25,K4s:0.25,QJs:0.75,QTs:0.75,Q9s:0.5,JTs:0.75,J9s:0.75,J8s:0.75,T9s:0.75,T8s:0.75,T7s:0.75,98s:0.75,97s:0.75,96s:0.5,87s:0.75,86s:0.5,85s:0.5,76s:0.75,75s:0.5,65s:0.75,64s:0.5,54s:0.75,53s:0.5,43s:0.5';
const TEXAS_IP =
  'QQ:0.5,JJ:0.75,TT,99,88,77,66,55,44,33,22,AKo:0.25,AQs,AQo:0.75,AJs,AJo:0.75,ATs,ATo:0.75,A9s,A8s,A7s,A6s,A5s,A4s,A3s,A2s,KQ,KJ,KTs,KTo:0.5,K9s,K8s,K7s,K6s,K5s,K4s:0.5,K3s:0.5,K2s:0.5,QJ,QTs,Q9s,Q8s,Q7s,JTs,JTo:0.5,J9s,J8s,T9s,T8s,T7s,98s,97s,96s,87s,86s,76s,75s,65s,64s,54s,53s,43s';
const BB_CALL =
  'JJ:0.5,TT:0.75,99-22,AQs:0.5,AJs:0.75,ATs-A6s,A5s:0.5,A4s-A2s,KQs:0.75,KJs-K2s,QJs-Q4s,JTs-J6s,T9s-T6s,98s-96s,87s-85s,76s-74s,65s-63s,54s-53s,43s,AQo:0.5,AJo-A8o,A5o-A4o,KQo-K9o,QJo-Q9o,JTo-J9o,T9o-T8o,98o';
const BTN_OPEN =
  '22+,A2s+,K2s+,Q4s+,J6s+,T6s+,96s+,85s+,75s+,64s+,54s,A2o+,K9o+,Q9o+,J9o+,T9o,98o';

export const SHAPES = {
  // TexasSolver's published speed benchmark (its benchmark/benchmark_texassolver.txt): pot 10,
  // stack 95, pot-size bets, half-pot raises and an all-in at every decision. Not carried
  // over: in its file the seat in position has no all-in on the turn (here only its turn
  // bet is without one; raise sizes are one list for both seats in Riffle's menus).
  TXB: {
    name: "TexasSolver's README benchmark spot",
    size: 'medium',
    pot: 10,
    stack: 95,
    oop: TEXAS_OOP,
    ip: TEXAS_IP,
    flop: menu([1, A], [1, A], [0.5, A], 4),
    turn: menu([1, A], [1], [0.5, A], 4),
    river: menu([1, A], [1, A], [0.5, A], 4),
    budgetsMs: [30000, 120000],
    board: 'Qs Jh 2h',
  },
  // postflop-solver's README example situation (examples/basic.rs): pot 200, stack 900, a
  // three-bet pot at 100 big blinds, its two ranges and its flop. Its menu ("60%, e, a" bets,
  // "2.5x" raises, all-in and merging thresholds) is not a list of pot shares: the 60% bet
  // and the all-in are kept, the raise is half the pot after the call, the geometric size
  // and the thresholds are left out. Its example starts on the turn; this starts on the flop.
  '3BPM': {
    name: "three-bet pot, medium menu (postflop-solver's README situation)",
    size: 'medium',
    pot: 200,
    stack: 900,
    oop: PFS_OOP,
    ip: PFS_IP,
    flop: menu([0.6], [0.6], [0.5], 2),
    turn: menu([0.6, A], [0.6, A], [0.5, A], 2),
    river: menu([0.6, A], [0.6, A], [0.5, A], 2),
    budgetsMs: [30000, 120000],
    board: 'Td 9d 6h',
  },
  '3BPL': {
    name: 'three-bet pot, large menu',
    size: 'large',
    pot: 200,
    stack: 900,
    oop: PFS_OOP,
    ip: PFS_IP,
    flop: menu([0.33, 0.75], [0.33, 0.75], [0.5, A], 3),
    turn: menu([0.5, 1, A], [0.5, 1, A], [0.5, A], 3),
    river: menu([0.5, 1, A], [0.5, 1, A], [0.5, A], 3),
    budgetsMs: [60000, 240000],
    board: 'Ah 8s 4d',
  },
  // Button opens to 2.5 big blinds, big blind calls: pot 5.5, stacks 97.5 behind, 20 chips to
  // the big blind. The big blind has no lead on the flop, as in common practice. Both ranges
  // are wide (about 450 and 500 live hands), so a menu costs two to three times the memory
  // it costs in a three-bet pot: one size a street is already a medium tree.
  SRPM: {
    name: 'single-raised pot, button against big blind, medium menu',
    size: 'medium',
    pot: 110,
    stack: 1950,
    oop: BB_CALL,
    ip: BTN_OPEN,
    flop: menu([], [0.33], [0.5], 1),
    turn: menu([0.75], [0.75], [0.5], 1),
    river: menu([0.75], [0.75], [0.5], 1),
    budgetsMs: [30000, 120000],
    board: 'Ks 7d 2c',
  },
  SRPL: {
    name: 'single-raised pot, button against big blind, large menu',
    size: 'large',
    pot: 110,
    stack: 1950,
    oop: BB_CALL,
    ip: BTN_OPEN,
    flop: menu([], [0.33, 0.75], [0.5], 1),
    turn: menu([0.75], [0.75], [0.5], 1),
    river: menu([0.75], [0.75, A], [0.5], 1),
    budgetsMs: [60000, 240000],
    board: 'Jc 8h 5s',
  },
  // Two sizes on every street of a single-raised pot. Listed for its size only: no solver
  // here can hold it in the memory this work was allowed. Not part of --development or
  // --seed unless named with --shapes.
  SRPX: {
    name: 'single-raised pot, two sizes a street (beyond this machine)',
    size: 'beyond',
    pot: 110,
    stack: 1950,
    oop: BB_CALL,
    ip: BTN_OPEN,
    flop: menu([], [0.33, 0.75], [0.5], 2),
    turn: menu([0.5], [0.5, 1], [0.5], 2),
    river: menu([0.5, 1], [0.5, 1, A], [0.5, A], 2),
    budgetsMs: [120000, 480000],
    board: 'Jc 8h 5s',
  },
};

const RANKS = '23456789TJQKA';
const SUITS = 'shdc';
const id = (card) => RANKS.indexOf(card[0]) * 4 + SUITS.indexOf(card[1]);
const cardsOf = (board) => board.trim().split(/\s+/);

/** A flop up to a relabeling of suits: the smallest text over all 24 relabelings. */
export function canonical(board) {
  const cards = cardsOf(board).slice(0, 3);
  assert.ok(cards.length === 3 && cards.every((c) => /^[2-9TJQKA][shdc]$/.test(c)), 'not a flop: ' + board);
  let best = null;
  const perms = [];
  const walk = (left, done) => (left.length ? left.forEach((s, i) => walk(left.filter((_, j) => j !== i), done + s)) : perms.push(done));
  walk([...SUITS], '');
  for (const perm of perms) {
    const text = cards.map((c) => c[0] + perm[SUITS.indexOf(c[1])]).sort().join('');
    if (best === null || text < best) best = text;
  }
  return best;
}

/** Every flop named by a "board" in a JSON file, canonical. */
function flopsIn(file) {
  const found = new Set();
  const visit = (x) => {
    if (Array.isArray(x)) return x.forEach(visit);
    if (!x || typeof x !== 'object') return;
    for (const [key, value] of Object.entries(x)) {
      if (key === 'board' && typeof value === 'string' && cardsOf(value).length >= 3) found.add(canonical(value));
      else visit(value);
    }
  };
  visit(JSON.parse(readFileSync(file, 'utf8')));
  return found;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawFlop(random) {
  const deck = [];
  for (const r of RANKS) for (const s of SUITS) deck.push(r + s);
  const cards = [];
  for (let i = 0; i < 3; i++) cards.push(deck.splice(Math.floor(random() * deck.length), 1)[0]);
  // Highest rank first, as boards are usually written.
  return cards.sort((a, b) => id(b) - id(a)).join(' ');
}

export function configOf(shape, board) {
  return { board, oop: shape.oop, ip: shape.ip, pot: shape.pot, stack: shape.stack, ...shape.flop, turn: shape.turn, river: shape.river };
}

/**
 * The size of a tree, from Riffle's own abstract tree and both ranges. Nothing is solved.
 * `estimate` applies each solver's storage rule as read from its source; see fullsize.md.
 */
export async function shapeOf(config) {
  const t = await abstractTree(config);
  // Per street and seat: decisions with a choice, their actions, and Riffle's column counts.
  const zero = () => [0, 1, 2].map(() => [0, 0]);
  const choices = zero(), actions = zero(), wide = zero(), compact = zero(), packed = zero();
  let transitions = 0, rivers = 0, allIns = 0, most = 0;
  (function walk(node) {
    const a = node.actions.length, s = node.street, p = node.player;
    most = Math.max(most, a);
    if (a > 1) {
      choices[s][p]++;
      actions[s][p] += a;
      wide[s][p] += 3 * a;
      compact[s][p] += 2 * a - 1;
      packed[s][p] += a - 1;
    }
    for (const child of node.children) {
      if (child.deal) {
        if (s === 0) transitions++;
        else rivers++;
        walk(child.child);
      } else if (child.end === 'showdown' && child.runout > 0) allIns++;
      else if (!child.end) walk(child);
    }
  })(t.root);
  const board = t.cards;
  const hands = t.ranges.map((range) => range.map(({ hand, weight }) => ({ a: hand[0], b: hand[1], weight })));
  const dead = new Set(board);
  const deck = [...Array(52).keys()].filter((c) => !dead.has(c));
  // Live hands of a seat once `gone` cards have been dealt.
  const count = hands.map((seat) => {
    const one = new Array(52).fill(0), two = new Map();
    for (const h of seat) {
      one[h.a]++;
      one[h.b]++;
      two.set(h.a * 52 + h.b, 1);
    }
    return (c, r) => seat.length - one[c] - (r === undefined ? 0 : one[r] - (two.has(Math.min(c, r) * 52 + Math.max(c, r)) ? 1 : 0));
  });
  // Riffle's suit rule (wideNative.hpp `findSwaps`, `build`): two suits are alike when the
  // board holds the same ranks in both and both ranges are unchanged by swapping them. A card
  // is stored once for its lowest alike suit, unless the turn card's suit is one of the two.
  const mask = [0, 1, 2, 3].map((s) => board.filter((c) => c % 4 === s).reduce((m, c) => m | (1 << (c >> 2)), 0));
  const swap = (c, s, t2) => (c % 4 === s ? c + t2 - s : c % 4 === t2 ? c + s - t2 : c);
  const alike = [0, 1, 2, 3].map((a) => [0, 1, 2, 3].map((b) => {
    if (a === b || mask[a] !== mask[b]) return false;
    return hands.every((seat) => {
      const weights = new Map(seat.map((h) => [Math.min(h.a, h.b) * 52 + Math.max(h.a, h.b), h.weight]));
      return seat.every((h) => {
        const x = swap(h.a, a, b), y = swap(h.b, a, b);
        return weights.get(Math.min(x, y) * 52 + Math.max(x, y)) === h.weight;
      });
    });
  }));
  const stored = (c, fixed) => {
    for (let s = 0; s < c % 4; s++) if (alike[c % 4][s] && fixed !== c % 4 && fixed !== s) return false;
    return true;
  };
  const width = (n) => (n + 7) & ~7;
  let entries = 0, storedEntries = 0, riffle = 0, turnsStored = 0, riversStored = 0;
  const add = (street, live, weight, kept) => {
    for (const p of [0, 1]) {
      entries += weight * actions[street][p] * live[p];
      if (!kept) continue;
      storedEntries += actions[street][p] * live[p];
      riffle += width(live[p]) * (street < 2 ? 4 * wide[street][p] : 4 * compact[2][p] + 2 * packed[2][p]);
    }
  };
  add(0, hands.map((seat) => seat.length), 1, true);
  for (const c of deck) {
    const turnKept = stored(c, -1);
    if (turnKept) turnsStored++;
    add(1, [0, 1].map((p) => count[p](c)), 1, turnKept);
    for (const r of deck) {
      if (r === c) continue;
      const kept = turnKept && stored(r, c % 4);
      if (kept) riversStored++;
      add(2, [0, 1].map((p) => count[p](c, r)), 1, kept);
    }
  }
  const decisions = t.counts;
  const MiB = (bytes) => Math.round(bytes / 1048576);
  return {
    hands: hands.map((seat) => seat.length),
    decisions,
    ends: t.ends,
    showdownLines: t.listing.filter((x) => x.includes('|showdown|')).length,
    wagerLines: t.lines.length,
    mostActions: most,
    allInsBeforeRiver: allIns,
    turnSubtrees: transitions,
    riverSubtrees: rivers,
    runouts: [1, deck.length, deck.length * (deck.length - 1)],
    runoutsStored: [1, turnsStored, riversStored],
    physicalDecisions: decisions[0] + deck.length * decisions[1] + deck.length * (deck.length - 1) * decisions[2],
    policyEntries: entries,
    policyEntriesStored: storedEntries,
    estimate: {
      // Riffle, compact storage: flop and turn 12 bytes an entry; river 4(2a-1) + 2(a-1) bytes
      // a hand at a decision of a actions; hand rows padded to a multiple of eight.
      riffleMiB: MiB(riffle),
      // postflop-solver: a regret and a strategy sum per entry, 32-bit or 16-bit.
      postflopMiB: MiB(8 * storedEntries),
      postflop16MiB: MiB(4 * storedEntries),
    },
  };
}

async function tree(key, number, board) {
  const shape = SHAPES[key];
  assert.ok(shape, 'unknown shape ' + key);
  const config = configOf(shape, board);
  return {
    id: key + String(number).padStart(2, '0'),
    peer: 'fullsize',
    street: 'flop',
    shapeKey: key,
    shapeName: shape.name,
    size: shape.size,
    budgetsMs: shape.budgetsMs,
    config,
    shape: await shapeOf(config),
  };
}

function option(argv, name) {
  const at = argv.indexOf(name);
  return at < 0 ? undefined : argv[at + 1] ?? '';
}

if (process.argv[1] === HERE) {
  const argv = process.argv.slice(2);
  const keys = (option(argv, '--shapes') || Object.keys(SHAPES).filter((k) => SHAPES[k].size !== 'beyond').join(',')).split(',').filter(Boolean);
  if (argv.includes('--shapes') && !option(argv, '--shapes')) {
    for (const [key, s] of Object.entries(SHAPES)) console.log(key.padEnd(5), s.size.padEnd(7), 'pot', s.pot, 'stack', s.stack, '-', s.name);
    process.exit(0);
  }
  const out = { format: 1, generator: 'scripts/fullsize-trees.mjs', allIn: ALLIN, panel: [] };
  const development = new Set(Object.values(SHAPES).map((s) => canonical(s.board)));
  if (argv.includes('--development')) {
    out.purpose = 'development';
    for (const key of keys) out.panel.push(await tree(key, 0, SHAPES[key].board));
  } else if (option(argv, '--boards')) {
    out.purpose = option(argv, '--purpose') || 'development';
    const seen = {};
    for (const item of option(argv, '--boards').split(';').filter((x) => x.trim())) {
      const [key, board] = item.split('=').map((x) => x.trim());
      seen[key] = (seen[key] ?? 0) + 1;
      out.panel.push(await tree(key, seen[key], cardsOf(board).join(' ')));
    }
  } else if (option(argv, '--seed')) {
    const seed = Number(option(argv, '--seed'));
    assert.ok(Number.isSafeInteger(seed) && seed >= 0, 'the seed is a whole number');
    const each = Number(option(argv, '--per-shape') || 1);
    assert.ok(Number.isSafeInteger(each) && each >= 1 && each <= 99);
    out.purpose = option(argv, '--purpose') || 'measured';
    out.seed = seed;
    const taken = new Set(development);
    const files = (option(argv, '--exclude') || '').split(',').filter(Boolean);
    for (const file of files) for (const flop of flopsIn(file)) taken.add(flop);
    out.excluded = { files: files.map((f) => f.split('/').at(-1)), flops: taken.size };
    const random = mulberry32(seed);
    for (let k = 1; k <= each; k++)
      for (const key of keys) {
        let board;
        do board = drawFlop(random);
        while (taken.has(canonical(board)));
        taken.add(canonical(board));
        out.panel.push(await tree(key, k, board));
      }
  } else {
    console.error(readFileSync(HERE, 'utf8').split('\n').slice(0, 9).join('\n'));
    process.exit(2);
  }
  for (const t of out.panel) {
    const s = t.shape;
    console.error(
      `${t.id} ${t.config.board} ${t.size}: decisions ${s.decisions.join('/')}, over all runouts ${s.physicalDecisions}, ` +
        `entries ${(s.policyEntries / 1e6).toFixed(0)}M (${(s.policyEntriesStored / 1e6).toFixed(0)}M stored), hands ${s.hands.join('x')}, ` +
        `turn/river subtrees ${s.turnSubtrees}/${s.riverSubtrees}, estimate Riffle ${s.estimate.riffleMiB} MiB, postflop-solver ${s.estimate.postflopMiB} / ${s.estimate.postflop16MiB} MiB`,
    );
  }
  console.log(JSON.stringify(out, null, 1));
}
