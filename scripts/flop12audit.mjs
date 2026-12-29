// Freeze the cross-engine interface before scoring either profile.
// strategyAt returns flattened hand-major rows. The scoring context accepts its
// own active-hand ordering, which may be strength sorted on the river.
import assert from 'node:assert/strict';
import { ActionKind, NodeKind, comboIndex, formatCard, defineSpot } from 'poker-flopsolve';
import { cardId, cardName } from '../shared/analyzer.ts';
import { rangeFromText, buildTree } from '../research/solver/river.ts';

export function audit(c, other, current, checkSelf = true, allowJamOnly = false) {
  const { board, pot, stack, oop, ip } = c;
  const menus = c.turn ? [c, c.turn, c.river] : [c, c.river];
  const initial = c.turn ? 3 : 4;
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
  assert.deepEqual(
    current.hands,
    ranges.map((r) => r.length),
  );
  let deals = 0;
  for (const x of ranges[0])
    for (const y of ranges[1]) if (!y.hand.some((k) => x.hand.includes(k))) deals++;
  assert.deepEqual(runouts.counts, c.turn ? [1, 49, 2352] : [1, 48]);
  const index = new Map();
  for (const [s, cards] of runouts.cards.entries()) {
    const w = initial + s;
    for (let i = 0; i < runouts.counts[s]; i++) {
      const ids = Array.from(cards.subarray(i * w, (i + 1) * w), (x) => cardId(formatCard(x)));
      assert.equal(new Set(ids).size, w);
      assert.equal(ids.slice(0, initial).map(cardName).join(' '), board);
      const resolved = other.spot.resolveBoard(Array.from(cards.subarray(i * w, (i + 1) * w)));
      assert.equal(resolved.round, s);
      index.set(ids.join('.'), { b: i, resolved });
    }
  }
  assert.equal(index.size, c.turn ? 2402 : 49);
  const nodes = new Map();
  const street = (s, amount) =>
    buildTree({ ...menus[s], board: cards, pot: amount, stack: stack - (amount - pot) / 2, ranges })
      .root;
  const decisions = menus.map(() => 0),
    raises = menus.map(() => 0),
    nonAllInRaises = menus.map(() => 0),
    actionBranches = menus.map(() => 0);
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
      if (count > 1) {
        const physical = runouts.counts[s];
        decisions[s] += physical;
        actionBranches[s] += count * physical;
        for (const label of labels)
          if (label.startsWith('raise to ')) {
            raises[s] += physical;
            if (paid + Number(label.slice(9)) < stack) nonAllInRaises[s] += physical;
          }
      }
      const key = line.join('/');
      assert.ok(!nodes.has(key));
      nodes.set(key, { n, labels, visited: new Uint8Array(runouts.counts[s]) });
      node.children.forEach((child, i) =>
        compare(child, t.edgeChild[edge + i], s, [...line, labels[i]], paid),
      );
    } else if (node.kind === 'fold') {
      assert.equal(t.kind[n], NodeKind.TerminalFold);
      assert.equal(t.payoff[n] / chipScale, node.folder === 0 ? -node.loss : node.loss);
    } else if (s < menus.length - 1) {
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

  // Riffle calls this callback once per opponent decision. Validate every
  // (action history, ordered board), even after zero-probability actions.
  // A board's hand ordering is stable across action histories.
  const cache = new WeakMap();
  let policies = 0,
    rows = 0,
    probabilities = 0;
  const versus = current.versus(({ line, board, player, actions, hands }) => {
    const { n, labels, visited } = nodes.get(line.join('/'));
    const { b, resolved } = index.get(board.join('.'));
    assert.equal(t.player[n], player);
    assert.equal(t.round[n], board.length - initial);
    assert.deepEqual(labels, actions);
    assert.equal(visited[b], 0);
    visited[b] = 1;
    const { probs } = other.strategyAt(n, resolved.board);
    let order = cache.get(hands);
    if (!order) {
      order = Int32Array.from(hands, (h) => {
        const k = orders[player][resolved.combos[comboIndex(...h)]];
        assert.ok(k >= 0);
        return k;
      });
      assert.equal(new Set(order).size, hands.length);
      cache.set(hands, order);
    }
    const a = actions.length;
    const mix = new Float64Array(hands.length * a);
    for (let i = 0; i < hands.length; i++)
      for (let j = 0; j < a; j++) mix[i * a + j] = probs[order[i] * a + j];
    policies++;
    rows += hands.length;
    probabilities += mix.length;
    return mix;
  });
  assert.equal(
    policies,
    decisions.reduce((x, y) => x + y),
  );
  assert.equal(probabilities * 8, current.strategyBytes);
  // Some fixtures allow only a shove, so record the actual raise counts.
  assert.ok(raises.every((v, i) => v >= nonAllInRaises[i]));
  if (!allowJamOnly) assert.ok(nonAllInRaises.every((v) => v > 0));
  const tolerance = 1e-4;
  const edge = (versus[0] + versus[1] - pot) / 2;
  assert.ok(
    edge >= -current.exploitability - tolerance && edge <= other.exploitability() + tolerance,
  );
  for (const seat of [0, 1]) assert.ok(versus[seat] + tolerance >= current.floorEV[seat]);

  // Replay average and both best responses through the independent TS
  // traversal on fixed runs. This catches faulty WASM policy expansion.
  const self = checkSelf ? current.replay() : undefined;
  if (self) {
    for (const key of ['ev', 'floorEV'])
      for (const player of [0, 1])
        assert.ok(
          Math.abs(current[key][player] - self[key][player]) < tolerance,
          key + ' ' + player + ' mismatch',
        );
    assert.ok(Math.abs(current.exploitability - self.exploitability) < tolerance);
  }
  return {
    deals,
    decisions,
    raises,
    nonAllInRaises,
    actionBranches,
    policies,
    rows,
    probabilities,
    versus,
    edge,
    self,
  };
}
