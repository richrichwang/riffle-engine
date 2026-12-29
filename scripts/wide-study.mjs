// Node 24.24, from the checkout root:
// node --import tsx scripts/wide-study.mjs [texture] [iterations] [samples] [--trace] [--peer=N]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ActionKind, NodeKind, comboIndex, defineSpot, formatCard, solve } from 'poker-flopsolve';
import { cardId, cardName } from '../shared/analyzer.ts';
import { rangeFromText, buildTree } from '../research/solver/river.ts';
import { solveWideFlop } from '../research/solver/wide.ts';
import example from '../research/solver/wide-example.json' with { type: 'json' };

const textures = {
  twoTone: 'Jh 8h 5s',
  rainbow: 'Ac 6d 2s',
  monotone: 'Ah 8h 4h',
  headsUp: 'Ts 6d 6c',
};
const [name, it = '48', batch = '48'] = process.argv.slice(2);
if (!name) {
  for (const board of Object.keys(textures)) {
    const child = spawnSync(
      process.execPath,
      ['--import', 'tsx', fileURLToPath(import.meta.url), board],
      { stdio: 'inherit' },
    );
    if (child.status !== 0) throw new Error('Study failed for ' + board);
  }
  process.exit(0);
}
assert.ok(Object.hasOwn(textures, name), 'Choose twoTone, rainbow, monotone or headsUp');
const iterations = Number(it),
  samples = Number(batch);
const peerIterations = Number(
  process.argv.find((a) => a.startsWith('--peer='))?.slice(7) ?? iterations,
);
assert.ok(Number.isSafeInteger(peerIterations) && peerIterations > 0);
const c = { ...example, board: textures[name], iterations, samples };
// Synthetic 25 BB single-raised pot. In units of 20 chips per BB the
// button opens to 2.5 BB, the big blind calls. Button acts last postflop.
if (name === 'headsUp')
  Object.assign(c, {
    stack: 450,
    oop: '22-88,99-TT:50%,JJ+:25%,A2s-A9s,ATs-AQs:50%,AKs:25%,K2s+,Q2s+,J2s+,T3s+,93s+,83s+,73s+,63s+,52s+,42s+,32s,A2o-AJo,AQo:50%,AKo:25%,K5o+,Q7o+,J7o+,T7o+,97o+,86o+,76o,65o',
    ip: '22+,A2s+,K2s+,Q2s+,J2s+,T2s+,92s+,82s+,72s+,62s+,52s+,42s+,32s,A2o+,K2o+,Q2o+,J4o+,T5o+,95o+,85o+,74o+,64o+,53o+,43o',
  });
const { board, pot, stack, oop, ip } = c;
const menus = [c, c.turn, c.river];
const peer = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve')), 'utf8'),
);
assert.equal(peer.version, '0.5.0');
const bets = (p) => menus.map((m) => m.betSizes[p]);
const config = {
  board,
  pot,
  stack,
  oop,
  ip,
  betSizes: { oop: bets(0), ip: bets(1) },
  raiseSizes: menus.map((m) => m.raiseSizes),
  maxRaises: menus.map((m) => m.maxRaises + 1),
  allowAllIn: false,
  isomorphism: false,
};
const start = performance.now();
const ours = solveWideFlop(c);
const elapsed = performance.now() - start;
const peerStart = performance.now();
const ref = defineSpot(config);
const other = solve(ref, {
  iterations: peerIterations,
  workers: 1,
  precision: 'f32',
  algorithm: 'dcfr',
});
const peerOop = pot / 2 + other.evChips(0),
  peerGap = other.exploitability();
const peerElapsed = performance.now() - peerStart;
assert.equal(other.iterations, peerIterations);
const { tree: t, runouts, players, chipScale } = other.spot;
const cards = board.split(' ').map(cardId);
const ranges = [oop, ip].map((x) => rangeFromText(x, cards));
const orders = players.map(({ combos, weights }, p) => {
  assert.equal(combos.length, ranges[p].length);
  const order = new Int32Array(1326).fill(-1);
  combos.forEach((v, i) => (order[v] = i));
  for (const x of ranges[p]) {
    const k = comboIndex(...x.hand);
    assert.ok(order[k] >= 0);
    assert.equal(weights[k], x.weight);
  }
  return order;
});
let deals = 0;
for (const x of ranges[0])
  for (const y of ranges[1]) if (!y.hand.some((k) => x.hand.includes(k))) deals++;
assert.deepEqual(runouts.counts, [1, 49, 2352]);
const index = new Map();
for (const [s, cards] of runouts.cards.entries()) {
  const w = 3 + s;
  for (let i = 0; i < runouts.counts[s]; i++) {
    const ids = Array.from(cards.subarray(i * w, (i + 1) * w), (x) => cardId(formatCard(x)));
    assert.equal(new Set(ids).size, w);
    assert.equal(ids.slice(0, 3).map(cardName).join(' '), board);
    index.set(ids.join('.'), i);
  }
}
assert.equal(index.size, 2402);
const nodes = new Map();
const street = (s, amount) =>
  buildTree({ ...menus[s], board: cards, pot: amount, stack: stack - (amount - pot) / 2, ranges })
    .root;
