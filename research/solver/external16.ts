// Offline replay only. Vendor-specific exports must first be converted to this
// explicit physical-board format. No code or callbacks are read from the file.
import assert from 'node:assert/strict';
import { cardId, cardName } from '../../shared/analyzer.js';
import { evaluateArena } from './arena.js';
import { solveRiverAuto } from './backend.js';
import { toSpot } from './lab.js';
import { solveWideTurn, solveWideFlop, type WidePolicy } from './wide.js';
import type { DecisionNode, TreeNode, RiverSpot } from './river.js';

type Menu = Pick<RiverSpot, 'betSizes' | 'raiseSizes' | 'maxRaises'>;
export type Game = Menu & {
  board: string;
  pot: number;
  stack: number;
  oop: string;
  ip: string;
  turn?: Menu;
  river?: Menu;
};
export type ExternalNode = {
  board: string;
  line: string[];
  player: 0 | 1;
  actions: string[];
  rows: [string, ...number[]][];
};
export type Profile = {
  format: 'riffle-full-policy-1';
  source: string;
  game: Game;
  nodes: ExternalNode[];
};

function menuFields(candidate: Menu) {
  return (({ betSizes, raiseSizes, maxRaises }) => ({ betSizes, raiseSizes, maxRaises }))(
    candidate,
  );
}
function street(game: Game) {
  const { board, oop, ip, pot, stack, turn, river } = game;
  const length = board.trim().split(/\s+/).length;
  assert.ok([3, 4, 5].includes(length), 'Expected a flop, turn or river');
  if (length === 3) assert.ok(turn, 'Missing turn menu');
  if (length < 5) assert.ok(river, 'Missing river menu');
  const supported = {
    board,
    oop,
    ip,
    pot,
    stack,
    ...menuFields(game),
    ...(length === 3 ? { turn: menuFields(turn!) } : {}),
    ...(length < 5 ? { river: menuFields(river!) } : {}),
  };
  assert.deepEqual(game, supported, 'Only no-rake chip games with explicit menus are supported');
  return length;
}

function key(board: string, line: readonly string[]) {
  // Preserve the order of public cards and actions. Line includes earlier
  // streets but never inserts chance labels.
  return JSON.stringify([board, line]);
}
function combo(text: string) {
  assert.match(text, /^(?:[2-9TJQKA][shdc]){2}$/);
  const cards = [cardId(text.slice(0, 2)), cardId(text.slice(2))];
  assert.notEqual(cards[0], cards[1]);
  return cards
    .sort((a, b) => a - b)
    .map(cardName)
    .join('');
}

function reader(profile: Profile) {
  const nodes = new Map<string, ExternalNode>();
  const used = new Set<string>();
  for (const n of profile.nodes) {
    const id = key(n.board, n.line);
    assert.ok(!nodes.has(id), 'Duplicate decision ' + id);
    nodes.set(id, n);
  }
  function read({ line, board, player, actions, hands }: Parameters<WidePolicy>[0]) {
    if (actions.length === 1) return hands.map(() => [1]);
    const id = key(board.map(cardName).join(' '), line);
    const n = nodes.get(id);
    assert.ok(n, 'Missing decision ' + id);
    assert.equal(n.player, player, 'Wrong seat at ' + id);
    assert.deepEqual(n.actions, actions, 'Wrong action order or size at ' + id);
    assert.equal(n.rows.length, hands.length, 'Incomplete private hands at ' + id);
    const index = new Map<string, number[]>();
    for (const [hand, ...mix] of n.rows) {
      const handId = combo(hand);
      assert.ok(!index.has(handId), 'Duplicate combination at ' + id);
      assert.equal(mix.length, actions.length, 'Missing action probabilities');
      assert.ok(
        mix.every((v) => Number.isFinite(v) && v >= 0 && v <= 1),
        'Invalid probability',
      );
      const sum = mix.reduce((s, v) => s + v, 0);
      assert.ok(Math.abs(sum - 1) <= 1e-6, 'Probabilities must sum to one');
      index.set(
        handId,
        mix.map((p) => p / sum),
      );
    }
    used.add(id);
    return hands.map((h) => {
      const mix = index.get(combo(h.map(cardName).join('')));
      assert.ok(mix, 'Missing hand at ' + id);
      return mix;
    });
  }
  function finish() {
    assert.equal(used.size, nodes.size, 'Extraneous decisions');
    return used.size;
  }
  return { read, finish };
}

export function compareExternal(game: Game, profile: Profile, iterations: number) {
  assert.equal(profile.format, 'riffle-full-policy-1');
  assert.ok(typeof profile.source === 'string' && profile.source.trim(), 'Identify the source');
  assert.deepEqual(profile.game, game, 'Game metadata mismatch');
  assert.ok(Number.isSafeInteger(iterations) && iterations > 0);
  const count = street(game);
  const { read, finish } = reader(profile);
  const info = { source: profile.source, iterations };
  if (count === 5) {
    const sol = solveRiverAuto(toSpot({ ...game, iterations }), iterations, {
      averaging: 'tapered',
    });
    const paths = new Map<DecisionNode, string[]>();
    function visit(node: TreeNode, path: string[]) {
      if (node.kind !== 'decision') return;
      paths.set(node, path);
      node.children.forEach((c, i) => visit(c, [...path, node.actions[i]]));
    }
    visit(sol.root, []);
    const arena = evaluateArena(sol, [
      { name: 'Riffle', strategy: sol.strategy },
      {
        name: 'External',
        strategy: (n) =>
          read({
            board: sol.spot.board,
            player: n.player,
            line: paths.get(n)!,
            actions: n.actions,
            hands: sol.hands[n.player],
          }),
      },
    ]);
    const [riffle, external] = arena.profiles.map(({ selfEV: ev, floorEV, exploitability }) => ({
      ev,
      floorEV,
      exploitability,
    }));
    return {
      ...info,
      decisions: finish(),
      riffle,
      external,
      versus: arena.matrix[0][1].ev,
      edge: arena.matrix[0][1].edge,
    };
  }
  const params = { ...game, river: game.river!, iterations };
  const g = count === 3 ? solveWideFlop({ ...params, turn: game.turn! }) : solveWideTurn(params);
  const policy: WidePolicy = (s) => read(s).flat();
  const versus = g.versus(policy);
  const external = g.replay(policy);
  const { ev, floorEV, exploitability } = g;
  const edge = (versus[0] + versus[1] - game.pot) / 2;
  for (const seat of [0, 1]) {
    assert.ok(versus[seat] + 1e-4 >= floorEV[seat]);
    assert.ok(versus[seat] <= game.pot - external.floorEV[1 - seat] + 1e-4);
  }
  return {
    ...info,
    decisions: finish(),
    riffle: { ev, floorEV, exploitability },
    external,
    versus,
    edge,
  };
}
