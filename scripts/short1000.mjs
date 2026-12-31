// Short-job test (plan section 4): 1,000 fresh native river solves, idle and
// under controlled contention. Same workload as research/solver/cold19.md:
// the 36 seeded rivers of small15.ndjson, 512 updates, full output parsed,
// one new native process per solve, wall time taken by the caller.
//
//   taskset -c 3 node --import tsx scripts/short1000.mjs BINARY idle   > idle.ndjson
//   taskset -c 3 node --import tsx scripts/short1000.mjs BINARY loaded > loaded.ndjson
//   node --import tsx scripts/short1000.mjs BINARY idle|loaded --unpinned      # where pinning is impossible
//   node --import tsx scripts/short1000.mjs BINARY idle --unpinned --count 72  # dry run, not evidence
//
// Pinned to one CPU, "loaded" keeps one busy worker thread on that CPU for
// the whole run, as cold19 did. With --unpinned (macOS cannot pin) "loaded"
// keeps one busy worker per logical CPU, so every CPU the solve can land on
// is contended, and "idle" is evidence only if the one-minute load average
// is below 1 when the run starts. Anything else is labelled "not evidence"
// and exits 3.
//
// Requirement: 99th percentile below 50 ms in each condition, and every
// solve equal to the TypeScript reference solve of the same game within
// TOLERANCE on both seat values, both best-response floors, exploitability
// and every strategy probability. The slowest solve and every solve at or
// above 50 ms are listed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { availableParallelism, cpus, loadavg } from 'node:os';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { solveFreshRiver } from '../research/solver/fresh17.ts';
import { solveFreshRiverNative } from '../research/solver/native.ts';

const UPDATES = 512;
const LIMIT_MS = 50;
const TOLERANCE = 1e-9; // chips for values, probability for strategies
const SEED = 2026123050;
const args = process.argv.slice(2);
const flag = (name) => args.includes('--' + name);
const value = (name, fallback) => (flag(name) ? args[args.indexOf('--' + name) + 1] : fallback);
const [binaryPath, mode] = args;
if (!binaryPath || !['idle', 'loaded'].includes(mode)) {
  console.error('Usage: node --import tsx scripts/short1000.mjs BINARY idle|loaded [--count N] [--unpinned]');
  process.exit(2);
}
const binary = resolve(binaryPath);
const count = Number(value('count', 1000));
const pinned = availableParallelism() === 1;
if (!pinned && !flag('unpinned')) {
  console.error('Pin the caller to one CPU (taskset -c N), or pass --unpinned for a dry run that is not evidence.');
  process.exit(2);
}

const panel = readFileSync(new URL('../research/solver/small15.ndjson', import.meta.url), 'utf8')
  .trim().split('\n').map((s) => JSON.parse(s)).filter((x) => x.seed !== null);
assert.equal(panel.length, 36);
const game = ({ board, oop, ip, pot, stack, bets, raises, cap }) => ({
  board, oop, ip, pot, stack, betSizes: [bets, bets], raiseSizes: raises, maxRaises: cap,
});

function profile(solution) {
  const { iterations, policyIteration, ev, floorEV, hands, exploitability } = solution;
  const decisions = [];
  (function visit(d, line) {
    if (d.kind !== 'decision') return;
    decisions.push({ line, player: d.player, actions: d.actions, rows: solution.strategy(d) });
    d.children.forEach((child, i) => visit(child, [...line, d.actions[i]]));
  })(solution.root, []);
  return { iterations, policyIteration, ev, floorEV, hands, exploitability, decisions };
}

/** Largest numeric difference between two results; Infinity if their shape differs. */
function distance(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b);
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length)
    return a.reduce((worst, x, i) => Math.max(worst, distance(x, b[i])), 0);
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length || keys.some((k) => !(k in b))) return Infinity;
    return keys.reduce((worst, k) => Math.max(worst, distance(a[k], b[k])), 0);
  }
  return a === b ? 0 : Infinity;
}

// References first, outside every clock.
const references = panel.map(({ spot }) => {
  const { solution } = solveFreshRiver(game(spot), { iterations: UPDATES, minIterations: UPDATES, timeBudgetMs: 10000 });
  assert.equal(solution.iterations, UPDATES);
  return profile(solution);
});

// A fixed shuffle of the 36 games, repeated until `count` solves are scheduled.
let state = SEED;
const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const schedule = [];
while (schedule.length < count) {
  const cycle = panel.map((_, i) => i);
  for (let i = cycle.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [cycle[i], cycle[j]] = [cycle[j], cycle[i]];
  }
  schedule.push(...cycle);
}
schedule.length = count;

const loadBefore = loadavg()[0];
const quiet = pinned || mode === 'loaded' || loadBefore < 1;
const workers = [];
for (let i = 0; i < (mode === 'idle' ? 0 : pinned ? 1 : availableParallelism()); i++) {
  const worker = new Worker("require('node:worker_threads').parentPort.postMessage('ready');for(;;){}", { eval: true });
  await once(worker, 'message');
  workers.push(worker);
}
const times = [];
const misses = [];
let inaccurate = 0, exact = 0, worst = 0;
try {
  schedule.forEach((g, n) => {
    const input = game(panel[g].spot);
    const start = performance.now();
    const { solution } = solveFreshRiverNative(input, { binary, iterations: UPDATES });
    const elapsedMs = performance.now() - start;
    const gap = distance(solution, references[g]);
    const accurate = gap <= TOLERANCE && solution.iterations === UPDATES;
    if (!accurate) inaccurate++;
    if (gap === 0) exact++;
    worst = Math.max(worst, gap);
    times.push(elapsedMs);
    const row = { kind: 'solve', n, game: panel[g].i, mode, elapsedMs, accurate, largestDifference: gap };
    if (elapsedMs >= LIMIT_MS) misses.push(row);
    console.log(JSON.stringify(row));
  });
} finally {
  await Promise.all(workers.map((worker) => worker.terminate()));
}
const sorted = [...times].sort((a, b) => a - b);
const rank = (q) => sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)]; // nearest rank
const slowest = times.indexOf(sorted.at(-1));
const complete = count === 1000;
const passed = rank(0.99) < LIMIT_MS && inaccurate === 0;
const summary = {
  kind: 'summary', mode, solves: count, updates: UPDATES, limitMs: LIMIT_MS, tolerance: TOLERANCE,
  p50Ms: rank(0.5), p95Ms: rank(0.95), p99Ms: rank(0.99), maxMs: sorted.at(-1),
  slowest: { n: slowest, game: panel[schedule[slowest]].i },
  atOrAboveLimit: misses.length, misses,
  inaccurate, bitIdentical: exact, largestDifference: worst,
  pinnedToOneCpu: pinned, busyWorkers: workers.length, logicalCpus: availableParallelism(),
  loadAverageAtStart: loadBefore, loadAverageAtEnd: loadavg()[0],
  cpu: cpus()[0].model, node: process.version,
  binarySha256: createHash('sha256').update(readFileSync(binary)).digest('hex'),
  verdict: !quiet || !complete ? 'not evidence' : passed ? 'pass' : 'fail',
  ...(!quiet ? { reason: 'the machine was not idle when the run started' } : !complete ? { reason: 'fewer than 1,000 solves' } : {}),
  wouldPass: passed,
};
console.log(JSON.stringify(summary));
process.exitCode = summary.verdict === 'pass' ? 0 : summary.verdict === 'fail' ? 1 : 3;
