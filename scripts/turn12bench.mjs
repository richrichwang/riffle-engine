// node --import tsx scripts/turn12bench.mjs [fixture] [control|iterations|clock|replay] [budget]
// Fresh Node process per board and budget. Stdout is NDJSON.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineSpot, createRun } from 'poker-flopsolve';
import { solveWideTurn } from '../research/solver/wide.ts';
import { auditTurn } from './turn12audit.mjs';

const fixtures = {
  dry: 'Ks 9d 3c 2h',
  connected: 'Jh 8h 5s 7s',
};
const [name, mode = 'iterations', override] = process.argv.slice(2);
if (!name) {
  for (const kind of ['control', 'iterations', 'clock'])
    for (const key of Object.keys(fixtures)) {
      const result = spawnSync(
        process.execPath,
        ['--import', 'tsx', fileURLToPath(import.meta.url), key, kind],
        { stdio: 'inherit' },
      );
      assert.equal(result.status, 0, 'Benchmark failed on ' + key);
    }
  process.exit(0);
}
assert.ok(Object.hasOwn(fixtures, name), 'Unknown fixture');
assert.ok(['control', 'iterations', 'clock', 'replay'].includes(mode));
const board = fixtures[name];
const frozen =
  mode === 'replay'
    ? readFileSync(new URL('../research/solver/turn12.ndjson', import.meta.url), 'utf8')
        .trim()
        .split('\n')
        .map(JSON.parse)
        .find((r) => r.name === name && r.mode === (override ?? 'clock'))
    : undefined;
if (mode === 'replay') assert.equal(frozen?.board, board);
const budgetMs = mode === 'clock' ? Number(override ?? 15000) : undefined;
const iterations = mode === 'iterations' || mode === 'control' ? Number(override ?? 64) : undefined;
const menu = {
  betSizes: [
    [0.25, 0.5, 1],
    [0.25, 0.5, 1],
  ],
  raiseSizes: [0.5, 1],
  maxRaises: 2,
};
const c = {
  board,
  pot: 200,
  stack: 1000,
  oop: '22-TT,JJ:25%,A2s-AJs,AQs:50%,K5s-KQs,Q7s-QJs,J7s-JTs,T7s-T9s,97s,98s,86s,87s,75s,76s,65s,54s,ATo-AQo,KTo-KQo,QTo-QJo,JTo',
  ip: '55+,A2s+,K8s+,Q9s+,J9s+,T9s,98s,87s,76s:75%,65s:50%,ATo+,KTo+,QTo+,JTo:50%',
  ...menu,
  river: menu,
};
const { oop, ip, pot, stack } = c;
const menus = [c, c.river];
const bets = (p) => menus.map((m) => m.betSizes[p]);
const comparison = {
  board,
  pot,
  stack,
  oop,
  ip,
  betSizes: { oop: bets(0), ip: bets(1) },
  raiseSizes: menus.map((m) => m.raiseSizes),
  maxRaises: menus.map((m) => m.maxRaises + 1),
  allowAllIn: false,
  isomorphism: true,
};
const peerPackage = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve')), 'utf8'),
);
assert.equal(peerPackage.version, '0.5.0');
function cpuMs(mark) {
  const { user, system } = process.cpuUsage(mark);
  return (user + system) / 1000;
}
function timeCurrent() {
  const mark = process.cpuUsage();
  const start = performance.now();
  const solution = solveWideTurn({
    ...c,
    backend: 'wasm',
    openingPrior: 'uniform',
    iterations: frozen?.current.iterations ?? iterations ?? 100000,
    timeBudgetMs: budgetMs,
    averaging: frozen?.current.averaging ?? (mode === 'control' ? 'accelerated' : 'refined'),
  });
  const elapsedMs = performance.now() - start;
  const {
    backend,
    iterations: completed,
    ev,
    floorEV,
    exploitability,
    strategyBytes,
    timingMs,
    averaging,
    negativeRetention,
    representatives,
  } = solution;
  const stats = {
    backend,
    iterations: completed,
    elapsedMs,
    cpuMs: cpuMs(mark),
    ev,
    floorEV,
    exploitability,
    strategyBytes,
    timingMs,
    averaging,
    negativeRetention,
    representatives,
  };
  console.error(name, mode, 'Riffle', completed, 'iterations in', elapsedMs, 'ms');
  return { solution, stats };
}
function timePeer() {
  const mark = process.cpuUsage();
  const start = performance.now();
  const run = createRun(defineSpot(comparison), {
    workers: 1,
    precision: 'f32',
    algorithm: 'dcfr',
  });
  const ready = performance.now();
  let now = ready,
    pass = 0;
  const count = frozen?.peer.iterations ?? iterations;
  do {
    const before = now;
    run.step(1);
    now = performance.now();
    pass = pass ? 0.75 * pass + 0.25 * (now - before) : now - before;
  } while (count !== undefined ? run.completed < count : now - start + 2.5 * pass < budgetMs);
  const solution = run.snapshot();
  const ev = [0, 1].map((p) => pot / 2 + solution.evChips(p));
  const exploitability = solution.exploitability();
  const end = performance.now();
  assert.equal(run.workers, 1);
  assert.equal(solution.iterations, run.completed);
  assert.equal(run.engine, 'wasm');
  const stats = {
    name: peerPackage.name,
    version: peerPackage.version,
    backend: run.engine,
    workers: run.workers,
    algorithm: 'dcfr',
    precision: 'f32',
    iterations: run.completed,
    representatives: solution.spot.runouts.counts[1],
    elapsedMs: end - start,
    cpuMs: cpuMs(mark),
    setupMs: ready - start,
    trainingMs: now - ready,
    scoringMs: end - now,
    ev,
    exploitability,
  };
  run.close();
  console.error(name, mode, 'peer', stats.iterations, 'iterations in', stats.elapsedMs, 'ms');
  return { solution, stats };
}
const order =
  (Object.keys(fixtures).indexOf(name) + (mode === 'clock' ? 1 : 0)) % 2
    ? ['current', 'peer']
    : ['peer', 'current'];
const { current, peer } = Object.fromEntries(
  order.map((k) => [k, k === 'peer' ? timePeer() : timeCurrent()]),
);
const mismatchPct =
  100 *
  (Math.max(current.stats.elapsedMs, peer.stats.elapsedMs) /
    Math.min(current.stats.elapsedMs, peer.stats.elapsedMs) -
    1);
const replay = auditTurn(c, peer.solution, current.solution);
if (frozen) {
  const check = (a, b) => assert.ok(Math.abs(a - b) < 1e-4);
  for (const [key, result] of Object.entries({ current, peer })) {
    assert.equal(frozen[key].iterations, result.stats.iterations);
    check(frozen[key].ev[0], result.stats.ev[0]);
    check(frozen[key].exploitability, result.stats.exploitability);
  }
  check(frozen.replay.edge, replay.edge);
  console.log(JSON.stringify({ name, verified: frozen.mode }));
} else
  console.log(
    JSON.stringify({
      name,
      mode,
      board,
      pot,
      stack,
      oop,
      ip,
      menu,
      budgetMs,
      iterations,
      order,
      mismatchPct,
      hands: current.solution.hands,
      runouts: current.solution.runoutsEvaluated,
      current: current.stats,
      peer: peer.stats,
      replay,
      node: process.version,
      cpu: cpus()[0].model,
      maxRSSKiB: process.resourceUsage().maxRSS,
    }),
  );
