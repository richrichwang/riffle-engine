// One process per board and mode. Keep frozen policies for both-seat evaluation.
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import assert from 'node:assert/strict';
import { defineSpot, createRun } from 'poker-flopsolve';
import { solveWideTurn, solveWideFlop } from '../research/solver/wide.ts';
import { audit } from './flop12audit.mjs';
import { cases, budget as settings } from './wide15lab-fixtures.mjs';
import { auditRust } from './wide15lab-audit.mjs';

const [name, mode, ordered = 'peer,predictive,refined'] = process.argv.slice(2);
assert.ok(['fixed', 'timed', 'prefix', 'smoke'].includes(mode));
assert.ok(/^[a-z0-9-]+$/.test(name));
const compact = ordered.split(',').includes('compact');
const stable = ordered.split(',').includes('stable');
const extra = !stable && !compact && /^rust-[ab]-/.test(name);
const c =
  cases[name] ?? JSON.parse(readFileSync(new URL('./wide15/' + name + '.json', import.meta.url)));
const flop = !!c.turn,
  menus = flop ? [c, c.turn, c.river] : [c, c.river];
const n = mode === 'smoke' ? 1 : mode === 'fixed' ? (flop ? 32 : 56) : 10000;
const budget = mode === 'timed' ? settings(name).budgetMs : undefined;
const version = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve'))),
).version;
assert.equal(version, '0.5.0');
const { board, pot, stack, oop, ip } = c;
const bets = (p) => menus.map((m) => m.betSizes[p]);
const params = {
  board,
  pot,
  stack,
  oop,
  ip,
  betSizes: { oop: bets(0), ip: bets(1) },
  raiseSizes: menus.map((m) => m.raiseSizes),
  maxRaises: menus.map((m) => m.maxRaises + 1),
  maxBytes: 2 ** 31 - 1,
  allowAllIn: false,
  chipScale: 1,
  isomorphism: true,
};
// The first completed step crossing a soft deadline may benefit either
// player. Reconstruct both strategies at the last pre-deadline step.
const prefix =
  mode === 'prefix'
    ? readFileSync(new URL('../research/solver/stable16.ndjson', import.meta.url), 'utf8')
        .trim()
        .split('\n')
        .map((x) => JSON.parse(x))
        .find((x) => x.mode === 'timed' && x.name === name)
    : null;
if (mode === 'prefix') {
  assert.ok(prefix && stable && !compact);
  assert.deepEqual(c, prefix.config);
}
const order = ordered.split(',');
const result = {
  name,
  mode,
  config: c,
  budget,
  order,
  precision: 'f32',
  peerVersion: version,
  cpu: cpus()[0].model,
  node: process.version,
};
let peer, game;
for (const key of order) {
  global.gc?.();
  const target = prefix ? prefix[key].iterations - 1 : n;
  assert.ok(target > 0);
  const usage = process.cpuUsage();
  const start = performance.now();
  if (key === 'peer') {
    const run = createRun(defineSpot(params), {
      workers: 1,
      precision: 'f32',
      algorithm: 'dcfr',
      iterations: target,
    });
    const setup = performance.now() - start;
    let clock;
    do {
      run.step(1);
      clock = performance.now() - start;
    } while (run.completed < target && (!budget || clock < budget));
    peer = run.snapshot();
    assert.equal(peer.iterations, run.completed);
    assert.equal(run.workers, 1);
    assert.equal(run.engine, 'wasm');
    const ev = pot / 2 + peer.evChips(0);
    const gap = peer.exploitability();
    result.peer = {
      iterations: run.completed,
      ev: [ev, pot - ev],
      exploitability: gap,
      setup,
      clock,
      elapsed: performance.now() - start,
      representatives: peer.spot.runouts.counts.at(-1),
    };
    run.close();
  } else {
    assert.ok(['refined', 'predictive', 'compact', 'stable'].includes(key));
    const g = (flop ? solveWideFlop : solveWideTurn)({
      ...c,
      backend: 'wasm',
      averaging: key === 'stable' ? undefined : key,
      iterations: target,
      trainingBudgetMs: budget,
    });
    if (key === 'stable')
      assert.equal(g.averaging, flop || c.raiseSizes.length >= 5 ? 'packedPredictive' : 'compact');
    if (key === (stable ? 'stable' : compact ? 'compact' : 'predictive')) game = g;
    const {
      iterations,
      averaging,
      smallSums,
      prediction,
      positivePower,
      averagePower,
      negativeRetention,
      retentionRamp,
      openingPrior,
      hands,
      ev,
      floorEV,
      exploitability,
      policyBytes,
      trainingBytes,
      timingMs,
      representatives,
      runoutsEvaluated,
    } = g;
    assert.equal(runoutsEvaluated, flop ? 2352 : 48);
    assert.equal(g.runoutsTrained, runoutsEvaluated);
    result[key] = {
      iterations,
      averaging,
      smallSums,
      prediction,
      positivePower,
      averagePower,
      negativeRetention,
      retentionRamp,
      openingPrior,
      hands,
      ev,
      floorEV,
      exploitability,
      policyBytes,
      trainingBytes,
      setup: timingMs.setup,
      clock: timingMs.setup + timingMs.training,
      elapsed: performance.now() - start,
      representatives,
      runoutsEvaluated,
    };
  }
  const u = process.cpuUsage(usage);
  const s = result[key];
  s.cpuMs = (u.user + u.system) / 1000;
  if (budget) assert.ok(s.clock >= budget);
  else assert.equal(s.iterations, target);
  console.error(
    name,
    mode,
    key,
    s.iterations,
    'clock',
    Math.round(s.clock),
    'gap',
    s.exploitability,
    'peak KiB',
    process.resourceUsage().maxRSS,
  );
}
global.gc?.();
if (extra) {
  const lab = JSON.parse(readFileSync(process.argv[5], 'utf8'));
  assert.equal(lab.mode, mode);
  assert.equal(lab.stats.budgetMs, budget ?? null);
  if (budget) assert.ok(lab.stats.clockMs >= budget);
  else assert.equal(lab.stats.iterations, n);
  result.labValidation = auditRust(c, lab, game);
  result.lab = lab.stats;
  result.upstream = lab.upstream;
}
const replay = audit(c, peer, game, mode !== 'timed', true);
result.replay = replay;
result.maxRSS = process.resourceUsage().maxRSS;
console.log(JSON.stringify(result));
