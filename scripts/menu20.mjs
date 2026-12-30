// One fresh caller per game and limit. The WebAssembly peer always gets its
// own child process so neither side retains the other's training allocation.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { defineSpot, createRun, NodeKind, ActionKind, comboIndex } from 'poker-flopsolve';
import { cardId } from '../shared/analyzer.ts';
import { buildTree, rangeFromText } from '../research/solver/river.ts';
import { solveWideNative } from '../research/solver/native.ts';

const [id, mode, binary, worker] = process.argv.slice(2);
const load = (file) => readFileSync(new URL('../research/solver/' + file, import.meta.url), 'utf8');
const input = load('menu20-games.json');
const digest = createHash('sha256').update(input).digest('hex');
assert.equal(digest, 'ecb12db40ef0ce1805d0f9e04be5e75a54a104c989114d0a6789fd55696df83c');
const baseline = load('stable18.ndjson')
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s));
const controls = [2, 7, 9].map((i) => ({
  id: 'old' + i,
  config: baseline[2 * i].config,
  iterations: 56,
  budgetMs: baseline[2 * i + 1].budget,
}));
const game = [...JSON.parse(input), ...controls].find((x) => String(x.id) === id);
assert.ok(game && ['shape', 'uniform', 'fixed', 'timed'].includes(mode));
const c = game.config;
const { board, pot, stack, oop, ip } = c;
const menus = c.turn ? [c, c.turn, c.river] : [c, c.river];
const params = {
  board,
  oop,
  ip,
  pot,
  stack,
  betSizes: { oop: menus.map((x) => x.betSizes[0]), ip: menus.map((x) => x.betSizes[1]) },
  raiseSizes: menus.map((x) => x.raiseSizes),
  maxRaises: menus.map((x) => x.maxRaises + 1),
  chipScale: 1,
  allowAllIn: false,
  isomorphism: true,
  maxBytes: 2 ** 31 - 1,
};
const version = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve'))),
).version;
assert.equal(version, '0.5.0');
const budgetMs = mode === 'timed' ? game.budgetMs : 0;
const iterations = budgetMs ? 1000000 : mode === 'uniform' ? 1 : game.iterations;
const close = (a, b, tol = 1e-3) => assert.ok(Math.abs(a - b) < tol, a + ' vs ' + b);

