// Deterministic river panels for the protected-playbook acceptance test.
//
// One generator makes both the development panel (for tuning) and the sealed
// final panel. Everything is a pure function of the seed, the number of games
// per category and an exclusion list of suit-canonical boards. No clock, no
// Math.random, no solver output is consulted.
//
// Board categories are exclusive and assigned in this order:
//   paired     at least two board cards share a rank
//   flush      otherwise, at least three board cards share a suit
//   connected  otherwise, three board ranks fit inside five consecutive ranks
//              (ace counts high or low), so two private cards can make a straight
//   other      none of the above
import { RANKS, SUITS, cardId, cardName } from '../../shared/analyzer.js';
import { rangeFromText, buildTree, validateSpot, type RiverSpot } from './river.js';

export const panelVersion = 1;
export const categories = ['paired', 'flush', 'connected', 'other'] as const;
export type Category = (typeof categories)[number];
export const widths = ['narrow', 'wide'] as const;
export const depths = ['shallow', 'medium', 'deep'] as const;
export const menus = ['small', 'standard', 'wide', 'reraise'] as const;
export const shapes = ['linear', 'capped', 'polar'] as const;
export type PanelGame = {
  id: string;
  category: Category;
  board: string;
  pot: number;
  stack: number;
  oop: string;
  ip: string;
  betSizes: [number[], number[]];
  raiseSizes: number[];
  maxRaises: number;
  design: {
    width: [(typeof widths)[number], (typeof widths)[number]];
    shape: [(typeof shapes)[number], (typeof shapes)[number]];
    depth: (typeof depths)[number];
    menu: (typeof menus)[number];
  };
};
export type Panel = {
  format: 'riffle-river-panel-1';
  name: string;
  version: number;
  seed: number;
  perCategory: number;
  excluded: number;
  games: PanelGame[];
};

/** mulberry32. Thirty-two bits of state, identical on every platform. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Random = () => number;
const pick = <T>(r: Random, list: readonly T[]) => list[Math.floor(r() * list.length)];
function shuffle<T>(r: Random, list: T[]) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export function boardCategory(cards: number[]): Category {
  const ranks = cards.map((c) => c >> 2);
  if (new Set(ranks).size < cards.length) return 'paired';
  const suits = [0, 0, 0, 0];
  for (const c of cards) suits[c & 3]++;
  if (Math.max(...suits) >= 3) return 'flush';
  // Bit 0 is the low ace, bits 1 to 13 are deuce to ace.
  let mask = 0;
  for (const r of ranks) mask |= 1 << (r + 1);
  if (mask & (1 << 13)) mask |= 1;
  for (let low = 0; low <= 9; low++) {
    let n = 0;
    for (let k = 0; k < 5; k++) n += (mask >> (low + k)) & 1;
    if (n >= 3) return 'connected';
  }
  return 'other';
}

const permutations: number[][] = [];
for (let a = 0; a < 4; a++)
  for (let b = 0; b < 4; b++)
    for (let c = 0; c < 4; c++)
      for (let d = 0; d < 4; d++)
        if (new Set([a, b, c, d]).size === 4) permutations.push([a, b, c, d]);
/** The smallest sorted card list over all 24 suit relabelings. The order of
 * river board cards does not change the game, so boards are compared as sets. */
export function canonicalBoard(cards: number[]) {
  let best = '';
  for (const perm of permutations) {
    const key = cards
      .map((c) => (c >> 2) * 4 + perm[c & 3])
      .sort((x, y) => x - y)
      .join(',');
    if (!best || key < best) best = key;
  }
  return best;
}

// A rough preflop ordering. It only has to spread hand classes from strong
// to weak so that "top of range" and "bottom of range" mean something.
type HandClass = { name: string; score: number };
function handClasses(): HandClass[] {
  const out: HandClass[] = [];
  for (let hi = 12; hi >= 0; hi--)
    for (let lo = hi; lo >= 0; lo--) {
      if (hi === lo) {
        out.push({ name: RANKS[hi] + RANKS[lo], score: 2 * (hi + 2) + 14 });
        continue;
      }
      const gap = hi - lo - 1;
      const base = hi + 2 + 0.6 * (lo + 2) + 0.7 * Math.max(0, 3 - gap);
      out.push({ name: RANKS[hi] + RANKS[lo] + 's', score: base + 2.5 });
      out.push({ name: RANKS[hi] + RANKS[lo] + 'o', score: base });
    }
  return out;
}
const fractions = [0.25, 0.5, 0.75];

