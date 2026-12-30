// Independent cell census using the panel's physical tree and ranges.
// No solver training, no peer layout offsets or orbit maps.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { defineSpot, parseCards, comboIndex, COMBO_CARDS } from 'poker-flopsolve';
const panel = readFileSync(new URL('../research/solver/stable16.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((x) => JSON.parse(x))
  .filter((x) => x.mode === 'fixed');
function permutations(numbers) {
  return numbers.length === 0
    ? [[]]
    : numbers.flatMap((i) => permutations(numbers.filter((j) => j !== i)).map((p) => [i, ...p]));
}
const permutations52 = permutations([0, 1, 2, 3]).map((p) =>
  Array.from({ length: 52 }, (_, c) => 4 * Math.floor(c / 4) + p[c % 4]),
);
const mapHand = (m, i) => comboIndex(m[COMBO_CARDS[2 * i]], m[COMBO_CARDS[2 * i + 1]]);
for (const { name, config: c, stable } of panel) {
  const { board, pot, stack, oop, ip } = c;
  const menus = c.turn ? [c, c.turn, c.river] : [c, c.river];
  const { players, tree } = defineSpot({
    board,
    pot,
    stack,
    oop,
    ip,
    betSizes: { oop: menus.map((m) => m.betSizes[0]), ip: menus.map((m) => m.betSizes[1]) },
    raiseSizes: menus.map((m) => m.raiseSizes),
    maxRaises: menus.map((m) => m.maxRaises + 1),
    maxBytes: 2 ** 31 - 1,
    allowAllIn: false,
    chipScale: 1,
    isomorphism: true,
  });
  const actions = menus.map(() => [0, 0]);
  const forced = menus.map(() => [0, 0]);
  for (const n of tree.decisionNodes) {
    const a = tree.numEdges[n];
    (a > 1 ? actions : forced)[tree.round[n]][tree.player[n]] += a;
  }
  const start = parseCards(board);
  const sym = permutations52.filter(
    (m) =>
      start.every((c) => start.includes(m[c])) &&
      players.every((p) => p.combos.every((i) => p.weights[i] === p.weights[mapHand(m, i)])),
  );
  const representatives = menus.map(() => 0);
  let privateAliases = 0,
    riverPadding = 0,
    leaderPadding = 0,
    riverCells = 0,
    preRiverAliases = 0,
    extraTurns = 0,
    forcedPeer = 0,
    leaders = 0;
  function visit(cards, group, r) {
    ++representatives[r];
    for (let p = 0; p < 2; p++) {
      let live = 0,
        unique = 0;
      for (const i of players[p].combos) {
        if (cards.includes(COMBO_CARDS[2 * i]) || cards.includes(COMBO_CARDS[2 * i + 1])) continue;
        live++;
        if (group.every((m) => mapHand(m, i) >= i)) unique++;
      }
      const bytes = 8 * actions[r][p];
      leaders += unique * bytes;
      forcedPeer += unique * forced[r][p] * 8;
      privateAliases += (live - unique) * bytes;
      if (cards.length === 5) {
        riverPadding += (live % 2) * bytes;
        leaderPadding += (unique % 2) * bytes;
        riverCells += (unique + (unique % 2)) * actions[r][p];
      } else preRiverAliases += (live - unique) * bytes;
      if (cards.length === 4 && r === 1)
        extraTurns += live * bytes * (sym.length / group.length - 1);
    }
    if (cards.length === 5) return;
    for (let x = 0; x < 52; x++) {
      if (cards.includes(x) || group.some((m) => m[x] < x)) continue;
      visit(
        [...cards, x],
        group.filter((m) => m[x] === x),
        r + 1,
      );
    }
  }
  visit(start, sym, 0);
  assert.equal(representatives.at(-1), stable.representatives);
  assert.equal(leaders + privateAliases + riverPadding + extraTurns, stable.trainingBytes);
  console.log(
    JSON.stringify({
      name,
      board,
      permutations: sym.length,
      representatives,
      leaders,
      privateAliases,
      riverPadding,
      leaderPadding,
      riverCells,
      preRiverAliases,
      extraTurns,
      forcedPeer,
    }),
  );
}
