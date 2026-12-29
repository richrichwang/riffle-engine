// Numeric fixture from weston/OpenSolver tests/pio_compare/bench_flop.txt at 91580f6b.
// No third-party scripts or solver binaries are executed.
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import { cpus } from 'node:os';
import { prepare, verify } from './external16lines.mjs';
const board = 'Qs 8d 7s',
  pot = 60,
  stack = 940;
const oop = '22+,A2s+,K2s+,Q4s+,J6s+,T6s+,96s+,85s+,75s+,64s+,54s,A2o+,K8o+,Q9o+,J9o+,T9o';
const ip = '22+,A2s+,K5s+,Q8s+,J8s+,T7s+,97s+,86s+,76s,65s,A8o+,KTo+,QTo+,JTo';
const lines = [
  [0, 20, 20, 60, 60, 160],
  [20, 60, 60, 160, 160, 940],
  [0, 40, 40, 120, 120, 940],
  [0, 0, 40, 40, 120],
  [20, 20, 20, 60],
];
prepare(pot, stack, lines);
const wide = new URL('../research/solver/wide.ts', import.meta.url).href;
const adapter = new URL('./external16lines.mjs', import.meta.url).href;
// Keep all modifications local to the harness. Limit this substitution to one import.
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './river.js' && context.parentURL === wide)
      return { url: adapter, shortCircuit: true };
    return next(specifier, context);
  },
});
const { solveWideFlop } = await import(wide);
hook.deregister();
// Menu fields below enable multi-size validation. The exact legal actions come
// only from the independent cumulative-line builder, checked after the solve.
const off = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 };
const g = solveWideFlop({
  board,
  pot,
  stack,
  oop,
  ip,
  betSizes: [[1 / 3], [1 / 3, 2 / 3]],
  raiseSizes: [0.4],
  maxRaises: 1,
  turn: off,
  river: off,
  backend: 'wasm',
  averaging: process.argv[2] ?? 'compact',
  iterations: 60,
});
const tree = verify();
const {
  hands,
  ev,
  floorEV,
  exploitability,
  averaging,
  trainingBytes,
  policyBytes,
  representatives,
  runoutsTrained,
  runoutsEvaluated,
  timingMs,
  iterations,
} = g;
const probe = (line, actions) => assert.deepEqual(g.inspect(line).actions, actions);
probe([], ['check', 'bet 20']);
probe(['check'], ['check', 'bet 20', 'bet 40']);
probe(['bet 20'], ['fold', 'call', 'raise to 60']);
probe(['check', 'bet 20'], ['fold', 'call']);
probe(['check', 'bet 20', 'call', '3h'], ['check', 'bet 40']);
probe(['bet 20', 'call', '3h'], ['check']);
probe(['bet 20', 'call', '3h', 'check'], ['check', 'bet 40']);
probe(['bet 20', 'raise to 60', 'call', '3h', 'bet 100', 'call', '4d'], ['check', 'bet 780']);
probe(['check', 'bet 40', 'call', '3h', 'bet 80', 'call', '4d'], ['check', 'bet 820']);
probe(['check', 'check', '3h', 'bet 40', 'call', '4d'], ['check', 'bet 80']);
assert.equal(runoutsTrained, 2352);
assert.deepEqual(hands, [498, 322]);
assert.equal(runoutsEvaluated, 2352);
const replay = g.replay();
assert.ok(Math.abs(replay.exploitability - exploitability) < 1e-5);
console.log(
  JSON.stringify({
    board,
    pot,
    stack,
    oop,
    ip,
    lines,
    tree,
    cpu: cpus()[0].model,
    node: process.version,
    hands,
    ev,
    floorEV,
    exploitability,
    averaging,
    trainingBytes,
    policyBytes,
    representatives,
    runoutsTrained,
    runoutsEvaluated,
    timingMs,
    iterations,
    replay,
    maxRSS: process.resourceUsage().maxRSS,
  }),
);
