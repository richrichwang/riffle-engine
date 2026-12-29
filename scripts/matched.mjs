import { solveRiverEnsemble } from '../research/solver/ensemble.ts';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { evaluateArena } from '../research/solver/arena.ts';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { cardName } from '../shared/analyzer.ts';
import { riffle, flopsolve, equivalent, audit } from './compare-river.mjs';
import { panel, templates } from './panel.mjs';

function gtoLab(c, game) {
  const res = JSON.parse(
    execFileSync('python3', ['scripts/gto-lab.py'], {
      input: JSON.stringify(c),
      maxBuffer: 32 * 1024 * 1024,
    }),
  );
  const order = game.spot.ranges.map((range, p) => {
    assert.equal(Object.keys(res.hands[p]).length, range.length);
    return range.map(({ hand, weight }) => {
      const [j, w] = res.hands[p][hand.map(cardName).sort().join('')];
      assert.equal(weight, w);
      return j;
    });
  });
  const rows = [];
  function walk(d, node) {
    if (d.kind !== 'decision') {
      assert.deepEqual(d, node);
      return;
    }
    assert.equal(d.player, node.player);
    assert.deepEqual(d.actions, node.actions);
    rows[d.id] = order[d.player].map((j) => node.rows[j]);
    d.children.forEach((child, i) => walk(child, node.children[i]));
  }
  walk(game.root, res.tree);
  return { ...res, rows };
}
const holdout = process.argv.includes('--holdout');
const final = process.argv.includes('--final');
const seed = final ? 661207 : holdout ? 815177 : 973411;
const averaging = final ? 'ensemble' : holdout ? 'balanced' : 'adaptive';
function play(c) {
  const keys = ['Riffle', 'poker-flopsolve', 'GTO Lab'];
  const times = [[], [], []];
  let baseline, peer;
  for (let j = -1; j < 3; j++) {
    for (const p of j % 2 ? [0, 1] : [1, 0]) {
      const start = performance.now();
      if (p === 0)
        baseline = riffle(
          c,
          c.iterations,
          final ? solveRiverEnsemble : (spot, n) => solveRiverWasm(spot, n, { averaging }),
        );
      else peer = flopsolve(c, c.iterations, 'f64');
      if (j >= 0) times[p].push(performance.now() - start);
    }
  }
  const g = baseline.sol,
    ref = gtoLab(c, g);
  times[2].push(ref.ms);
  const tables = [g.decisions.map((d) => g.strategy(d)), equivalent(g, peer.sol), ref.rows];
  const { matrix, profiles, deals, hands } = evaluateArena(
    g,
    tables.map((rows, i) => ({ name: keys[i], strategy: (d) => rows[d.id] })),
  );
  const engines = profiles.map(({ name, selfEV, exploitability, floorEV }, i) => {
    const own = [baseline, peer, ref][i];
    const pair = audit(g, tables[i]);
    const error = Math.max(
      Math.abs(own.gap - exploitability),
      Math.abs(own.ev - selfEV[0]),
      Math.abs(pair.ev - own.ev),
      Math.abs(pair.gap - own.gap),
    );
    assert.ok(error < 1e-8, String(error));
    return {
      name,
      ev: selfEV[0],
      gap: exploitability,
      floorEV,
      error,
      ms: times[i],
      edge: matrix[0][i].edge,
    };
  });
  const previous = holdout || final ? riffle(c, c.iterations, solveRiverWasm).sol : null;
  const vsOld =
    holdout || final
      ? evaluateArena(g, [
          { name: 'Old', strategy: previous.strategy },
          ...tables.map((rows, i) => ({ name: keys[i], strategy: (d) => rows[d.id] })),
        ])
      : null;
  return {
    name: c.name,
    board: c.board,
    hands,
    deals,
    engines,
    ...(final ? { selected: g.selected, components: g.components } : {}),
    ...(holdout || final
      ? {
          previous: {
            gap: previous.exploitability,
            edge: vsOld.matrix[0].slice(1).map((x) => x.edge),
          },
        }
      : {}),
  };
}
const iterations = final ? 1000 : 500;
console.log(
  JSON.stringify({
    templates,
    seed,
    averaging,
    iterations,
    peer: 'poker-flopsolve@0.5.0 f64',
    gtoLab: '1a5b8bc75efbc004779bc3af0e44186a972b4d79',
    node: process.version,
  }),
);
for (const c of panel(seed, final ? 8 : holdout ? 6 : 4))
  console.log(JSON.stringify(play({ ...c, iterations })));