function makeRange(
  r: Random,
  width: (typeof widths)[number],
  shape: (typeof shapes)[number],
  dead: Set<number>,
) {
  const order = handClasses()
    .map((c) => ({ ...c, score: c.score + 3 * (r() - 0.5) }))
    .sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : 1));
  const share = width === 'narrow' ? 0.07 + 0.1 * r() : 0.35 + 0.4 * r();
  const n = Math.max(6, Math.round(order.length * share));
  const weights = new Map<string, number>();
  if (shape === 'linear') for (const c of order.slice(0, n)) weights.set(c.name, 1);
  else if (shape === 'capped') {
    // The strongest classes are kept as rare slow plays.
    const cap = Math.max(1, Math.round(n * (0.05 + 0.1 * r())));
    for (const c of order.slice(0, cap)) weights.set(c.name, 0.25);
    for (const c of order.slice(cap, cap + n)) weights.set(c.name, 1);
  } else {
    const strong = Math.max(3, Math.round(0.6 * n)),
      weak = Math.max(3, n - strong);
    for (const c of order.slice(0, strong)) weights.set(c.name, 1);
    const start = strong + Math.floor(r() * Math.max(1, order.length - strong - weak));
    for (const c of order.slice(start, start + weak)) weights.set(c.name, 1);
  }
  // Unequal weights: thin out about three classes in ten, and the margin.
  const names = [...weights.keys()];
  names.forEach((name, i) => {
    if (weights.get(name) !== 1) return;
    if (r() < 0.3) weights.set(name, pick(r, fractions));
    else if (i >= names.length - Math.ceil(names.length / 10)) weights.set(name, 0.5);
  });
  const parts = names.map((name) => {
    const w = weights.get(name)!;
    return w === 1 ? name : name + ':' + w;
  });
  // Suit-specific entries. These make blockers and suits matter and stop the
  // range from being symmetric under suit relabeling.
  const live = Array.from({ length: 52 }, (_, i) => i).filter((c) => !dead.has(c));
  const extra = 2 + Math.floor(r() * 4);
  const seen = new Set<string>();
  while (seen.size < extra) {
    const a = pick(r, live),
      b = pick(r, live);
    if (a === b) continue;
    const [x, y] = a > b ? [a, b] : [b, a];
    const name = cardName(x) + cardName(y);
    if (seen.has(name)) continue;
    seen.add(name);
    parts.push(name + ':' + pick(r, [0.25, 0.5, 0.75, 1]));
  }
  return parts.join(',');
}

const sprs = {
  shallow: [0.4, 0.6, 0.8, 1],
  medium: [1.5, 2, 2.5, 3],
  deep: [4, 5, 6, 8],
} as const;
const pots = [60, 80, 100, 120, 150, 200];
function makeMenu(r: Random, menu: (typeof menus)[number]) {
  if (menu === 'small') {
    const sizes = [0.33, 0.5, 0.66, 0.75, 1];
    return {
      betSizes: [[pick(r, sizes)], [pick(r, sizes)]] as [number[], number[]],
      raiseSizes: [pick(r, [0.75, 1])],
      maxRaises: 1,
    };
  }
  if (menu === 'standard') {
    const pairs = [
      [0.33, 0.75],
      [0.5, 1],
      [0.25, 1],
      [0.66, 1.5],
    ];
    return {
      betSizes: [pick(r, pairs).slice(), pick(r, pairs).slice()] as [number[], number[]],
      raiseSizes: [pick(r, [0.75, 1])],
      maxRaises: 1,
    };
  }
  if (menu === 'wide') {
    const triples = [
      [0.25, 0.66, 1.25],
      [0.33, 0.75, 1.5],
      [0.5, 1, 2],
    ];
    return {
      betSizes: [pick(r, triples).slice(), pick(r, triples).slice()] as [number[], number[]],
      raiseSizes: [0.5, 1],
      maxRaises: 2,
    };
  }
  const first = pick(r, [0.33, 0.5, 0.75]);
  const second = pick(r, [
    [0.5, 1.25],
    [0.33, 1],
    [0.75, 1.5],
  ]).slice();
  const flip = r() < 0.5;
  return {
    betSizes: (flip ? [second, [first]] : [[first], second]) as [number[], number[]],
    raiseSizes: [pick(r, [0.6, 0.75])],
    maxRaises: 3,
  };
}

