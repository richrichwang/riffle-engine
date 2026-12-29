// Re-score the public benchmark at the opening by enumerating every private deal and unordered runout.
// Usage: node --import tsx scripts/external16report.mjs [result.json]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardId, cardName, rankHand } from '../shared/analyzer.ts';
import { rangeFromText, buildTree } from '../research/solver/river.ts';
const config = JSON.parse(
  readFileSync(new URL('../research/solver/external16.json', import.meta.url)),
);
const files = process.argv.slice(2);
const board = config.board.split(' ').map(cardId);
const [left, right] = [config.oop, config.ip].map((s) => rangeFromText(s, board));
const accum = left.map(({ hand, weight }) => ({
  id: hand.map(cardName).join(''),
  weight,
  win: 0,
  mass: 0,
  count: 0,
}));
const decks = Array.from({ length: 52 }, (_, i) => i).filter((i) => !board.includes(i));
function ranks(range, a, b) {
  return range.map(({ hand }) =>
    hand.includes(a) || hand.includes(b) ? -1 : rankHand([...board, a, b, ...hand]),
  );
}
const legal = left.map(({ hand }) =>
  right.flatMap(({ hand: other }, j) => (other.some((card) => hand.includes(card)) ? [] : [j])),
);
const compatible = legal.reduce((s, r) => s + r.length, 0);
for (const a of decks)
  for (const b of decks)
    if (a < b) {
      const lo = ranks(left, a, b),
        hi = ranks(right, a, b);
      for (let i = 0; i < lo.length; i++) {
        const row = accum[i];
        if (lo[i] < 0) continue;
        for (const j of legal[i]) {
          if (hi[j] < 0) continue;
          row.mass += right[j].weight;
          row.win += right[j].weight * (lo[i] > hi[j] ? 1 : lo[i] === hi[j] ? 0.5 : 0);
          row.count++;
        }
      }
    }
const deals = accum.reduce((s, r) => s + r.count, 0);
assert.equal(deals, compatible * 990);
const sum = (fn) => accum.reduce((s, r) => s + r.weight * fn(r), 0);
const equity = sum((r) => r.win) / sum((r) => r.mass);
// Pio and GTO+ report equity rounded to 3 and 2 percentage decimals.
assert.equal(+(equity * 100).toFixed(3), 55.347);
assert.equal(+(equity * 100).toFixed(2), 55.35);
// Six set combinations, top pair and one overpair from the GTO+ screenshot.
const anchors = {
  QhQd: 91.42,
  QhQc: 91.42,
  QdQc: 89.57,
  JsJd: 89.51,
  JsJc: 89.51,
  JdJc: 89.44,
  QhKh: 87.28,
  AsAh: 81.9,
};
const example = Object.fromEntries(
  accum
    .filter((x) => Object.hasOwn(anchors, x.id))
    .map((x) => [x.id, +((100 * x.win) / x.mass).toFixed(2)]),
);
assert.deepEqual(example, anchors);
console.log({
  hands: [left.length, right.length],
  rangeMass: sum(() => 1),
  compatible,
  deals,
  equity,
  example,
});
const counts = [0, 0, 0],
  options = new Map();
function visit(d, pot, stack) {
  const { decisions } = buildTree({
    ...config,
    ...[config, config.turn, config.river][d],
    pot,
    stack,
  });
  counts[d] += decisions.length * [1, 49, 2352][d];
  const chipTargets = [
    ...new Set(
      decisions.flatMap(({ actions }) =>
        actions
          .filter((a) => a.startsWith('bet ') || a.startsWith('raise to '))
          .map((a) => Number(a.split(' ').at(-1))),
      ),
    ),
  ];
  assert.equal(chipTargets.at(-1), stack);
  options.set(d + ' / ' + pot, chipTargets);
  for (const node of decisions)
    for (const child of node.children)
      if (d < 2 && child.kind === 'showdown' && child.amount < config.stack + config.pot / 2)
        visit(d + 1, 2 * child.amount, config.stack + config.pot / 2 - child.amount);
}
visit(0, config.pot, config.stack);
console.log({ counts, options });
for (const path of files) {
  const data = JSON.parse(readFileSync(path));
  console.log({ path, averaging: data.averaging, iterations: data.iterations });
  assert.deepEqual(data.config, config);
  assert.deepEqual(new Set(accum.map((r) => r.id)), new Set(Object.keys(data.root)));
  const bet = (r) => data.root[r.id];
  const weightedBet = sum((r) => r.mass * bet(r)) / sum((r) => r.mass);
  const rawBet = sum(bet) / sum(() => 1);
  const [oop, ip] = data.ev;
  const [low, opp] = data.floorEV;
  const high = config.pot - opp;
  console.log({
    weightedBet,
    rawBet,
    oop,
    ip,
    low,
    high,
    exploitability: data.exploitability,
    potPercent: (data.exploitability / config.pot) * 100,
  });
  console.table(
    [
      ['PioSOLVER Free 2.0.8', 105.11, 0.5519, 0.55347],
      ['GTO+ 1.5.0', 105.115, 0.552, 0.5535],
    ].map(([solver, ev, b, e]) => ({
      solver,
      evDelta: oop - ev,
      betDeltaPoints: 100 * (weightedBet - b),
      equityDeltaPoints: 100 * (equity - e),
      bracketed: low <= ev && ev <= high,
    })),
  );
}
