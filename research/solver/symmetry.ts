import type { Hand, RiverSpot } from './river.js';

type Pair<T> = [T, T];
const both = <T>(f: (seat: 0 | 1) => T): Pair<T> => [f(0), f(1)];
const key = (a: number, b: number) => Math.min(a, b) * 52 + Math.max(a, b);
const identity = [0, 1, 2, 3];

export const recolor = (card: number, suits: number[]) => (card & ~3) + suits[card & 3];

// Only use transpositions that preserve the *entire* input. Ranks in two
// suits may look equivalent even when one explicit combo is weighted differently.
export function suitSwaps({ board, ranges }: RiverSpot) {
  const weights = ranges.map(
    (range) => new Map(range.map(({ hand: [a, b], weight }) => [key(a, b), weight])),
  );
  const swaps: number[][] = [];
  for (let a = 0; a < 4; a++)
    for (let b = a + 1; b < 4; b++) {
      const suits = identity.slice();
      suits[a] = b;
      suits[b] = a;
      const move = (c: number) => recolor(c, suits);
      if (
        board.every((c) => board.includes(move(c))) &&
        ranges.every((range, p) =>
          range.every(
            ({ hand: [x, y], weight }) => weights[p].get(key(move(x), move(y))) === weight,
          ),
        )
      )
        swaps.push(suits);
    }
  return swaps;
}

export type Deal = {
  card: number;
  /** From compact representative hands to this physical deal's parent indices. */
  index: Pair<Uint16Array>;
  /** From representative suits to the parent frame's suit labels. */
  suits: number[];
};

export function chanceGroups(cards: number[], hands: Pair<Hand[]>, swaps: number[][]) {
  const groups: Deal[][] = [];
  const used = new Set(cards);
  const positions = swaps.length
    ? both((p) => new Map(hands[p].map(([a, b], i) => [key(a, b), i])))
    : null;
  const changes = swaps.map((suits) => ({
    suits,
    permute: both((p) =>
      Uint16Array.from(hands[p], ([a, b]) =>
        positions![p].get(key(recolor(a, suits), recolor(b, suits)))!,
      ),
    ),
  }));
  for (let card = 0; card < 52; card++) {
    if (used.has(card)) continue;
    const index = both((p) => {
      const ids: number[] = [];
      for (let k = 0; k < hands[p].length; k++) if (!hands[p][k].includes(card)) ids.push(k);
      return Uint16Array.from(ids);
    });
    if (!index[0].length || !index[1].length) continue;
    const group: Deal[] = [{ card, index, suits: identity }];
    for (const { suits, permute } of changes) {
      const alias = recolor(card, suits);
      if (alias <= card) continue;
      group.push({
        card: alias,
        suits,
        index: both((p) => Uint16Array.from(index[p], (k) => permute[p][k])),
      });
      used.add(alias);
    }
    groups.push(group);
  }
  // Floating-point sums may visit equivalent hands in different orders.
  // Use one update per orbit so roundoff cannot break symmetric reaches.
  const orbit = changes.length
    ? both((p) => {
        const parent = Uint16Array.from(hands[p], (_, k) => k);
        function root(k: number) {
          while (parent[k] !== k) k = parent[k];
          return k;
        }
        for (const { permute } of changes)
          for (let i = 0; i < parent.length; i++) {
            const a = root(i),
              b = root(permute[p][i]);
            parent[Math.max(a, b)] = Math.min(a, b);
          }
        return parent.map(root);
      })
    : undefined;
  return { groups, orbit };
}