/** Levels repeated as evenly as possible, with the remainder rotated by `turn`. */
function balanced<T>(r: Random, levels: readonly T[], count: number, turn: number) {
  const out: T[] = [];
  for (let i = 0; i < count; i++) out.push(levels[(i + turn) % levels.length]);
  return shuffle(r, out);
}

export function panelSpot(g: PanelGame): RiverSpot {
  const board = g.board.split(' ').map(cardId);
  return {
    board,
    pot: g.pot,
    stack: g.stack,
    betSizes: g.betSizes,
    raiseSizes: g.raiseSizes,
    maxRaises: g.maxRaises,
    ranges: [rangeFromText(g.oop, board), rangeFromText(g.ip, board)],
  };
}
function live(spot: RiverSpot, p: 0 | 1) {
  const q = p === 0 ? 1 : 0;
  return spot.ranges[p].filter(
    (h) =>
      h.weight > 0 &&
      spot.ranges[q].some((o) => o.weight > 0 && !o.hand.some((c) => h.hand.includes(c))),
  ).length;
}

export function generatePanel(
  name: string,
  seed: number,
  perCategory: number,
  exclude: Iterable<string> = [],
): Panel {
  const taken = new Set(exclude);
  const excluded = taken.size;
  const games: PanelGame[] = [];
  categories.forEach((category, c) => {
    const r = rng(seed + 7919 * (c + 1));
    const pairs = widths.flatMap((a) => widths.map((b) => [a, b] as const));
    const widthPlan = balanced(r, pairs, perCategory, c);
    const depthPlan = balanced(r, depths, perCategory, c);
    const menuPlan = balanced(r, menus, perCategory, c);
    for (let k = 0; k < perCategory; k++) {
      let board: number[];
      for (;;) {
        const deck = Array.from({ length: 52 }, (_, i) => i);
        board = [];
        for (let j = 0; j < 5; j++)
          board.push(deck.splice(Math.floor(r() * deck.length), 1)[0]);
        if (boardCategory(board) !== category) continue;
        const key = canonicalBoard(board);
        if (taken.has(key)) continue;
        taken.add(key);
        break;
      }
      const pot = pick(r, pots);
      const depth = depthPlan[k],
        menu = menuPlan[k];
      const stack = Math.round(pot * pick(r, sprs[depth]));
      const tree = makeMenu(r, menu);
      const dead = new Set(board);
      for (;;) {
        const shape = [pick(r, shapes), pick(r, shapes)] as PanelGame['design']['shape'];
        const game: PanelGame = {
          id: name + '-' + category + '-' + String(k + 1).padStart(2, '0'),
          category,
          board: board.map(cardName).join(' '),
          pot,
          stack,
          oop: makeRange(r, widthPlan[k][0], shape[0], dead),
          ip: makeRange(r, widthPlan[k][1], shape[1], dead),
          ...tree,
          design: { width: [...widthPlan[k]], shape, depth, menu },
        };
        // Structural screen only: enough live hands in both seats.
        const spot = panelSpot(game);
        if (live(spot, 0) < 12 || live(spot, 1) < 12) continue;
        games.push(game);
        break;
      }
    }
  });
  return {
    format: 'riffle-river-panel-1',
    name,
    version: panelVersion,
    seed,
    perCategory,
    excluded,
    games,
  };
}

