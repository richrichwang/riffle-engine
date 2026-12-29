/** Card IDs, hand evaluation and range expansion for the postflop engine. */
export const RANKS = '23456789TJQKA';
export const SUITS = 'shdc';
/* ---------- cards ---------- */

export function cardId(card: string): number {
  const rank = RANKS.indexOf(card[0]?.toUpperCase() ?? '');
  const suit = SUITS.indexOf(card[1]?.toLowerCase() ?? '');
  if (card.length !== 2 || rank < 0 || suit < 0) throw Error('Invalid card ' + card);
  return rank * 4 + suit;
}
export const cardName = (id: number) => RANKS[id >> 2] + SUITS[id & 3];

/** "AKs", "QJo" or "77" for two hole cards. */
export function handClass(hole: string[]): string {
  const [a, b] = hole.map(cardId).sort((x, y) => y - x);
  const high = RANKS[a >> 2],
    low = RANKS[b >> 2];
  if (high === low) return high + low;
  return high + low + ((a & 3) === (b & 3) ? 's' : 'o');
}

function straightHigh(mask: number): number {
  for (let high = 12; high >= 4; high--) if (((mask >> (high - 4)) & 31) === 31) return high;
  return (mask & 0x100f) === 0x100f ? 3 : -1;
}

/** Best five of five to seven cards. Larger is stronger. Category is value >> 20. */
export function rankHand(cards: number[]): number {
  const counts = new Array<number>(13).fill(0);
  const suitCount = [0, 0, 0, 0],
    suitMask = [0, 0, 0, 0];
  let mask = 0;
  for (const card of cards) {
    const rank = card >> 2,
      suit = card & 3;
    counts[rank]++;
    suitCount[suit]++;
    suitMask[suit] |= 1 << rank;
    mask |= 1 << rank;
  }
  const pack = (category: number, kickers: number[]) => {
    let value = category;
    for (let i = 0; i < 5; i++) value = value * 16 + (kickers[i] ?? 0);
    return value;
  };
  const top = (bits: number, take: number, skip: number[] = []) => {
    const out: number[] = [];
    for (let rank = 12; rank >= 0 && out.length < take; rank--)
      if (bits & (1 << rank) && !skip.includes(rank)) out.push(rank);
    return out;
  };
  const flush = suitCount.findIndex((n) => n >= 5);
  if (flush >= 0) {
    const high = straightHigh(suitMask[flush]);
    if (high >= 0) return pack(8, [high]);
  }
  const quads: number[] = [],
    trips: number[] = [],
    pairs: number[] = [];
  for (let rank = 12; rank >= 0; rank--) {
    if (counts[rank] === 4) quads.push(rank);
    else if (counts[rank] === 3) trips.push(rank);
    else if (counts[rank] === 2) pairs.push(rank);
  }
  if (quads.length) return pack(7, [quads[0], ...top(mask, 1, [quads[0]])]);
  if (trips.length && (trips.length > 1 || pairs.length))
    return pack(6, [trips[0], Math.max(trips[1] ?? -1, pairs[0] ?? -1)]);
  if (flush >= 0) return pack(5, top(suitMask[flush], 5));
  const straight = straightHigh(mask);
  if (straight >= 0) return pack(4, [straight]);
  if (trips.length) return pack(3, [trips[0], ...top(mask, 2, [trips[0]])]);
  if (pairs.length > 1) return pack(2, [pairs[0], pairs[1], ...top(mask, 1, [pairs[0], pairs[1]])]);
  if (pairs.length) return pack(1, [pairs[0], ...top(mask, 3, [pairs[0]])]);
  return pack(0, top(mask, 5));
}
export const categoryOf = (value: number) => Math.floor(value / 16 ** 5);

/* ---------- ranges ---------- */

/** Expands "22+,A2s+,KTo+,76s" into hand classes such as "AKs". */
export function expandRange(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text.split(',')) {
    const token = raw.trim();
    if (!token) continue;
    const plus = token.endsWith('+');
    const body = plus ? token.slice(0, -1) : token;
    const high = RANKS.indexOf(body[0]),
      low = RANKS.indexOf(body[1]);
    if (high < 0 || low < 0) throw Error('Invalid range token ' + token);
    if (high === low) {
      for (let rank = high; rank <= (plus ? 12 : high); rank++) out.add(RANKS[rank] + RANKS[rank]);
      continue;
    }
    const kind = body[2];
    if (kind !== 's' && kind !== 'o') throw Error('Invalid range token ' + token);
    for (let rank = low; rank <= (plus ? high - 1 : low); rank++)
      out.add(RANKS[high] + RANKS[rank] + kind);
  }
  return [...out];
}

/** Every specific two-card combo of a hand class that avoids the dead cards. */
export function combosOf(hand: string, dead: Set<number> = new Set()): [number, number][] {
  const high = RANKS.indexOf(hand[0]),
    low = RANKS.indexOf(hand[1]);
  const out: [number, number][] = [];
  for (let a = 0; a < 4; a++)
    for (let b = 0; b < 4; b++) {
      if (high === low && a >= b) continue;
      if (high !== low && (hand[2] === 's') !== (a === b)) continue;
      const first = high * 4 + a,
        second = low * 4 + b;
      if (!dead.has(first) && !dead.has(second)) out.push([first, second]);
    }
  return out;
}
