// Run with PYTHONPATH pointing to the pinned GTO Lab solver directory.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { cpus } from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRun, defineSpot } from 'poker-flopsolve';
import { translate } from './river-lab-table.mjs';
import { riverSchedule } from '../research/solver/river.ts';
import { solveRiverWasm, runRiverSchedule } from '../research/solver/wasm.ts';
import { evaluateArena } from '../research/solver/arena.ts';
import { riffle, equivalent } from './compare-river.mjs';
import { panel, templates as originals } from './panel.mjs';
import { holdout14, seed14 } from './river14-panel.mjs';
import { fresh, seed13 } from './river13-panel.mjs';
import { explainChange } from './river12delta.mjs';
import { contributions } from './river-study-averages.mjs';

// --smoke exercises the entire pipeline on development boards only.
// --large and --fixed select the two independent dimensions of the benchmark.
// To parallelize independent fixed solves, --cache DIR reads outputs of
// river12lab.py keyed on the board, verifying the full case and budget.
// --stable runs the v1.3 comparison. Add --large to replay the 1.2 large boards.
// --predictive replays the v1.3 panel. Add --fresh14 for unseen boards.
const predictive = process.argv.includes('--predictive');
const unseen = process.argv.includes('--fresh14');
const stable = predictive || process.argv.includes('--stable');
assert.ok(!unseen || (predictive && !process.argv.includes('--large')));
const unguarded = process.argv.includes('--unguarded');
const smoke = process.argv.includes('--smoke');
const large = process.argv.includes('--large');
const fixed = process.argv.includes('--fixed');
const cache = process.argv.includes('--cache')
  ? process.argv[process.argv.indexOf('--cache') + 1]
  : undefined;
const output = process.env.RIFFLE_LAB_CACHE_OUT;
if (output) mkdirSync(output, { recursive: true });
if (cache || output) assert.ok(fixed, 'Only fixed iteration policies may be cached');
const holdout = stable && !large && !smoke;
const seed = smoke ? 973411 : large ? 2183421 : holdout ? (unseen ? seed14 : seed13) : 9011267;
const templates = holdout
  ? fresh.slice(0, 3).map(({ board, ...c }) => c)
  : originals.map((c, i) =>
      large
        ? {
            ...c,
            bets: [0.25, 0.5, 0.75, 1, 1.5, 2, 3],
            raises: [0.5, 1, 1.5],
            cap: 3,
            stack: [800, 500, 650][i],
          }
        : c,
    );
const games = holdout
  ? unseen
    ? holdout14
    : fresh
  : panel(seed, smoke ? 1 : large ? 4 : 8).map((g, i) => ({
      ...g,
      ...templates[i % templates.length],
    }));
const budgetMs = fixed ? null : smoke ? 100 : large ? 1000 : holdout ? 500 : 160;
const rounds = smoke || fixed ? 1 : 3;
const iterations = fixed ? (smoke ? 10 : holdout ? 500 : 1000) : 1_000_000;
const names = predictive
  ? ['stable', 'predictive', 'f32', 'numpy']
  : stable
    ? ['refined', 'stable', 'f32', 'f64', 'numpy']
    : ['accelerated', 'refined', 'f32', 'f64', 'numpy'];

function lab(c, useCache = true) {
  if (useCache && cache) {
    const result = JSON.parse(
      readFileSync(cache + '/' + c.board.replaceAll(' ', '') + '.json', 'utf8'),
    );
    assert.deepEqual(result.case, { ...c, budgetMs, iterations });
    return result;
  }
  const result = JSON.parse(
    execFileSync('python3', ['scripts/river12lab.py'], {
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
  if (useCache && output)
    writeFileSync(output + '/' + c.board.replaceAll(' ', '') + '.json', JSON.stringify(result));
  return result;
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
  const res = riffle(c, iterations, (s, n) => {
    const options = {
      averaging: name,
      stopAfterIteration: (t) => {
        if (!budgetMs && t !== iterations) return false;
        clockMs = performance.now() - start;
        return !!budgetMs && clockMs >= budgetMs;
      },
    };
    return name === 'refined' && unguarded
      ? runRiverSchedule(s, n, options, { ...riverSchedule(options), safeguard: false })
      : solveRiverWasm(s, n, options);
  });
  const ms = performance.now() - start;
  return { ...res, clockMs, ms, iterations: res.sol.iterations, engine: 'wasm' };
}
function play(c, b, r) {
  const results = {},
    order = names.map((_, i) => names[(i + b + r * (predictive ? 1 : 2)) % names.length]);
  for (const key of order) results[key] = run(c, key);
  const g = results[names[0]].sol;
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
    if (fixed) assert.equal(iterations, smoke ? 10 : holdout ? 500 : 1000);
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
      policyIteration: results[name].sol?.policyIteration,
      edges: matrix[i].map((x) => x.edge),
      seats: matrix[i].map((x) => x.ev),
    };
  });
  // Audit the direct edge by a separate telescoping sum, root to leaf.
  const attribution =
    stable && !fixed
      ? undefined
      : names.slice(0, 2).flatMap((name, i) =>
          ['f32', 'numpy'].map((vs) => {
            const p = names.indexOf(vs);
            const totals = {};
            for (const { path, edgeBp } of contributions(g, tables[i], tables[p])) {
              const depth = path.split('raise to').length - 1;
              const group =
                depth > 0
                  ? 'vs raise ' + depth
                  : path.startsWith('check / bet')
                    ? 'OOP vs bet'
                    : path.startsWith('bet')
                      ? 'IP vs bet'
                      : path === 'check'
                        ? 'IP open'
                        : 'OOP open';
              totals[group] = (totals[group] ?? 0) + (edgeBp * c.pot) / 1e4;
            }
            assert.ok(
              Math.abs(Object.values(totals).reduce((s, x) => s + x, 0) - matrix[i][p].edge) < 1e-8,
            );
            return { name, vs, totals };
          }),
        );
  const changes =
    fixed && !stable
      ? ['f32', 'numpy'].map((vs) => {
          const p = names.indexOf(vs);
          const gain = matrix[1][p].edge - matrix[0][p].edge;
          return { vs, ...explainChange(g, tables[0], tables[1], tables[p], gain) };
        })
      : undefined;
  const decisions = g.decisions.length;
  const edges = g.decisions.reduce((n, d) => n + d.actions.length, 0);
  const infosets = g.decisions.reduce((n, d) => n + hands[d.player], 0);
  const tree = { decisions, terminals: edges - decisions + 1, infosets };
  return {
    board: c.board,
    name: c.name,
    round: r + 1,
    hands,
    deals,
    tree,
    order,
    scores,
    attribution,
    changes,
  };
}
// A full run on an independent small tree warms the JS/Wasm entrypoints.
const warm = panel(973411, 1)[0];
for (const name of names.filter((key) => key !== 'numpy')) run(warm, name);
const { numpy, python } = lab(warm, false);
console.log(
  JSON.stringify({
    large,
    smoke,
    cachedNumPy: Boolean(cache),
    ...(predictive
      ? { version: '1.4', holdout: unseen }
      : stable
        ? { version: '1.3', holdout }
        : {}),
    safeguard: !unguarded,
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