/** Structural checks only. Nothing here solves or scores a game. */
export function validatePanel(panel: Panel, perCategory: number, exclude: Iterable<string> = []) {
  const problems: string[] = [];
  const banned = new Set(exclude);
  const seen = new Set<string>(),
    ids = new Set<string>();
  const count = (keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, 0]));
  const tally = {
    category: count(categories),
    width: count(widths),
    depth: count(depths),
    menu: count(menus),
    maxRaises: {} as Record<string, number>,
  };
  let multipleRaises = 0,
    unequal = 0,
    suited = 0,
    shared = 0,
    decisions = 0,
    largest = 0;
  const hands: number[] = [];
  if (panel.format !== 'riffle-river-panel-1') problems.push('format');
  if (panel.games.length !== perCategory * categories.length) problems.push('game count');
  for (const g of panel.games) {
    try {
      if (ids.has(g.id)) problems.push(g.id + ': duplicate id');
      ids.add(g.id);
      const spot = panelSpot(g);
      validateSpot(spot, 1);
      const actual = boardCategory(spot.board);
      if (actual !== g.category) problems.push(g.id + ': category is ' + actual);
      const key = canonicalBoard(spot.board);
      if (seen.has(key)) problems.push(g.id + ': suit-equivalent duplicate inside the panel');
      if (banned.has(key)) problems.push(g.id + ': board is on the exclusion list');
      seen.add(key);
      const tree = buildTree(spot);
      decisions += tree.decisions.length;
      largest = Math.max(largest, tree.decisions.length);
      // A second raise exists when some line contains two raises.
      const twice = (function walk(n: (typeof tree.decisions)[number], raises: number): boolean {
        return n.children.some((child, a) => {
          const next = raises + Number(n.actions[a].startsWith('raise'));
          return next >= 2 || (child.kind === 'decision' && walk(child, next));
        });
      })(tree.root, 0);
      multipleRaises += Number(twice);
      tally.category[g.category]++;
      tally.width[g.design.width[0]]++;
      tally.width[g.design.width[1]]++;
      tally.depth[g.design.depth]++;
      tally.menu[g.design.menu]++;
      tally.maxRaises[g.maxRaises] = (tally.maxRaises[g.maxRaises] ?? 0) + 1;
      if (spot.ranges.every((range) => new Set(range.map((h) => h.weight)).size > 1)) unequal++;
      if ([g.oop, g.ip].every((text) => /[shdc][2-9TJQKA][shdc]:/.test(text))) suited++;
      const cards = spot.ranges.map((range) => new Set(range.flatMap((h) => h.hand)));
      if ([...cards[0]].some((c) => cards[1].has(c))) shared++;
      hands.push(live(spot, 0), live(spot, 1));
      if (live(spot, 0) < 12 || live(spot, 1) < 12) problems.push(g.id + ': too few live hands');
    } catch (error) {
      problems.push(g.id + ': ' + (error as Error).message);
    }
  }
  for (const c of categories)
    if (tally.category[c] !== perCategory) problems.push('category count for ' + c);
  hands.sort((a, b) => a - b);
  return {
    ok: problems.length === 0,
    problems,
    games: panel.games.length,
    tally,
    multipleRaises,
    unequalWeightsBothSeats: unequal,
    suitSpecificEntriesBothSeats: suited,
    sharedCardsBetweenRanges: shared,
    liveHands: { min: hands[0], median: hands[hands.length >> 1], max: hands[hands.length - 1] },
    decisions: { mean: decisions / Math.max(1, panel.games.length), max: largest },
  };
}

/** Every five-card board written as text: "Ks 7h 7d 4c 2s", "Ks7h7d4c2s" or
 * ["Ks","7h","7d","4c","2s"]. Longer runs of cards are skipped. */
export function boardsInText(text: string) {
  const card = '[2-9TJQKA][' + SUITS + ']';
  const out: number[][] = [];
  const run = new RegExp('(?<![A-Za-z0-9])' + card + '(?:(?:"?[ ,]"?|)' + card + ')*(?![A-Za-z0-9])', 'g');
  for (const m of text.matchAll(run)) {
    const cards = m[0].match(new RegExp(card, 'g'))!.map(cardId);
    if (cards.length === 5 && new Set(cards).size === 5) out.push(cards);
  }
  return out;
}
