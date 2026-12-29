// node --import tsx scripts/flop11bench.mjs [boardName] [legacyPasses|--replay|--replay-pilot]
// One process per board, one active solver at a time. Stdout is NDJSON.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineSpot, createRun } from 'poker-flopsolve';
import { solveWideFlop } from '../research/solver/wide.ts';
import example from '../research/solver/wide-example.json' with { type: 'json' };
import { loadLegacy, legacyHash } from './flop11legacy.mjs';
import { audit } from './flop11audit.mjs';

const fixtures = {
  twoTone: ['Jh 8h 5s', 48],
  rainbow: ['Ks 9d 3c', 20],
  monotone: ['Qs 7s 2s', 20],
  paired: ['9c 9h 6d', 20],
  high: ['Ad Td 4s', 24],
  connected: ['8c 7d 6h', 24],
};
const [name, passes] = process.argv.slice(2);
if (!name) {
  for (const key of Object.keys(fixtures)) {
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', fileURLToPath(import.meta.url), key],
      { stdio: 'inherit' },
    );
    assert.equal(result.status, 0, 'Benchmark failed on ' + key);
  }
  process.exit(0);
}
assert.ok(Object.hasOwn(fixtures, name), 'Unknown fixture');
const [board, count] = fixtures[name];
// Replay frozen pass counts without the timer, including the development
// pilot. A replay verifies published outcomes and cannot be used for speed.
const replayFile =
  passes === '--replay'
    ? 'flop11.ndjson'
    : passes === '--replay-pilot'
      ? 'flop11-pilot.ndjson'
      : null;
const frozen = replayFile
  ? readFileSync(new URL('../research/solver/' + replayFile, import.meta.url), 'utf8')
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row))
      .find((row) => row.name === name)
  : null;
if (replayFile) assert.equal(frozen?.board, board, 'Board missing from ' + replayFile);
const iterations = frozen?.legacy.iterations ?? (passes === undefined ? count : Number(passes));
assert.ok(Number.isSafeInteger(iterations) && iterations > 0);
const c = { ...example, board, iterations };
const { oop, ip, pot, stack } = c;
const menus = [c, c.turn, c.river];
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
const solveLegacy = await loadLegacy();
const metrics = (s, elapsedMs) => ({
  backend: s.backend ?? 'typescript',
  iterations: s.iterations,
  elapsedMs,
  ev: s.ev,
  floorEV: s.floorEV,
  exploitability: s.exploitability,
  strategyBytes: s.strategyBytes,
  timingMs: s.timingMs,
  averaging: s.averaging ?? 'cubic',
  negativeRetention: s.negativeRetention ?? 0.2,
  representatives: s.representatives ?? 2352,
});
function cpuMs(mark) {
  const { user, system } = process.cpuUsage(mark);
  return (user + system) / 1000;
}
function timeGame(fn) {
  const mark = process.cpuUsage();
  const start = performance.now();
  const solution = fn();
  return {
    solution,
    stats: { ...metrics(solution, performance.now() - start), cpuMs: cpuMs(mark) },
  };
}

// Start from a real cold solve on the published 1.0 engine. Both other
// solvers receive the same budget rounded down to whole milliseconds.
const legacy = timeGame(() => solveLegacy(c));
const budgetMs = Math.floor(legacy.stats.elapsedMs);
console.error(name, 'v1.0', iterations, 'passes, clock', budgetMs, 'ms');
function timeCurrent() {
  const options = frozen
    ? {
        iterations: frozen.current.iterations,
        averaging: frozen.current.averaging,
        negativeRetention: frozen.current.negativeRetention,
      }
    : { iterations: 10000, timeBudgetMs: budgetMs };
  const r = timeGame(() => solveWideFlop({ ...c, backend: 'wasm', ...options }));
  assert.equal(r.solution.backend, 'wasm');
  assert.equal(r.solution.averaging, 'accelerated');
  assert.equal(r.solution.negativeRetention, frozen?.current.negativeRetention ?? 0.5);
  console.error(name, 'v1.1', r.stats.iterations, 'passes in', r.stats.elapsedMs, 'ms');
  return r;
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
  // evChips and exploitability cost roughly one full pass each.
  // Stop at the closest whole iteration after reserving both evaluations.
  do {
    const before = now;
    run.step(1);
    now = performance.now();
    pass = pass ? 0.75 * pass + 0.25 * (now - before) : now - before;
  } while (frozen ? run.completed < frozen.peer.iterations : now - start + 2.5 * pass < budgetMs);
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
    representatives: solution.spot.runouts.counts[2],
    elapsedMs: end - start,
    cpuMs: cpuMs(mark),
    setupMs: ready - start,
    trainingMs: now - ready,
    scoringMs: end - now,
    ev,
    exploitability,
  };
  run.close();
  console.error(name, 'peer', stats.iterations, 'passes in', stats.elapsedMs, 'ms');
  return { solution, stats };
}
const order = Object.keys(fixtures).indexOf(name) % 2 ? ['current', 'peer'] : ['peer', 'current'];
const { current, peer } = Object.fromEntries(
  order.map((k) => [k, k === 'peer' ? timePeer() : timeCurrent()]),
);
const mismatchPct =
  100 *
  (Math.max(legacy.stats.elapsedMs, current.stats.elapsedMs, peer.stats.elapsedMs) /
    Math.min(legacy.stats.elapsedMs, current.stats.elapsedMs, peer.stats.elapsedMs) -
    1);
const replay = audit(c, peer.solution, legacy.solution, current.solution);
if (frozen) {
  const check = (a, b) =>
    assert.ok(Math.abs(a - b) < 1e-4, 'Published replay differs by ' + (a - b));
  for (const [key, result] of Object.entries({ legacy, current, peer })) {
    assert.equal(frozen[key].iterations, result.stats.iterations);
    check(frozen[key].ev[0], result.stats.ev[0]);
    check(frozen[key].exploitability, result.stats.exploitability);
  }
  for (const key of ['legacyVsPeer', 'currentVsPeer', 'currentVsLegacy'])
    check(frozen[key].edge, replay[key].edge);
  console.log(JSON.stringify({ name, verified: replayFile }));
} else
  console.log(
    JSON.stringify({
      name,
      board,
      pot,
      stack,
      budgetMs,
      order: ['legacy', ...order],
      mismatchPct,
      withinFivePercent: mismatchPct <= 5,
      withinTwoPercent: mismatchPct <= 2,
      seed: c.seed,
      samples: c.samples,
      hands: legacy.solution.hands,
      runouts: legacy.solution.runoutsEvaluated,
      legacy: { version: '1.0.0', legacyHash, ...legacy.stats },
      current: current.stats,
      peer: peer.stats,
      ...replay,
      host: {
        cpu: cpus()[0].model,
        node: process.version,
        combinedMaxRSSKiB: process.resourceUsage().maxRSS,
      },
    }),
  );
