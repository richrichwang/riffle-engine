// Separate private-deal and board replays. No card or action sampling.
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import assert from 'node:assert/strict';
import { defineSpot, createRun } from 'poker-flopsolve';
import { solveWideTurn, solveWideFlop } from '../research/solver/wide.ts';
import { audit } from './flop12audit.mjs';
import { panel } from './panel.mjs';

const [index, trial] = process.argv.slice(2);
const seed =
  trial === 'pilot'
    ? 16202501
    : process.env.RIFFLE_PANEL === '18'
      ? 18180231
      : process.env.RIFFLE_PANEL === '17'
        ? 17170231
        : 16160231;
const menu = (oop, ip, raises = [0.5], maxRaises = 1) => ({
  betSizes: [oop, ip],
  raiseSizes: raises,
  maxRaises,
});
const ranges = [
  {
    name: 'tight',
    oop: 'TT+,AJs+,A5s:0.5,KQs,AKo,AQo:0.5',
    ip: '99+,AJs+,KQs:0.5,AKo:0.5,AQo:0.25,AA:0.5',
  },
  {
    name: 'medium',
    oop: '88+,A9s+,A5s:0.5,A4s:0.5,KTs+,QTs+,JTs,T9s:0.5,AQo+,AJo:0.5,KQo:0.5',
    ip: '77+,ATs+,A5s:0.5,A4s:0.5,KTs+,QTs+,JTs,T9s,98s:0.5,87s:0.5,AQo+,KQo:0.5,KK+:0.25',
  },
];
const games = panel(seed, 2).map((g, i) => {
  const flop = i < 3;
  const { name, oop, ip } = flop ? ranges[i % 2] : g;
  const board = g.board
    .split(' ')
    .slice(0, flop ? 3 : 4)
    .join(' ');
  const common = { board, oop, ip, pot: 256 };
  const config = flop
    ? {
        ...common,
        stack: 320,
        ...menu([0.5], [0.25, 0.75]),
        turn: menu([0.5], [0.5], [0.25]),
        river: menu([0.5], [0.5, 1], [0.25]),
      }
    : {
        ...common,
        stack: i === 5 ? 1024 : 768,
        ...menu([0.25, 0.5, 1], [0.25, 0.75, 1.25], [0.5, 1], 2),
        river: menu([0.5, 1, 1.5], [0.5, 0.75, 1.5], [0.5, 1], 1),
      };
  return { i, name, config };
});

if (index === undefined) {
  for (const mode of ['fixed', 'timed']) {
    for (const { i } of games) {
      const run = spawnSync(
        process.execPath,
        ['--expose-gc', '--import', 'tsx', fileURLToPath(import.meta.url), String(i), mode],
        { stdio: 'inherit' },
      );
      assert.equal(run.status, 0, i + ' ' + mode);
    }
  }
  process.exit(0);
}
assert.ok(['fixed', 'timed', 'pilot'].includes(trial));
const { i, name, config: c } = games[Number(index)];
const flop = !!c.turn;
const menus = flop ? [c, c.turn, c.river] : [c, c.river];
const { board, oop, ip, pot, stack } = c;
const params = {
  board,
  oop,
  ip,
  pot,
  stack,
  betSizes: { oop: menus.map((m) => m.betSizes[0]), ip: menus.map((m) => m.betSizes[1]) },
  raiseSizes: menus.map((m) => m.raiseSizes),
  maxRaises: menus.map((m) => m.maxRaises + 1),
  chipScale: 1,
  allowAllIn: false,
  isomorphism: true,
  maxBytes: 2 ** 31 - 1,
};
const peerVersion = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve'))),
).version;
assert.equal(peerVersion, '0.5.0');
const budgetMs = trial === 'timed' ? 4000 : undefined;
const iterations = budgetMs ? 100000 : trial === 'pilot' ? 3 : flop ? 20 : 56;
const order = (i + (trial === 'timed' ? 1 : 0)) % 2 ? ['riffle', 'peer'] : ['peer', 'riffle'];
const out = {
  seed,
  i,
  trial,
  name,
  config: c,
  budgetMs,
  order,
  cpu: cpus()[0].model,
  node: process.version,
  peerVersion,
};
let opponent, game;
for (const key of order) {
  global.gc?.();
  const start = performance.now();
  if (key === 'peer') {
    const run = createRun(defineSpot(params), {
      workers: 1,
      precision: 'f32',
      algorithm: 'dcfr',
      iterations,
    });
    const setup = performance.now() - start;
    let clock;
    do {
      run.step(1);
      clock = performance.now() - start;
    } while (run.completed < iterations && (!budgetMs || clock < budgetMs));
    opponent = run.snapshot();
    assert.equal(opponent.iterations, run.completed);
    assert.equal(run.workers, 1);
    assert.equal(run.engine, 'wasm');
    const ev = [0, 1].map((seat) => pot / 2 + opponent.evChips(seat));
    const exploitability = opponent.exploitability();
    assert.ok(Math.abs(ev[0] + ev[1] - pot) < 1e-4);
    out.peer = {
      iterations: run.completed,
      setup,
      clock,
      ev,
      exploitability,
      elapsed: performance.now() - start,
    };
    run.close();
  } else {
    game = (flop ? solveWideFlop : solveWideTurn)({
      ...c,
      backend: 'wasm',
      iterations,
      trainingBudgetMs: budgetMs,
    });
    const {
      averaging,
      smallSums,
      ev,
      exploitability,
      hands,
      floorEV,
      trainingBytes,
      policyBytes,
      timingMs,
      runoutsTrained,
    } = game;
    assert.equal(runoutsTrained, flop ? 2352 : 48);
    assert.equal(game.runoutsEvaluated, runoutsTrained);
    out.riffle = {
      averaging,
      smallSums,
      iterations: game.iterations,
      hands,
      ev,
      exploitability,
      floorEV,
      trainingBytes,
      policyBytes,
      runoutsTrained,
      setup: timingMs.setup,
      clock: timingMs.setup + timingMs.training,
      elapsed: performance.now() - start,
    };
  }
  if (budgetMs) assert.ok(out[key].clock >= budgetMs);
  else assert.equal(out[key].iterations, iterations);
  console.error(i, trial, key, out[key].iterations, Math.round(out[key].clock));
}
global.gc?.();
out.replay = audit(c, opponent, game, true);
console.log(JSON.stringify(out));
