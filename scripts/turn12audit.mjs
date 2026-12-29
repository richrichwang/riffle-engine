// Freeze the cross-engine interface before scoring either profile.
// strategyAt returns flattened hand-major rows. The scoring context accepts its
// own active-hand ordering, which may be strength sorted on the river.
import assert from 'node:assert/strict';
import {
  ActionKind,
  NodeKind,
  comboIndex,
  formatCard,
  createRun,
  defineSpot,
} from 'poker-flopsolve';
import { cardId, cardName, categoryOf, rankHand } from '../shared/analyzer.ts';
import { rangeFromText, buildTree } from '../research/solver/river.ts';

export function auditTurn(c, other, current) {
  const { board, pot, stack, oop, ip } = c;
  const menus = [c, c.river];
  // Keep exact symmetry on during training. Resolve each physical deal and
  // both hole cards back to the peer's canonical board only when querying it.
  const expanded = defineSpot({ ...other.spot.source, isomorphism: false });
  const { tree: t, runouts, players, chipScale } = expanded;
  assert.deepEqual(t, other.spot.tree);
  assert.deepEqual(players, other.spot.players);
  assert.ok(!other.spot.runouts.approximate);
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
  assert.deepEqual(runouts.counts, [1, 48]);
  const index = new Map();
  for (const [s, cards] of runouts.cards.entries()) {
    const w = 4 + s;
    for (let i = 0; i < runouts.counts[s]; i++) {
      const ids = Array.from(cards.subarray(i * w, (i + 1) * w), (x) => cardId(formatCard(x)));
      assert.equal(new Set(ids).size, w);
      assert.equal(ids.slice(0, 4).map(cardName).join(' '), board);
      const resolved = other.spot.resolveBoard(Array.from(cards.subarray(i * w, (i + 1) * w)));
      assert.equal(resolved.round, s);
      index.set(ids.join('.'), { b: i, resolved });
    }
  }
  assert.equal(index.size, 49);
  const nodes = new Map();
  const street = (s, amount) =>
    buildTree({ ...menus[s], board: cards, pot: amount, stack: stack - (amount - pot) / 2, ranges })
      .root;
  function compare(node, n, s, line, paid, path = []) {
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
      nodes.set(key, { n, path, labels });
      node.children.forEach((child, i) =>
        compare(child, t.edgeChild[edge + i], s, [...line, labels[i]], paid, [...path, labels[i]]),
      );
    } else if (node.kind === 'fold') {
      assert.equal(t.kind[n], NodeKind.TerminalFold);
      assert.equal(t.payoff[n] / chipScale, node.folder === 0 ? -node.loss : node.loss);
    } else if (s === 0) {
      assert.equal(t.kind[n], NodeKind.Chance);
      assert.equal(t.pot[n] / chipScale, 2 * node.amount);
      const next = node.amount - pot / 2 < stack ? street(s + 1, 2 * node.amount) : node;
      compare(next, t.edgeChild[edge], s + 1, line, node.amount - pot / 2, [...path, s + 4]);
    } else {
      assert.equal(t.kind[n], NodeKind.TerminalShowdown);
      assert.equal(t.payoff[n] / chipScale, node.amount);
    }
  }
  compare(street(0, pot), 0, 0, [], 0);
  // Use the peer's single-worker WASM scorer on all physical boards.
  // No training, no locks and no cached snapshots for this run.
  const judge = createRun(expanded, { precision: 'f32', algorithm: 'dcfr', workers: 1 });
  assert.equal(judge.engine, 'wasm');
  const { active, strategySum, layout } = judge.solver.ctx;
  assert.ok(!layout.shared);
  const opponent = new Float32Array(strategySum.length);
  const keys = new Int32Array(1326);
  const blocks = [];
  let policies = 0;
  const byStreet = [0, 0];
  // Read a Riffle profile once while its versus() independently scores
  // the peer. Include rows with zero reach and check the full mapping.
  function extract(game) {
    assert.deepEqual(
      game.hands,
      ranges.map((x) => x.length),
    );
    assert.equal(game.runoutsEvaluated, 48);
    assert.equal(game.runoutsTrained, 48);
    const profile = new Float32Array(strategySum.length);
    const visited = new Set();
    const versus = game.versus(({ line, board, player, actions, hands }) => {
      const { n, path, labels } = nodes.get(line.join('/'));
      const { b, resolved } = index.get(board.join('.'));
      assert.notEqual(b, undefined);
      assert.equal(t.player[n], player);
      assert.deepEqual(labels, actions);
      const local = game.inspect(path.map((x) => (typeof x === 'number' ? cardName(board[x]) : x)));
      assert.deepEqual(local.board, board);
      assert.equal(local.player, player);
      assert.deepEqual(local.actions, actions);
      const slot = (active.roundBase[t.round[n]] + b) * 2 + player;
      const start = active.start[slot];
      const count = active.count[slot];
      assert.equal(count, local.rows.length);
      assert.equal(count, hands.length);
      const a = actions.length;
      const base = layout.offset[n] + a * layout.rowStart[slot];
      assert.ok(!visited.has(base));
      visited.add(base);
      byStreet[t.round[n]]++;
      blocks.push({ base, end: base + a * count, player, street: t.round[n] });
      keys.fill(-1);
      for (let i = 0; i < count; i++) keys[active.list[start + i]] = i;
      const { probs } = other.strategyAt(n, resolved.board);
      const mix = new Float64Array(count * a);
      for (let i = 0; i < count; i++) {
        const { hand, mix: own } = local.rows[i];
        const combo = comboIndex(hand[0], hand[1]);
        const k = keys[combo];
        assert.ok(k >= 0);
        keys[combo] = -1;
        const v = orders[player][resolved.combos[combo]];
        assert.ok(v >= 0);
        for (let j = 0; j < a; j++) {
          const pos = base + j * count + k;
          profile[pos] = own[j];
          opponent[pos] = probs[v * a + j];
        }
        const h = orders[player][resolved.combos[comboIndex(hands[i][0], hands[i][1])]];
        for (let j = 0; j < a; j++) mix[i * a + j] = probs[h * a + j];
      }
      return mix;
    });
    policies = visited.size;
    assert.equal(
      policies,
      Array.from(nodes.values()).reduce((count, { n }) => count + runouts.counts[t.round[n]], 0),
    );
    assert.equal(profile.length * 8, game.strategyBytes);
    return { profile, versus };
  }
  const next = extract(current);
  const tolerance = 1e-4;
  function check(actual, expected) {
    assert.ok(
      Math.abs(actual - expected) < tolerance,
      'Independent EV/gap mismatch ' + actual + ' vs ' + expected,
    );
  }
  function validate(profile, ev, gap) {
    strategySum.set(profile);
    const copy = judge.snapshot();
    const oop = pot / 2 + copy.evChips(0);
    const exploitability = copy.exploitability();
    check(oop, ev);
    check(exploitability, gap);
    return { oop, exploitability };
  }
  const validation = {
    peer: validate(opponent, pot / 2 + other.evChips(0), other.exploitability()),
    current: validate(next.profile, current.ev[0], current.exploitability),
  };
  // For each seat evaluate all four mixtures of opponent streets.
  // Average both possible insertion orders to split the edge by street.
  const values = [[], []];
  const edgeByMadeHand = {};
  const classes = [
    'high card',
    'pair',
    'two pair',
    'trips',
    'straight',
    'flush',
    'full house',
    'quads',
    'straight flush',
  ];
  for (const hero of [0, 1]) {
    const byHand = [];
    for (const mask of [0, 1, 2, 3]) {
      strategySum.set(next.profile);
      for (const { base, end, player, street } of blocks) {
        if (player !== hero && mask & (1 << street))
          strategySum.set(opponent.subarray(base, end), base);
      }
      const copy = judge.snapshot();
      values[hero][mask] = pot / 2 + copy.evChips(hero);
      if (mask === 0 || mask === 3) byHand.push(copy.handEvsChips(hero));
    }
    // Subtract self-play by combo before averaging so differences in
    // category equity and the two starting ranges cannot dominate the edge.
    const weights = ranges[hero].map(
      ({ hand, weight }) =>
        weight *
        ranges[1 - hero].reduce(
          (sum, x) => (x.hand.some((card) => hand.includes(card)) ? sum : sum + x.weight),
          0,
        ),
    );
    const mass = weights.reduce((s, w) => s + w, 0);
    ranges[hero].forEach(({ hand }, k) => {
      const code = comboIndex(...hand);
      const key = classes[categoryOf(rankHand([...cards, ...hand]))];
      const gain = (weights[k] * (byHand[1][code] - byHand[0][code])) / (2 * mass);
      edgeByMadeHand[key] = (edgeByMadeHand[key] ?? 0) + gain;
    });
    check(values[hero][0], current.ev[hero]);
    check(values[hero][3], next.versus[hero]);
    assert.ok(values[hero][3] + tolerance >= current.floorEV[hero]);
  }
  const edge = (next.versus[0] + next.versus[1] - pot) / 2;
  assert.ok(
    edge >= -current.exploitability - tolerance && edge <= other.exploitability() + tolerance,
  );
  const subsetEdges = [0, 1, 2, 3].map((mask) => (values[0][mask] + values[1][mask] - pot) / 2);
  const edgeByStreet = [1, 2].map(
    (bit) => (subsetEdges[bit] - subsetEdges[0] + subsetEdges[3] - subsetEdges[3 ^ bit]) / 2,
  );
  check(edgeByStreet[0] + edgeByStreet[1], edge);
  check(
    Object.values(edgeByMadeHand).reduce((s, x) => s + x, 0),
    edge,
  );
  assert.equal(judge.completed, 0);
  judge.close();
  return {
    deals,
    policies,
    byStreet,
    actionCells: strategySum.length,
    validation,
    versus: next.versus,
    edge,
    judgeEdge: subsetEdges[3],
    edgeByStreet,
    edgeByMadeHand,
    subsetEdges,
  };
}
