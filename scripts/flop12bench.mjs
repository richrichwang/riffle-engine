// node --expose-gc --import tsx scripts/flop12bench.mjs [name] [fixed|timed|replay|baseline] [limit] [current|peer]
// One new process per pairing, including each repetition. Results go to stdout.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { cpus, tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defineSpot, createRun } from 'poker-flopsolve';
import { solveWideFlop } from '../research/solver/wide.ts';

import { templates } from './panel.mjs';
import { audit } from './flop12audit.mjs';

// Reproduce the original v1.1 run without importing newer engine modules.
async function solveV11() {
  const archive = readFileSync(new URL('../downloads/riffle-engine-1.1.0.tgz', import.meta.url));
  assert.equal(
    createHash('sha256').update(archive).digest('hex'),
    '32e4d08753ed1c832044f47b45f30986d70e89791f223d2354f5065a1b8f3729',
  );
  const dir = mkdtempSync(join(tmpdir(), 'riffle-flop12-'));
  try {
    execFileSync('tar', ['-xzf', '-', '-C', dir], { input: archive });
    const path = join(dir, 'package', 'research', 'solver', 'wide.js');
    return (await import(pathToFileURL(path).href)).solveWideFlop;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const fixtures = { twoTone: 'Jh 8h 5s', monotone: 'Tc 5c 3c', paired: 'Ah 9c 9d' };
const [name, mode = 'fixed', limit, preferred] = process.argv.slice(2);
const trials = [
  ['fixed', 40],
  ['timed', 60000],
  ['timed', 60000],
];
const leads = (board, trial) =>
  (Object.keys(fixtures).indexOf(board) + trial) % 2 ? 'current' : 'peer';
if (!name) {
  for (const [i, trial] of trials.entries())
    for (const key of Object.keys(fixtures)) {
      const result = spawnSync(
        process.execPath,
        [
          '--expose-gc',
          '--import',
          'tsx',
          fileURLToPath(import.meta.url),
          key,
          ...trial,
          leads(key, i),
        ],
        { stdio: 'inherit' },
      );
      assert.equal(result.status, 0, 'Failed ' + key + ' ' + trial);
    }
  process.exit(0);
}
assert.ok(Object.hasOwn(fixtures, name), 'Unknown fixture');
const board = fixtures[name];
assert.ok(['fixed', 'timed', 'replay', 'baseline'].includes(mode));
const replayFile =
  mode === 'baseline' ? 'flop12-v11.ndjson' : mode === 'replay' ? 'flop12.ndjson' : null;
const frozen = replayFile
  ? readFileSync(new URL('../research/solver/' + replayFile, import.meta.url), 'utf8')
      .trim()
      .split('\n')
      .map(JSON.parse)
      .filter((r) => r.name === name)[Number(limit ?? 0)]
  : undefined;
if (replayFile) assert.equal(frozen?.board, board);
const solve = mode === 'baseline' ? await solveV11() : solveWideFlop;
const budgetMs = mode === 'timed' ? Number(limit ?? trials[1][1]) : undefined;
const iterations = mode === 'fixed' ? Number(limit ?? trials[0][1]) : 10000;
assert.ok(Number.isSafeInteger(budgetMs ?? iterations) && (budgetMs ?? iterations) > 0);
const first = frozen?.order[0] ?? preferred ?? leads(name, mode === 'fixed' ? 0 : 1);
const street = (a, b) => ({
  betSizes: [
    [a, b],
    [a, b],
  ],
  raiseSizes: [0.75],
  maxRaises: 1,
});
const c = {
  board,
  pot: 100,
  stack: 275,
  oop: templates[1].oop,
  ip: templates[1].ip,
  ...street(0.33, 1),
  turn: street(0.5, 1),
  river: street(0.5, 1.5),
  samples: 48,
};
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
  chipScale: 1,
  isomorphism: true,
};
const peerPackage = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve')), 'utf8'),
);
assert.equal(peerPackage.version, '0.5.0');
const metrics = (s, elapsedMs) => ({
  backend: s.backend,
  iterations: s.iterations,
  elapsedMs,
  ev: s.ev,
  floorEV: s.floorEV,
  exploitability: s.exploitability,
  strategyBytes: s.strategyBytes,
  timingMs: s.timingMs,
  averaging: s.averaging,
  negativeRetention: s.negativeRetention,
  representatives: s.representatives,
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

function timeCurrent() {
  const r = timeGame(() =>
    solve({
      ...c,
      backend: 'wasm',
      openingPrior: 'uniform',
      ...(mode === 'baseline' ? {} : { averaging: 'refined' }),
      iterations: frozen?.current.iterations ?? iterations,
      timeBudgetMs: budgetMs,
    }),
  );
  assert.equal(r.solution.backend, 'wasm');
  assert.equal(r.solution.runoutsTrained, 2352);
  assert.equal(r.solution.runoutsEvaluated, 2352);
  r.stats.hands = r.solution.hands;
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
  } while (
    !budgetMs
      ? run.completed < (frozen?.peer.iterations ?? iterations)
      : now - start + 2.5 * pass < budgetMs
  );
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

  return { solution, stats };
}

assert.ok(first === 'current' || first === 'peer');
const order = first === 'current' ? ['current', 'peer'] : ['peer', 'current'];
const { current, peer } = Object.fromEntries(
  order.map((k) => {
    global.gc?.();
    const game = k === 'current' ? timeCurrent() : timePeer();
    console.error(
      name,
      mode,
      k,
      game.stats.iterations,
      'passes in',
      Math.round(game.stats.elapsedMs),
      'ms',
    );
    return [k, game];
  }),
);
const measured = [current.stats.elapsedMs, peer.stats.elapsedMs];
const mismatchPct = 100 * (Math.max(...measured) / Math.min(...measured) - 1);

assert.ok(Math.abs(peer.stats.ev[0] + peer.stats.ev[1] - pot) < 1e-4);
const replay = audit(c, peer.solution, current.solution, (frozen?.mode ?? mode) === 'fixed');
if (frozen) {
  for (const key of ['current', 'peer']) {
    const stats = key === 'current' ? current.stats : peer.stats;
    assert.equal(stats.iterations, frozen[key].iterations);
    assert.ok(Math.abs(stats.exploitability - frozen[key].exploitability) < 1e-4);
    for (const p of [0, 1]) assert.ok(Math.abs(stats.ev[p] - frozen[key].ev[p]) < 1e-4);
  }
  for (const p of [0, 1]) assert.ok(Math.abs(replay.versus[p] - frozen.replay.versus[p]) < 1e-4);
  console.log(JSON.stringify({ name, verified: replayFile, trial: Number(limit ?? 0) }));
} else {
  const maxRSS = process.resourceUsage().maxRSS;
  console.log(
    JSON.stringify({
      name,
      board,
      pot,
      stack,
      runouts: 2352,
      order,
      mode,
      budgetMs,
      current: current.stats,
      peer: peer.stats,
      mismatchPct,
      replay,
      maxRSS,
      cpu: cpus()[0].model,
      node: process.version,
    }),
  );
}
