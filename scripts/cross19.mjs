// One new Node caller per observation. The native executable is a separate process.
// Neither timer includes snapshot formatting, policy export or independent replay.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { defineSpot, createRun } from 'poker-flopsolve';
import { cardName } from '../shared/analyzer.ts';
import { solveWideNative } from '../research/solver/native.ts';
import { solveWideFlop, solveWideTurn } from '../research/solver/wide.ts';
import { audit } from './flop12audit.mjs';

const [street, mode, binary] = process.argv.slice(2);
assert.ok(['fixed', 'timed'].includes(mode) && ['turn', 'flop'].includes(street) && binary);
const menu = (a, b, raises = []) => ({
  betSizes: [a, b], raiseSizes: raises, maxRaises: raises.length ? 1 : 0,
});
const config = street === 'flop' ? {
  board: 'Kh 8c 4h', pot: 128, stack: 128,
  oop: 'QQ,AKs:0.5,Ah5h,7s6s', ip: '99,KQs,AhJh:0.5,7d6d',
  ...menu([1], [1]), turn: menu([1], [1]), river: menu([0.5], [0.5]),
} : {
  board: 'Jd 6s 3c 9s', pot: 128, stack: 384,
  oop: 'QQ+,AJs+,KQs:0.5,T8s,76s', ip: '99-JJ,AQs,KJs,QTs:0.5,87s,65s',
  ...menu([0.25, 0.75], [0.5, 1], [0.5]), river: menu([0.5, 1], [0.5], [0.5]),
};
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve')))).version;
assert.equal(version, '0.5.0');
const budgetMs = mode === 'timed' ? 500 : 0;
const iterations = budgetMs ? 1000000 : 32;
const { board, pot, stack, oop, ip } = config;
const menus = config.turn ? [config, config.turn, config.river] : [config, config.river];
const params = {
  board, pot, stack, oop, ip,
  betSizes: { oop: menus.map(m => m.betSizes[0]), ip: menus.map(m => m.betSizes[1]) },
  raiseSizes: menus.map(m => m.raiseSizes), maxRaises: menus.map(m => m.maxRaises + 1),
  chipScale: 1, allowAllIn: false, isomorphism: true, maxBytes: 2 ** 31 - 1,
};
const measureNative = () => {
  const { policies, ...stats } = solveWideNative({ ...config, iterations, budgetMs }, { binary });
  return stats;
};
const nativeFirst = (street === 'turn') === (mode === 'timed');
let native;
if (nativeFirst) native = measureNative();
const start = performance.now();
const run = createRun(defineSpot(params), { workers: 1, precision: 'f32', algorithm: 'dcfr', iterations });
const setup = performance.now() - start;
let clock;
do {
  run.step(1);
  clock = performance.now() - start;
} while (run.completed < iterations && (!budgetMs || clock < budgetMs));
assert.equal(run.workers, 1);
assert.equal(run.engine, 'wasm');
const snapshot = run.snapshot();
const peer = {
  iterations: run.completed, setup, clock,
  ev: [0, 1].map(p => pot / 2 + snapshot.evChips(p)),
  exploitability: snapshot.exploitability(), elapsed: performance.now() - start,
};
if (!nativeFirst) native = measureNative();
for (const arm of [native, peer]) {
  if (budgetMs) assert.ok(arm.clock >= budgetMs);
  else assert.equal(arm.iterations, iterations);
}
const game = (config.turn ? solveWideFlop : solveWideTurn)({
  ...config, iterations: 1, backend: 'typescript', suitIsomorphism: false,
});
const key = s => s.board.join('.') + '/' + s.line.join('/');
function path(s) {
  let k = board.split(' ').length;
  const history = [];
  for (const action of s.line) {
    history.push(action);
    if (action === 'call' || (action === 'check' && history.at(-2) === 'check'))
      history.push(cardName(s.board[k++]));
  }
  assert.equal(k, s.board.length);
  return history;
}
const records = new Map();
const inspect = [];
// Existing audit verifies all terminal amounts, action labels, weights, board
// permutations and peer private-card remaps against the expanded physical tree.
const checked = audit(config, snapshot, {
  ...game,
  versus: read => game.versus(s => {
    const mix = read(s);
    const id = key(s);
    assert.ok(!records.has(id));
    records.set(id, { peer: mix, idx: inspect.length });
    inspect.push(path(s));
    return mix;
  }),
}, false, true);
run.close();
assert.equal(inspect.length, checked.policies);
assert.ok(inspect.length <= 10000);
// Repeat the completed iteration count outside the speed measurement. This
// avoids charging the native solver for parsing thousands of export queries.
const out = solveWideNative({ ...config, iterations: native.iterations, inspect }, { binary });
for (const field of ['ev', 'floorEV', 'exploitability', 'iterations']) assert.deepEqual(out[field], native[field]);
assert.equal(out.policies.length, inspect.length);
const seen = new Set();
function profile(s, arm) {
  const id = key(s);
  const rec = records.get(id);
  assert.ok(rec);
  if (arm === 'peer') return rec.peer;
  if (!rec.native) {
    const node = out.policies[rec.idx];
    assert.equal(node.player, s.player);
    assert.deepEqual(node.actions, s.actions);
    const rows = new Map(node.rows.map(([combo, ...mix]) => [combo, mix]));
    assert.equal(rows.size, s.hands.length);
    assert.equal(rows.size, node.rows.length);
    rec.native = s.hands.flatMap(hand => {
      const mix = rows.get(hand.map(cardName).join(''));
      assert.equal(mix?.length, s.actions.length);
      return mix;
    });
    seen.add(id);
  }
  return rec.native;
}
const replay = {};
const close = (x, y) => assert.ok(Math.abs(x - y) < 0.001, x + ' vs ' + y);
for (const [arm, own] of Object.entries({ native, peer })) {
  const score = game.replay(s => profile(s, arm));
  for (const p of [0, 1]) {
    close(score.ev[p], own.ev[p]);
    if (arm === 'native') close(score.floorEV[p], own.floorEV[p]);
  }
  close(score.exploitability, own.exploitability);
  replay[arm] = score;
}
assert.equal(seen.size, inspect.length);
const versus = [0, 1].map(p => game.replay(s => profile(s, s.player === p ? 'native' : 'peer')).ev[p]);
for (const p of [0, 1]) {
  assert.ok(versus[p] >= replay.native.floorEV[p] - 1e-6);
  assert.ok(versus[p] <= pot - replay.peer.floorEV[1 - p] + 1e-6);
}
const edge = (versus[0] + versus[1] - pot) / 2;
const { deals, decisions, raises, policies, rows, probabilities } = checked;
console.log(JSON.stringify({
  street, mode, config, version, budgetMs, nativeFirst, cpu: cpus()[0].model, node: process.version,
  native, peer, deals, decisions, raises, policies, rows, probabilities, replay, versus, edge,
}));
