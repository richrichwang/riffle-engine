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
import { cardId, cardName } from '../shared/analyzer.ts';
import { rangeFromText, buildTree } from '../research/solver/river.ts';

export function audit(c, other, legacy, current) {
  const { board, pot, stack, oop, ip } = c;
  const menus = [c, c.turn, c.river];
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
  assert.deepEqual(runouts.counts, [1, 49, 2352]);
  const index = new Map();
  for (const [s, cards] of runouts.cards.entries()) {
    const w = 3 + s;
    for (let i = 0; i < runouts.counts[s]; i++) {
      const ids = Array.from(cards.subarray(i * w, (i + 1) * w), (x) => cardId(formatCard(x)));
      assert.equal(new Set(ids).size, w);
      assert.equal(ids.slice(0, 3).map(cardName).join(' '), board);
      const resolved = other.spot.resolveBoard(Array.from(cards.subarray(i * w, (i + 1) * w)));
      assert.equal(resolved.round, s);
      index.set(ids.join('.'), { b: i, resolved });
    }
  }
  assert.equal(index.size, 2402);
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
    } else if (s < 2) {
      assert.equal(t.kind[n], NodeKind.Chance);
      assert.equal(t.pot[n] / chipScale, 2 * node.amount);
      const next = node.amount - pot / 2 < stack ? street(s + 1, 2 * node.amount) : node;
      compare(next, t.edgeChild[edge], s + 1, line, node.amount - pot / 2, [...path, s + 3]);
    } else {
      assert.equal(t.kind[n], NodeKind.TerminalShowdown);
      assert.equal(t.payoff[n] / chipScale, node.amount);
    }
  }
  compare(street(0, pot), 0, 0, [], 0);
  // The pass-count sensitivity uses the same board and action audit.
  // Only Riffle replays it, without a second judge or street attribution.
  if (legacy === null) {
    let policies = 0;
    const versus = current.versus(({ line, board, player, actions, hands }) => {
      const { n, labels } = nodes.get(line.join('/'));
      const { resolved } = index.get(board.join('.'));
      assert.equal(t.player[n], player);
      assert.deepEqual(labels, actions);
      const { probs } = other.strategyAt(n, resolved.board);
      const mix = new Float64Array(hands.length * actions.length);
      for (let i = 0; i < hands.length; i++) {
        const k = orders[player][resolved.combos[comboIndex(...hands[i])]];
        assert.ok(k >= 0);
        for (let j = 0; j < actions.length; j++)
          mix[i * actions.length + j] = probs[k * actions.length + j];
      }
      policies++;
      return mix;
    });
    assert.equal(policies, 56842);
    const edge = (versus[0] + versus[1] - pot) / 2;
    assert.ok(edge >= -current.exploitability - 1e-4 && edge <= other.exploitability() + 1e-4);
    return { deals, policies, versus, edge };
  }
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
  // Read a Riffle profile once while its versus() independently scores
  // the peer. Include rows with zero reach and check the full mapping.
  function extract(game, first) {
    assert.deepEqual(
      game.hands,
      ranges.map((x) => x.length),
    );
    assert.equal(game.runoutsEvaluated, 2352);
    assert.equal(game.runoutsTrained, 2352);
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
      if (first) blocks.push({ base, end: base + a * count, player, street: t.round[n] });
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
        for (let j = 0; j < a; j++) {
          const pos = base + j * count + k;
          profile[pos] = own[j];
          if (first) opponent[pos] = probs[v * a + j];
        }
        const h = orders[player][resolved.combos[comboIndex(hands[i][0], hands[i][1])]];
        for (let j = 0; j < a; j++) mix[i * a + j] = probs[h * a + j];
      }
      return mix;
    });
    if (first) policies = visited.size;
    assert.equal(visited.size, policies);
    assert.equal(policies, 56842);
    return { profile, versus };
  }
  const previous = extract(legacy, true);
  const next = extract(current, false);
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
    legacy: validate(previous.profile, legacy.ev[0], legacy.exploitability),
    current: validate(next.profile, current.ev[0], current.exploitability),
  };
  // Keep the reporting seat fixed. In the opposing seat each set bit
  // switches one street from self-play to the other engine. Average
  // marginal changes over all six insertion orders (Shapley values).
  function pair(game, reporting, against, gap, direct) {
    const masks = direct ? [1, 3, 2, 6, 4, 5, 7] : [7];
    const values = [[], []];
    for (const hero of [0, 1]) {
      strategySum.set(reporting);
      let previous = 0;
      for (const mask of masks) {
        const changed = mask ^ previous;
        for (const { base, end, player, street } of blocks) {
          const bit = 1 << street;
          if (player === hero || !(changed & bit)) continue;
          const source = mask & bit ? against : reporting;
          strategySum.set(source.subarray(base, end), base);
        }
        values[hero][mask] = pot / 2 + judge.snapshot().evChips(hero);
        previous = mask;
      }
      if (direct) check(values[hero][7], direct[hero]);
      assert.ok(values[hero][7] + tolerance >= game.floorEV[hero]);
    }
    const versus = direct ?? [values[0][7], values[1][7]];
    const edge = (versus[0] + versus[1] - pot) / 2;
    assert.ok(edge >= -game.exploitability - tolerance && edge <= gap + tolerance);
    if (!direct) return { versus, edge };
    const subsetEdges = Array.from({ length: 8 }, (_, mask) =>
      mask ? (values[0][mask] + values[1][mask] - pot) / 2 : 0,
    );
    const edgeByStreet = [1, 2, 4].map((bit) => {
      const [x, y] = [1, 2, 4].filter((b) => b !== bit);
      const increment = (base) => subsetEdges[base | bit] - subsetEdges[base];
      // First or last in two permutations each, middle in one per other street.
      return (2 * increment(0) + increment(x) + increment(y) + 2 * increment(x | y)) / 6;
    });
    check(
      edgeByStreet.reduce((a, b) => a + b),
      edge,
    );
    return { versus, edge, judgeEdge: subsetEdges[7], edgeByStreet, subsetEdges };
  }
  const results = {
    deals,
    policies,
    validation,
    legacyVsPeer: pair(legacy, previous.profile, opponent, other.exploitability(), previous.versus),
    currentVsPeer: pair(current, next.profile, opponent, other.exploitability(), next.versus),
    currentVsLegacy: pair(current, next.profile, previous.profile, legacy.exploitability),
  };
  assert.equal(judge.completed, 0);
  judge.close();
  return results;
}
