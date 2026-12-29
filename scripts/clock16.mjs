// Linux, Node 24. Pin this process to one available CPU. The two roots
// contain the JS builds of the 1.5.0 release tarball and the current checkout.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
const [oldRoot, newRoot, single] = process.argv.slice(2);
const load = (root) => import(pathToFileURL(resolve(root, 'research/solver/index.js')).href);
const old = await load(oldRoot),
  current = await load(newRoot);
const rows = readFileSync(new URL('../research/solver/small15.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((x) => JSON.parse(x));
const spots = rows.filter((x) => x.seed !== null);
assert.equal(spots.length, 36);
const target = spots.find((x) => x.i === 42);
assert.equal(target.spot.board, 'Qs 8s 9h Qh As');
const names = ['v15', 'reuse', 'inclusive'];
const budget = 50,
  rounds = 6,
  coldRounds = 12;
const round = (x) => Math.round(x * 1000) / 1000;
const fields = [
  'iterations',
  'firstUpdate',
  'endOfTraining',
  'total',
  'threadCpu',
  'longestUpdate',
  'setup',
  'scoring',
  'gap',
];
function run(row, name) {
  const { board, oop, ip, pot, stack, bets, raises, cap } = row.spot;
  const config = {
    board,
    oop,
    ip,
    pot,
    stack,
    betSizes: [bets, bets],
    raiseSizes: raises,
    maxRaises: cap,
    iterations: 1_000_000,
  };
  const engine = name === 'v15' ? old : current;
  let first,
    stop = 0,
    longest = 0,
    setup = null;
  const before = process.threadCpuUsage(),
    start = performance.now();
  let g;
  try {
    g =
      name === 'inclusive'
        ? engine.solveConfig({ ...config, timeBudgetMs: budget })
        : engine.solveRiverWasm(engine.toSpot(config), config.iterations, {
            averaging: 'tapered',
            stopAfterIteration(t) {
              const elapsed = performance.now() - start;
              if (t === 1) first = elapsed;
              else longest = Math.max(longest, elapsed - stop);
              stop = elapsed;
              return elapsed >= budget;
            },
          });
  } catch (e) {
    if (name !== 'inclusive' || !(e instanceof current.RiverTimeoutError)) throw e;
    const total = performance.now() - start,
      cpu = process.threadCpuUsage(before);
    return [
      e.iterations,
      e.iterations ? round(e.elapsedMs) : null,
      round(e.elapsedMs),
      round(total),
      (cpu.user + cpu.system) / 1000,
      null,
      round(e.setupMs),
      null,
      null,
    ];
  }
  const total = performance.now() - start,
    cpu = process.threadCpuUsage(before);
  if (name === 'inclusive') {
    const m = g.timingMs;
    assert.ok(m.stop === 'deadline' || m.stop === 'setup');
    assert.ok(
      Math.abs(m.total - m.setup - m.training - m.scoring) < 1e-6 && m.total <= total + 1e-6,
    );
    assert.equal(m.firstUpdateOnly, g.iterations === 1);
    setup = m.setup;
    first = m.firstUpdate;
    stop = setup + m.training;
    longest = m.longestUpdate;
  } else assert.ok(stop >= budget);
  assert.ok(total >= stop && g.iterations >= 1 && first <= stop + 1e-6);
  const arena = current.evaluateArena(g, [{ name, strategy: g.strategy }]);
  assert.equal(arena.deals, row.deals);
  assert.ok(Math.abs(arena.profiles[0].exploitability - g.exploitability) < 1e-8);
  return [
    g.iterations,
    round(first),
    round(stop),
    round(total),
    (cpu.user + cpu.system) / 1000,
    round(longest),
    setup === null ? null : round(setup),
    round(total - stop),
    +g.exploitability.toPrecision(11),
  ];
}
if (single) {
  assert.ok(names.includes(single));
  console.log(JSON.stringify(run(target, single)));
} else {
  console.log(
    JSON.stringify({
      budget,
      rounds,
      coldRounds,
      fields,
      names,
      cpu: cpus()[0].model,
      node: process.version,
    }),
  );
  const rotate = (k) => names.map((_, i) => names[(k + i) % names.length]);
  for (let r = 0; r < coldRounds; r++) {
    const scores = {};
    for (const name of rotate(r))
      scores[name] = JSON.parse(
        execFileSync(process.execPath, [fileURLToPath(import.meta.url), oldRoot, newRoot, name], {
          encoding: 'utf8',
        }),
      );
    console.log(JSON.stringify({ cold: true, r, i: target.i, scores }));
  }
  for (const name of names) run(rows[0], name);
  for (let r = 0; r < rounds; r++)
    for (const { i } of spots) {
      const row = rows.find((x) => x.i === i);
      const scores = {};
      for (const name of rotate(r + i)) scores[name] = run(row, name);
      console.log(JSON.stringify({ cold: false, r, i, scores }));
    }
}
