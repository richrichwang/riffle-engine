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
    ? both((p) => {
        const ids = new Uint16Array(52 * 52);
        for (let k = 0; k < hands[p].length; k++) {
          const h = hands[p][k];
          ids[key(h[0], h[1])] = k;
        }
        return ids;
      })
    : null;
  const changes = swaps.map((suits) => ({
    suits,
    permute: both((p) => {
      const permutation = new Uint16Array(hands[p].length);
      for (let k = 0; k < permutation.length; k++) {
        const h = hands[p][k];
        permutation[k] = positions![p][key(recolor(h[0], suits), recolor(h[1], suits))];
      }
      return permutation;
    }),
  }));
  for (let card = 0; card < 52; card++) {
    if (used.has(card)) continue;
    const index = both((p) => {
      const list = hands[p],
        ids = new Uint16Array(list.length);
      let keep = 0;
      for (let k = 0; k < list.length; k++) {
        const h = list[k];
        if (h[0] !== card && h[1] !== card) ids[keep++] = k;
      }
      return keep === ids.length ? ids : ids.subarray(0, keep);
    });
    if (!index[0].length || !index[1].length) continue;
    const group: Deal[] = [{ card, index, suits: identity }];
    for (const { suits, permute } of changes) {
      const alias = recolor(card, suits);
      if (alias <= card) continue;
      group.push({
        card: alias,
        suits,
        index: both((p) => {
          const mapped = new Uint16Array(index[p].length);
          for (let k = 0; k < mapped.length; k++) mapped[k] = permute[p][index[p][k]];
          return mapped;
        }),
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