// Compare every private weight, street transition, chip target and terminal
// payoff to an independent TypeScript tree. Count decision nodes per public
// board including checks that have no alternative.
function audit({ players, tree: t, runouts, chipScale }) {
  assert.equal(chipScale, 1);
  assert.ok(!runouts.approximate);
  const cards = board.split(' ').map(cardId);
  const ranges = [oop, ip].map((s) => rangeFromText(s, cards));
  const hands = ranges.map((range, p) => {
    assert.equal(players[p].combos.length, range.length);
    for (const h of range) assert.equal(players[p].weights[comboIndex(...h.hand)], h.weight);
    return range.length;
  });
  const decisions = [0, 0, 0];
  const actions = [0, 0, 0];
  const street = (s, base) =>
    buildTree({ ...menus[s], board: cards, pot: pot + 2 * base, stack: stack - base, ranges }).root;
  function visit(node, n, s, base) {
    const edge = t.firstEdge[n];
    if (node.kind === 'decision') {
      assert.equal(t.kind[n], NodeKind.Decision);
      assert.equal(t.player[n], node.player);
      const count = t.numEdges[n];
      const labels = Array.from({ length: count }, (_, i) => {
        const k = t.edgeAction[edge + i];
        if (k <= ActionKind.Call) return ['fold', 'check', 'call'][k];
        return (
          (t.edgeAction[edge] === ActionKind.Fold ? 'raise to ' : 'bet ') +
          (t.edgeTarget[edge + i] - base)
        );
      });
      assert.deepEqual(labels, node.actions);
      decisions[cards.length + s - 3]++;
      actions[cards.length + s - 3] += count;
      node.children.forEach((child, i) => visit(child, t.edgeChild[edge + i], s, base));
    } else if (node.kind === 'fold') {
      assert.equal(t.kind[n], NodeKind.TerminalFold);
      assert.equal(t.payoff[n], node.folder === 0 ? -node.loss : node.loss);
    } else if (s < menus.length - 1) {
      assert.equal(t.kind[n], NodeKind.Chance);
      assert.equal(t.pot[n], 2 * node.amount);
      const paid = node.amount - pot / 2;
      visit(paid === stack ? node : street(s + 1, paid), t.edgeChild[edge], s + 1, paid);
    } else {
      assert.equal(t.kind[n], NodeKind.TerminalShowdown);
      assert.equal(t.payoff[n], node.amount);
    }
  }
  visit(street(0, 0), 0, 0, 0);
  return { hands, decisions, actions };
}
function peer() {
  const start = performance.now();
  const spot = defineSpot(params);
  const run = createRun(spot, { workers: 1, precision: 'f32', algorithm: 'dcfr', iterations });
  const setup = performance.now() - start;
  let clock = setup;
  // At zero updates the peer's fallback is uniform. Native saves its
  // first pre-update strategy when the first-pass prior is uniform.
  if (mode !== 'uniform') {
    do {
      run.step(1);
      clock = performance.now() - start;
    } while (run.completed < iterations && (!budgetMs || clock < budgetMs));
  }
  assert.equal(run.workers, 1);
  assert.equal(run.engine, 'wasm');
  const result = run.snapshot();
  const ev = [0, 1].map((p) => pot / 2 + result.evChips(p));
  const exploitability = result.exploitability();
  // In 0.5.0 mode 1 is the same best response used by exploitability().
  // Check the two guarantees reproduce its public result.
  const [br0, br1] = result.solver.rootValues(1).totals;
  close((br0 + br1) / 2, exploitability);
  const floorEV = [pot / 2 - br1, pot / 2 - br0];
  const stats = {
    iterations: run.completed,
    ev,
    floorEV,
    exploitability,
    setup,
    clock,
    elapsed: performance.now() - start,
    peakKiB: process.resourceUsage().maxRSS,
  };
  run.close();
  return stats;
}
function native() {
  const uniform = mode === 'uniform' ? { openingPrior: 'uniform' } : {};
  const { policies, ...stats } = solveWideNative(
    { ...c, iterations, budgetMs, ...uniform, inspect: [] },
    { binary },
  );
  return stats;
}
if (mode === 'shape') {
  console.log(JSON.stringify({ id, board, ...audit(defineSpot(params)) }));
} else if (worker === 'peer') {
  console.log(JSON.stringify(peer()));
} else {
  const nativeFirst = (Number(id.replace('old', '')) % 2 === 0) === (mode === 'fixed');
  const r = {
    id,
    board,
    mode,
    budgetMs,
    nativeFirst,
    version,
    cpu: cpus()[0].model,
    node: process.version,
  };
  if (nativeFirst) r.native = native();
  r.peer = JSON.parse(
    execFileSync(
      process.execPath,
      ['--import', 'tsx', fileURLToPath(import.meta.url), id, mode, binary, 'peer'],
      { encoding: 'utf8' },
    ),
  );
  if (!nativeFirst) r.native = native();
  const shape = audit(defineSpot(params));
  assert.deepEqual(r.native.decisions, shape.decisions);
  assert.deepEqual(r.native.hands, shape.hands);
  assert.equal(r.native.threads, 1);
  r.actions = shape.actions;
  for (const x of [r.native, r.peer]) {
    close(x.ev[0] + x.ev[1], pot);
    close((pot - x.floorEV[0] - x.floorEV[1]) / 2, x.exploitability);
    if (budgetMs) assert.ok(x.clock >= budgetMs);
    else assert.equal(x.iterations, mode === 'uniform' && x === r.peer ? 0 : iterations);
  }
  if (mode === 'uniform') {
    for (const key of ['ev', 'floorEV'])
      for (const p of [0, 1]) close(r.native[key][p], r.peer[key][p]);
    close(r.native.exploitability, r.peer.exploitability);
  }
  console.log(JSON.stringify(r));
}
