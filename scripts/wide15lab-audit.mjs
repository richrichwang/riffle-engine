// External validation code only. Excluded from all solver clocks.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardId } from '../shared/analyzer.ts';
import { rangeFromText, buildTree } from '../research/solver/river.ts';
import { upstream } from './wide15lab-fixtures.mjs';

const id = ([a, b]) => Math.min(a, b) * 52 + Math.max(a, b);
const rangesFor = (c) => [c.oop, c.ip].map((r) => rangeFromText(r, c.board.split(' ').map(cardId)));
function close(a, b, tol = 1e-7) {
  assert.ok(Math.abs(a - b) < tol, 'Disagreement: ' + a + ' vs ' + b);
}

// A compact copy of Riffle's public tree. Amounts are measured from
// the start of this game, including chips paid in earlier streets.
function treeFor(c) {
  const menus = c.turn ? [c, c.turn, c.river] : [c, c.river];
  function extend(node, s) {
    if (node.kind === 'decision')
      return {
        kind: node.kind,
        player: node.player,
        actions: node.actions,
        children: node.children.map((q) => extend(q, s)),
      };
    if (node.kind === 'fold' || s + 1 === menus.length) return node;
    const stack = c.stack + c.pot / 2 - node.amount;
    const child =
      stack > 0 ? buildTree({ ...menus[s + 1], stack, pot: 2 * node.amount }).root : node;
    return { kind: 'chance', next: extend(child, s + 1) };
  }
  return extend(buildTree(c).root, 0);
}

function countTree(root, reps, handCounts) {
  const result = { decision: 0, chance: 0, terminal: 0, storage_bytes: 0 };
  function visit(t, s) {
    const k = reps[s];
    if (t.kind === 'decision') {
      result.decision += k;
      result.storage_bytes += k * 8 * t.actions.length * handCounts[t.player];
      for (const child of t.children) visit(child, s);
    } else if (t.kind === 'chance') {
      result.chance += k;
      visit(t.next, s + 1);
    } else result.terminal += k;
  }
  visit(root, 0);
  return result;
}

export function physical(c) {
  const reps = c.turn ? [1, 49, 2352] : [1, 48];
  const rr = rangesFor(c);
  const { decision, chance, terminal } = countTree(
    treeFor(c),
    reps,
    rr.map((r) => r.length),
  );
  let deals = 0;
  for (const a of rr[0])
    for (const b of rr[1]) if (!a.hand.some((k) => b.hand.includes(k))) deals++;
  return { decision, chance, terminal, deals };
}

export function auditLab(c, prefix, game) {
  const { config, cards, hands, stats, topology } = JSON.parse(
    readFileSync(prefix + '.json', 'utf8'),
  );
  assert.deepEqual(c, config);
  assert.deepEqual(treeFor(c), topology);
  const full = physical(c);
  for (const k of ['decision', 'chance', 'terminal']) assert.equal(full[k], stats.nodes[k]);
  const raw = readFileSync(prefix + '.bin');
  assert.equal(raw.length, stats.policyBytes);
  const policy = new Float64Array(raw.buffer, raw.byteOffset, raw.length / 8);
  const ranges = rangesFor(c);
  const indices = hands.map((h, p) => {
    const map = new Map(h.map(([a, b, w], k) => [id([cardId(a), cardId(b)]), [k, w]]));
    assert.equal(h.length, ranges[p].length);
    assert.equal(map.size, h.length);
    for (const { hand, weight } of ranges[p]) assert.equal(map.get(id(hand))[1], weight);
    return map;
  });
  const deck = cards.map(cardId);
  assert.equal(new Set(deck).size, 52);
  const nodes = new Map();
  let offset = 0,
    blocks = 0;
  function index(t, board, line) {
    if (t.kind === 'chance') {
      for (const card of deck) if (!board.includes(card)) index(t.next, [...board, card], line);
    } else if (t.kind === 'decision') {
      const k = line.join('/');
      if (!nodes.has(k))
        nodes.set(k, { labels: t.actions, player: t.player, positions: new Map() });
      const current = nodes.get(k);
      const key = board.join('.');
      assert.ok(!current.positions.has(key));
      current.positions.set(key, offset);
      blocks++;
      offset += hands[t.player].length * t.actions.length;
      t.children.forEach((child, i) => index(child, board, [...line, t.actions[i]]));
    }
  }
  index(topology, c.board.split(' ').map(cardId), []);
  assert.equal(blocks, full.decision);
  assert.equal(offset, policy.length);
  const cache = new WeakMap();
  const seen = new Set();
  let cells = 0;
  const profile = ({ board, line, player, actions, hands }) => {
    const { labels, player: actor, positions } = nodes.get(line.join('/'));
    assert.equal(player, actor);
    assert.deepEqual(actions, labels);
    const start = positions.get(board.join('.'));
    assert.notEqual(start, undefined);
    let order = cache.get(hands);
    if (!order) {
      order = Int32Array.from(hands, (h) => indices[player].get(id(h))[0]);
      assert.equal(new Set(order).size, hands.length);
      cache.set(hands, order);
    }
    const n = actions.length;
    const mix = new Float64Array(hands.length * n);
    for (let i = 0; i < hands.length; i++)
      for (let j = 0; j < n; j++) mix[i * n + j] = policy[start + order[i] * n + j];
    if (!seen.has(start)) {
      cells += mix.length;
      seen.add(start);
    }
    return mix;
  };
  const versus = game.versus(profile);
  assert.equal(seen.size, blocks);
  assert.equal(cells * 8, game.strategyBytes);
  const score = game.replay(profile);
  for (const p of [0, 1]) {
    close(score.ev[p], stats.ev[p]);
    close(score.floorEV[p], stats.floorEV[p]);
    assert.ok(versus[p] + 1e-4 >= game.floorEV[p]);
    assert.ok(versus[p] + stats.floorEV[1 - p] <= c.pot + 1e-4);
  }
  close(score.exploitability, stats.exploitability);
  const result = {
    versus,
    edge: (versus[0] + versus[1] - c.pot) / 2,
    checked: score,
    blocks,
    cells,
  };
  if (c.turn && stats.budgetMs === null) {
    // Change the opponent from Riffle to Lab one street at a time.
    // Bits 0, 1, 2 choose Lab on flop, turn, river respectively.
    // Average each street's marginal effect over all six permutations.
    const hybrids = Array.from({ length: 8 }, (_, mask) =>
      mask === 7
        ? versus
        : game.versus((state) => (mask & (1 << (state.board.length - 3)) ? profile(state) : null)),
    );
    for (const p of [0, 1]) close(hybrids[0][p], game.ev[p], 1e-4);
    const edge = hybrids.map(([oop, ip]) => (oop + ip - c.pot) / 2);
    const streetEdges = [1, 2, 4].map((bit) => {
      let value = 0;
      for (let i = 0; i < 8; ++i)
        if (!(i & bit)) {
          const weight = i === 0 || (i | bit) === 7 ? 1 / 3 : 1 / 6;
          value += weight * (edge[i | bit] - edge[i]);
        }
      return value;
    });
    close(
      streetEdges.reduce((a, b) => a + b, 0),
      result.edge,
    );
    result.attribution = { hybrids, streetEdges };
  }
  return result;
}

