// Run with PYTHONPATH pointing to the pinned GTO Lab solver directory.
import assert from 'node:assert/strict';
import { cpus } from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRun, defineSpot } from 'poker-flopsolve';
import { cardName } from '../shared/analyzer.ts';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { evaluateArena } from '../research/solver/arena.ts';
import { riffle, equivalent } from './compare-river.mjs';
import { panel, templates } from './panel.mjs';
import { contributions } from './river-study-averages.mjs';

const control = process.argv.includes('--control');
const smoke = process.argv.includes('--smoke');
const fixed = process.argv.includes('--fixed');
const seed = control || smoke ? 973411 : 9011267;
const games = panel(seed, smoke ? 1 : control ? 4 : 8);
const budgetMs = control || fixed ? null : smoke ? 50 : 160;
const rounds = control || smoke || fixed ? 1 : 3,
  iterations = control ? 500 : fixed ? 1000 : 1_000_000;
const names = [
  'adaptive',
  'accelerated',
  ...(control ? ['standard', 'cubic', 'recent', 'balanced'] : []),
  'f32',
  'f64',
  'numpy',
];

function lab(c) {
  return JSON.parse(
    execFileSync('python3', ['scripts/river11lab.py'], {
      input: JSON.stringify({ ...c, budgetMs, iterations }),
      env: {
        ...process.env,
        OPENBLAS_NUM_THREADS: '1',
        MKL_NUM_THREADS: '1',
        OMP_NUM_THREADS: '1',
      },
      maxBuffer: 32 * 1024 * 1024,
    }),
  );
}
function translate(g, res) {
  const order = g.spot.ranges.map((range, p) => {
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
  walk(g.root, res.tree);
  return rows;
}
function run(c, name) {
  if (name === 'numpy') return lab(c);
  const start = performance.now();
  let clockMs;
  // All solvers see the same deadline from parsing ranges through the final
  // complete iteration. Both self EV and BR evaluations are timed separately.
  if (name === 'f32' || name === 'f64') {
    const { board, pot, stack, oop, ip, bets, raises, cap } = c;
    const spot = defineSpot({
      board,
      pot,
      stack,
      oop,
      ip,
      betSizes: [bets],
      raiseSizes: raises,
      maxRaises: cap + 1,
      allowAllIn: false,
    });
    const r = createRun(spot, { iterations, workers: 1, algorithm: 'dcfr', precision: name });
    try {
      do {
        r.step(budgetMs ? 1 : iterations);
        clockMs = performance.now() - start;
      } while (budgetMs && clockMs < budgetMs && r.completed < iterations);
      const sol = r.snapshot(),
        ev = (sol.ev(0) * pot) / 100,
        gap = sol.exploitability();
      const ms = performance.now() - start;
      assert.equal(sol.iterations, r.completed);
      assert.equal(r.workers, 1);
      return { sol, ev, gap, clockMs, ms, iterations: r.completed, engine: r.engine };
    } finally {
      r.close();
    }
  }
  const res = riffle(c, iterations, (s, n) =>
    solveRiverWasm(s, n, {
      averaging: name,
      stopAfterIteration: (t) => {
        if (!budgetMs && t !== iterations) return false;
        clockMs = performance.now() - start;
        return !!budgetMs && clockMs >= budgetMs;
      },
    }),
  );
  const ms = performance.now() - start;
  return { ...res, clockMs, ms, iterations: res.sol.iterations, engine: 'wasm' };
}
function play(c, b, r) {
  const results = {},
    order = names.map((_, i) => names[(i + b + r * 2) % names.length]);
  for (const key of order) results[key] = run(c, key);
  const g = results.adaptive.sol;
  const tables = names.map((name) => {
    const entry = results[name];
    if (name === 'numpy') return translate(g, entry);
    if (name.startsWith('f')) return equivalent(g, entry.sol);
    return g.decisions.map((d) => entry.sol.strategy(d));
  });
  const { matrix, profiles, hands, deals } = evaluateArena(
    g,
    names.map((name, i) => ({ name, strategy: (d) => tables[i][d.id] })),
  );
  const scores = profiles.map(({ name, selfEV, floorEV, exploitability }, i) => {
    const { gap, ev, iterations, clockMs, ms, engine } = results[name];
    const error = Math.max(Math.abs(gap - exploitability), Math.abs(ev - selfEV[0]));
    assert.ok(error < (name === 'f32' ? 1e-5 : 1e-8), name + ' ' + error);
    if (control || fixed) assert.equal(iterations, control ? 500 : 1000);
    if (budgetMs) assert.ok(clockMs >= budgetMs);
    return {
      name,
      engine: engine ?? 'numpy',
      iterations,
      clockMs,
      ms,
      ev: selfEV[0],
      floorEV,
      gap: exploitability,
      error,
      exponents: results[name].sol?.averageExponents,
      edges: matrix[i].map((x) => x.edge),
    };
  });
  // Audit the direct edge by a separate telescoping sum, root to leaf.
  const attribution = names.slice(0, 2).map((name, i) => {
    const p = names.indexOf('f32');
    const parts = contributions(g, tables[i], tables[p]).map(({ path, edgeBp }) => ({
      path,
      edge: (edgeBp * c.pot) / 1e4,
    }));
    assert.ok(Math.abs(parts.reduce((s, x) => s + x.edge, 0) - matrix[i][p].edge) < 1e-8);
    return { name, vs: 'f32', parts };
  });
  return { board: c.board, name: c.name, round: r + 1, hands, deals, order, scores, attribution };
}
const warm = panel(973411, 1)[0];
for (const name of names.filter((key) => key !== 'numpy')) run(warm, name);
const { numpy, python } = lab(warm);
console.log(
  JSON.stringify({
    control,
    seed,
    templates,
    names,
    rounds,
    budgetMs,
    iterations,
    peer: 'poker-flopsolve@0.5.0',
    gtoLab: '1a5b8bc75efbc004779bc3af0e44186a972b4d79',
    cpu: cpus()[0].model,
    node: process.version,
    python,
    numpy,
  }),
);
for (let r = 0; r < rounds; r++)
  for (const [b, c] of games.entries()) console.log(JSON.stringify(play(c, b, r)));
