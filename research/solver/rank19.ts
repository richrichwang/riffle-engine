// Many private hands share a board. Compile its rank multiplicities once and
// add both private cards using the four rank masks. A board with up
// to five cards can have only one suit that could make a flush by showdown.
export function boardRanker(board: number[]) {
  let singles = 0,
    doubles = 0,
    triples = 0,
    quads = 0,
    flushSuit = -1;
  const suits = [0, 0, 0, 0],
    counts = [0, 0, 0, 0];
  for (const id of board) {
    const bit = 1 << (id >> 2),
      suit = id & 3;
    quads |= triples & bit;
    triples |= doubles & bit;
    doubles |= singles & bit;
    singles |= bit;
    suits[suit] |= bit;
    if (++counts[suit] >= 3) flushSuit = suit;
  }
  const needed = flushSuit < 0 ? 3 : 5 - counts[flushSuit];
  const flushBoard = flushSuit < 0 ? 0 : suits[flushSuit];
  return (a: number, b: number) => {
    const x = 1 << (a >> 2),
      y = 1 << (b >> 2);
    const all = singles | x | y;
    const two = doubles | (singles & (x | y)) | (x & y);
    const three = triples | (doubles & (x | y)) | (singles & x & y);
    const four = quads | (triples & (x | y)) | (doubles & x & y);
    // Flush and full house/quads cannot coexist in at most seven cards.
    if (needed <= 2) {
      const matchA = (a & 3) === flushSuit,
        matchB = (b & 3) === flushSuit;
      if (+matchA + +matchB >= needed) {
        const flush = flushBoard | (matchA ? x : 0) | (matchB ? y : 0);
        const high = straight(flush);
        return high >= 0 ? (8 << 20) | (high << 16) : (5 << 20) | kickers(flush, 5);
      }
    }
    if (four) return (7 << 20) | (highest(four) << 16) | (highest(all ^ four) << 12);
    if (three) {
      const trip = highest(three),
        second = two & ~(1 << trip);
      if (second) return (6 << 20) | (trip << 16) | (highest(second) << 12);
    }
    const high = straight(all);
    if (high >= 0) return (4 << 20) | (high << 16);
    if (three) return (3 << 20) | (highest(three) << 16) | (kickers(all ^ three, 2) >>> 4);
    if (two) {
      const pair = highest(two),
        other = two ^ (1 << pair);
      if (other) {
        const lo = highest(other);
        return (
          (2 << 20) | (pair << 16) | (lo << 12) | (highest(all ^ (1 << pair) ^ (1 << lo)) << 8)
        );
      }
      return (1 << 20) | (pair << 16) | (kickers(all ^ two, 3) >>> 4);
    }
    return kickers(all, 5);
  };
}
function highest(bits: number) {
  return 31 - Math.clz32(bits);
}
function kickers(bits: number, n: number) {
  let value = 0;
  for (let i = 0; i < n; i++) {
    const rank = highest(bits);
    value |= rank << (16 - i * 4);
    bits ^= 1 << rank;
  }
  return value;
}
function straight(bits: number) {
  const consecutive = bits & (bits << 1);
  const runs = consecutive & (consecutive << 2) & (bits << 4);
  return runs ? highest(runs) : (bits & 0x100f) === 0x100f ? 3 : -1;
}