export function auditRust(c, lab, game) {
  assert.equal(lab.upstream, upstream);
  assert.deepEqual(c, lab.config);
  const rr = rangesFor(c);
  const handCounts = rr.map((v) => v.length);
  const cards = Array.from({ length: 52 }, (_, i) =>
    cardId('23456789TJQKA'[i % 13] + 'cdhs'[Math.floor(i / 13)]),
  );
  const combos = new Map();
  for (let i = 0; i < 52; i++)
    for (let j = i + 1; j < 52; j++) combos.set(id([cards[i], cards[j]]), combos.size);
  rr.forEach((r, p) => {
    assert.deepEqual(
      r.map(({ hand }) => combos.get(id(hand))).sort((a, b) => a - b),
      lab.hands[p],
    );
  });
  // As 9s 6s has three swappable off-board suits. Ten spade turns leave
  // 9+13 river classes; the other thirteen turns leave 10+12+13 classes.
  // Jc 7c 2d Ts has no such transposition.
  // For an unpaired two-tone flop, 23 represented turns leave the
  // two unused suits interchangeable. The other 13 break that symmetry.
  const twoTone = c.board === 'Ks Td 7s';
  const reps = c.turn
    ? twoTone
      ? [1, 36, 23 * 35 + 13 * 48]
      : [1, 23, 10 * 22 + 13 * 35]
    : [1, 48];
  assert.equal(game.representatives, reps.at(-1));
  const root = treeFor(c);
  assert.deepEqual(countTree(root, reps, handCounts), lab.stats.nodes);
  const paths = [];
  function visit(node, path) {
    if (node.kind !== 'decision') return;
    const actions = node.actions.map((a) => {
      if (a === 'check') return 'x';
      if (a === 'fold') return 'f';
      if (a === 'call') return 'c';
      const x = Number(a.split(' ').at(-1));
      return (x === c.stack ? 'a' : a.startsWith('bet ') ? 'b' : 'r') + x;
    });
    paths.push({ path: path.join(' '), actions, player: node.player });
    node.children.forEach((child, i) => visit(child, [...path, actions[i]]));
  }
  visit(root, []);
  assert.deepEqual(paths, lab.paths);
  close(lab.stats.ev[0] + lab.stats.ev[1], c.pot, 0.001);
  close((c.pot - lab.stats.floorEV[0] - lab.stats.floorEV[1]) / 2, lab.stats.exploitability);
  // The first iteration is a fully uniform strategy on every street.
  // Its EV and both best responses test payoff and probability conventions
  // for the entire multi-street tree, independently of subsequent updates.
  if (lab.mode === 'uniform') {
    for (const p of [0, 1]) {
      close(game.ev[p], lab.stats.ev[p], 0.001);
      close(game.floorEV[p], lab.stats.floorEV[p], 0.001);
    }
    close(game.exploitability, lab.stats.exploitability, 0.001);
  }
  return { startingDecisions: paths.length, handCounts };
}