function compare(node, n, s, line, paid) {
  const edge = t.firstEdge[n],
    count = t.numEdges[n];
  if (node.kind === 'decision') {
    assert.equal(t.kind[n], NodeKind.Decision);
    assert.equal(t.player[n], node.player);
    const labels = Array.from({ length: count }, (_, i) => {
      const k = t.edgeAction[edge + i];
      if (k <= ActionKind.Call) return ['fold', 'check', 'call'][k];
      return (
        (t.edgeAction[edge] === ActionKind.Fold ? 'raise to ' : 'bet ') +
        (t.edgeTarget[edge + i] / chipScale - paid)
      );
    });
    assert.deepEqual(labels, node.actions);
    const key = line.join('/');
    assert.ok(!nodes.has(key));
    nodes.set(key, n);
    node.children.forEach((child, i) =>
      compare(child, t.edgeChild[edge + i], s, [...line, labels[i]], paid),
    );
  } else if (node.kind === 'fold') {
    assert.equal(t.kind[n], NodeKind.TerminalFold);
    assert.equal(t.payoff[n] / chipScale, node.folder === 0 ? -node.loss : node.loss);
  } else if (s < 2) {
    assert.equal(t.kind[n], NodeKind.Chance);
    assert.equal(t.pot[n] / chipScale, 2 * node.amount);
    const next = node.amount - pot / 2 < stack ? street(s + 1, 2 * node.amount) : node;
    compare(next, t.edgeChild[edge], s + 1, line, node.amount - pot / 2);
  } else {
    assert.equal(t.kind[n], NodeKind.TerminalShowdown);
    assert.equal(t.payoff[n] / chipScale, node.amount);
  }
}
compare(street(0, pot), 0, 0, [], 0);
let policies = 0;
const peerPolicy = ({ board, line, player, actions, hands }) => {
  const n = nodes.get(line.join('/')),
    b = index.get(board.join('.'));
  assert.ok(n !== undefined && b !== undefined);
  assert.equal(t.player[n], player);
  assert.equal(t.numEdges[n], actions.length);
  const { probs } = other.strategyAt(n, b);
  const mix = new Float64Array(hands.length * actions.length);
  for (let k = 0; k < hands.length; k++) {
    const i = orders[player][comboIndex(...hands[k])];
    for (let j = 0; j < actions.length; j++)
      mix[k * actions.length + j] = probs[i * actions.length + j];
  }
  policies++;
  return mix;
};
const vsOther = ours.versus(peerPolicy);
const matched = policies;
assert.deepEqual(
  ours.hands,
  ranges.map((x) => x.length),
);
const edge = (vsOther[0] + vsOther[1] - pot) / 2;
assert.ok(edge >= -ours.exploitability - 1e-3 && edge <= peerGap + 1e-3);
for (const p of [0, 1]) assert.ok(vsOther[p] + 1e-6 >= ours.floorEV[p]);
// Keep our seat fixed. Replace the opponent's policy from the river
// backward. Marginal changes telescope to the full seat-swapped edge.
let edgeByStreet;
if (process.argv.includes('--trace')) {
  const suffix = (length) => {
    const result = ours.versus((state) =>
      state.board.length >= length ? peerPolicy(state) : null,
    );
    return (result[0] + result[1] - pot) / 2;
  };
  const onTurn = suffix(4),
    onRiver = suffix(5);
  edgeByStreet = [edge - onTurn, onTurn - onRiver, onRiver];
}
console.log(
  JSON.stringify({
    name,
    board,
    pot,
    stack,
    iterations,
    samples,
    ...(peerIterations === iterations ? {} : { peerIterations }),
    seed: c.seed,
    hands: ours.hands,
    deals,
    policies: matched,
    runoutsTrained: ours.runoutsTrained,
    runoutsEvaluated: ours.runoutsEvaluated,
    riffle: {
      ev: ours.ev,
      floorEV: ours.floorEV,
      exploitability: ours.exploitability,
      trainingBytes: ours.strategyBytes,
      elapsedMs: Math.round(elapsed),
    },
    peer: {
      name: 'poker-flopsolve',
      version: peer.version,
      workers: 1,
      precision: 'f32',
      oop: peerOop,
      exploitability: peerGap,
      elapsedMs: Math.round(peerElapsed),
    },
    vsOther,
    edge,
    edgeByStreet,
    host: {
      cpu: cpus()[0].model,
      node: process.version,
      combinedMaxRSSKiB: process.resourceUsage().maxRSS,
    },
  }),
);
