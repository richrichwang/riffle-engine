// node --expose-gc --import tsx scripts/wide13bench.mjs [name] [fixed|timed|repeat|replay-fixed|replay-timed|replay-repeat]
// Fresh process for each board/budget. Both Riffle engines face one immutable peer.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { cpus, tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defineSpot, createRun } from 'poker-flopsolve';
import { solveWideFlop, solveWideTurn } from '../research/solver/wide.ts';

import { templates } from './panel.mjs';
import { audit } from './flop12audit.mjs';

import { auditTurn } from './turn12audit.mjs';
// Reproduce the original v1.2 run without importing newer engine modules.
async function solveV12() {
  const archive = readFileSync(new URL('../downloads/riffle-engine-1.2.0.tgz', import.meta.url));
  assert.equal(
    createHash('sha256').update(archive).digest('hex'),
    'a281c5f768e24503bd8d5e1ae63c721a3e208eca63b2fe9f22928876dddec0ea',
  );
  const dir = mkdtempSync(join(tmpdir(), 'riffle-wide13-'));
  try {
    execFileSync('tar', ['-xzf', '-', '-C', dir], { input: archive });
    const path = join(dir, 'package', 'research', 'solver', 'wide.js');
    const old = await import(pathToFileURL(path).href);
    return flop ? old.solveWideFlop : old.solveWideTurn;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const fixtures = {
  connected: 'Jh 8h 5s 7s',
  draw: 'Ad Td 6s 9s',
  high: 'Qd 6c 5h Td',
  twoTone: 'Jh 8h 5s',
  low: 'Th 7h 2d',
  dry: 'Ks 9d 3c 2h',
};
const [name, kind = 'fixed'] = process.argv.slice(2);
if (!name) {
  for (const mode of ['fixed', 'timed', 'repeat'])
    for (const key of Object.keys(fixtures)) {
      if (mode === 'repeat' && fixtures[key].split(' ').length === 3) continue;
      const child = spawnSync(
        process.execPath,
        ['--expose-gc', '--import', 'tsx', fileURLToPath(import.meta.url), key, mode],
        { stdio: 'inherit' },
      );
      assert.equal(child.status, 0, 'Benchmark failed on ' + key);
    }
  process.exit(0);
}
assert.ok(Object.hasOwn(fixtures, name));
const board = fixtures[name];
const flop = board.split(' ').length === 3;
const mode = kind.replace(/^replay-/, '');
assert.ok(['fixed', 'timed', 'repeat'].includes(mode));
assert.ok(!flop || mode !== 'repeat');
const frozen =
  kind !== mode
    ? readFileSync(new URL('../research/solver/wide13.ndjson', import.meta.url), 'utf8')
        .trim()
        .split('\n')
        .map(JSON.parse)
        .find((x) => x.name === name && x.mode === mode)
    : undefined;
if (kind !== mode) assert.equal(frozen?.board, board);
const budgetMs = mode !== 'fixed' && !frozen ? (flop ? 35000 : 12000) : undefined;
const iterations = mode === 'fixed' ? (flop ? 40 : 136) : 10000;
const archived = await solveV12();
const current = flop ? solveWideFlop : solveWideTurn;
const street = (a, b) => ({
  betSizes: [
    [a, b],
    [a, b],
  ],
  raiseSizes: [0.75],
  maxRaises: 1,
});
const flopInputs = {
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

const menu = {
  betSizes: [
    [0.25, 0.5, 1],
    [0.25, 0.5, 1],
  ],
  raiseSizes: [0.5, 1],
  maxRaises: 2,
};
const turnInputs = {
  board,
  pot: 200,
  stack: 1000,
  oop: '22-TT,JJ:25%,A2s-AJs,AQs:50%,K5s-KQs,Q7s-QJs,J7s-JTs,T7s-T9s,97s,98s,86s,87s,75s,76s,65s,54s,ATo-AQo,KTo-KQo,QTo-QJo,JTo',
  ip: '55+,A2s+,K8s+,Q9s+,J9s+,T9s,98s,87s,76s:75%,65s:50%,ATo+,KTo+,QTo+,JTo:50%',
  ...menu,
  river: menu,
};

const c = flop ? flopInputs : turnInputs;
const { oop, ip, pot, stack } = c;
const menus = flop ? [c, c.turn, c.river] : [c, c.river];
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
  chipScale: flop ? 1 : undefined,
  isomorphism: true,
};
const peerPackage = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve')), 'utf8'),
);
assert.equal(peerPackage.version, '0.5.0');
const metrics = (s, elapsedMs) => ({
  backend: s.backend,
  openingPrior: s.openingPrior ?? 'uniform',
  policyBytes: s.policyBytes ?? s.strategyBytes / 2,
  hands: s.hands,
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
    representatives: solution.spot.runouts.counts.at(-1),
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

const order = ['v12', 'v13'];
if ((Object.keys(fixtures).indexOf(name) + Number(mode === 'timed')) % 2) order.reverse();
function log(key, stats) {
  console.error(name, mode, key, stats.iterations, 'passes in', Math.round(stats.elapsedMs), 'ms');
  if (frozen) {
    assert.equal(stats.iterations, frozen[key].iterations);
    assert.ok(Math.abs(stats.exploitability - frozen[key].exploitability) < 1e-4);
    for (const p of [0, 1]) assert.ok(Math.abs(stats.ev[p] - frozen[key].ev[p]) < 1e-4);
  }
}
global.gc?.();
const peer = timePeer();
log('peer', peer.stats);
function match(key) {
  const solve = key === 'v12' ? archived : current;
  const { stats, solution } = timeGame(() =>
    solve({
      ...c,
      backend: 'wasm',
      // Hold the candidate fixed across boards. This deliberately opts in on flops.
      ...(key === 'v13' ? { openingPrior: 'balanced', averaging: 'refined' } : {}),
      iterations: frozen?.[key].iterations ?? iterations,
      timeBudgetMs: budgetMs,
    }),
  );
  log(key, stats);
  assert.equal(solution.backend, 'wasm');
  assert.equal(solution.runoutsTrained, flop ? 2352 : 48);
  assert.equal(solution.runoutsEvaluated, flop ? 2352 : 48);
  const replay = flop
    ? audit(c, peer.solution, solution, mode === 'fixed')
    : auditTurn(c, peer.solution, solution);
  if (frozen)
    for (const p of [0, 1])
      assert.ok(Math.abs(replay.versus[p] - frozen[key].replay.versus[p]) < 1e-4);
  return { ...stats, replay };
}
const results = {};
for (const key of order) {
  global.gc?.();
  results[key] = match(key);
}
const measured = [peer.stats.elapsedMs, ...order.map((k) => results[k].elapsedMs)];
const mismatchPct = 100 * (Math.max(...measured) / Math.min(...measured) - 1);
console.log(
  JSON.stringify(
    frozen
      ? { name, mode, verified: true }
      : {
          name,
          board,
          pot,
          stack,
          mode,
          budgetMs,
          order: ['peer', ...order],
          peer: peer.stats,
          ...results,
          mismatchPct,
          maxRSS: process.resourceUsage().maxRSS,
          cpu: cpus()[0].model,
          node: process.version,
        },
  ),
);
