// Run under taskset on a single CPU. Both executables use the same released
// caller so that wall times include process startup and parsing every JSON row.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { availableParallelism, cpus } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

const n = 512;
const folder = new URL('../research/solver/', import.meta.url);
const read = (path) => readFileSync(path, 'utf8').trim().split('\n').map((s) => JSON.parse(s));
const panel = read(new URL('small15.ndjson', folder)).filter((x) => x.seed !== null);
assert.equal(panel.length, 36);
const orders = [['v18', 'v19'], ['v19', 'v18']];
const modes = ['plain', 'loaded'];

function game({ board, oop, ip, pot, stack, bets, raises, cap }) {
  return { board, oop, ip, pot, stack, betSizes: [bets, bets], raiseSizes: raises, maxRaises: cap };
}

function profile(solution) {
  const { iterations, policyIteration, ev, floorEV, hands, exploitability } = solution;
  const decisions = [];
  function visit(d, line) {
    if (d.kind !== 'decision') return;
    decisions.push({ line, player: d.player, actions: d.actions, rows: solution.strategy(d) });
    for (const [i, child] of d.children.entries()) visit(child, [...line, d.actions[i]]);
  }
  visit(solution.root, []);
  return { iterations, policyIteration, ev, floorEV, hands, exploitability, decisions };
}

async function measure(release, v18, v19) {
  assert.equal(availableParallelism(), 1, 'Pin the parent process to one CPU with taskset');
  assert.equal(JSON.parse(readFileSync(resolve(release, 'package.json'))).version, '1.8.0');
  const load = (name) => import(pathToFileURL(resolve(release, 'research/solver', name)));
  const { solveFreshRiver, evaluateArena } = await load('index.js');
  const { solveFreshRiverNative } = await load('native.js');
  const binary = { v18, v19 };
  assert.notEqual(resolve(v18), resolve(v19));
  for (const mode of modes) {
    let worker;
    try {
      if (mode === 'loaded') {
        worker = new Worker(
          "require('node:worker_threads').parentPort.postMessage('ready');for(;;){}",
          { eval: true },
        );
        await once(worker, 'message');
      }
      for (const [j, { i, spot, cells, deals }] of panel.entries()) {
        const input = game(spot);
        const samples = [];
        const results = [];
        for (let pass = 0; pass < 3; pass++) {
          for (const arm of orders[(j + pass) % 2]) {
            const t = performance.now();
            const { solution } = solveFreshRiverNative(input, { binary: binary[arm], iterations: n });
            const elapsed = performance.now() - t;
            samples.push({ arm, elapsed });
            results.push(solution);
          }
        }
        const { solution } = solveFreshRiver(input, {
          iterations: n, minIterations: n, timeBudgetMs: 10000,
        });
        assert.equal(solution.iterations, n);
        const oracle = profile(solution);
        for (const result of results) assert.deepEqual(result, oracle);
        const arena = evaluateArena(solution, [{ name: 'reference', strategy: solution.strategy }]);
        assert.equal(arena.deals, deals);
        assert.ok(Math.abs(arena.profiles[0].exploitability - solution.exploitability) < 1e-8);
        const summary = {
          i, mode, n, cells, deals, gap: solution.exploitability, pot: spot.pot,
          policy: solution.policyIteration, decisions: oracle.decisions.length,
          rows: oracle.decisions.reduce((sum, d) => sum + d.rows.length, 0), samples,
        };
        if (!j) Object.assign(summary, { node: process.version, cpu: cpus()[0].model });
        console.log(JSON.stringify(summary));
      }
    } finally {
      await worker?.terminate();
    }
  }
}

// Extra controls use exact combos, uneven live-hand counts, 1–6 actions,
// several checkpoint boundaries, and widths outside the small sweep.
function edges(v18, v19) {
  const board = 'Qs 8s 9h Qh As';
  const deck = [...'23456789TJQKA'].flatMap((r) => [...'shdc'].map((s) => r + s))
    .filter((c) => !board.split(' ').includes(c));
  const pairs = deck.flatMap((a, i) => deck.slice(i + 1).map((b) => a + b));
  const range = (width, start) => Array.from({ length: width }, (_, i) =>
    pairs[(start + i * 37) % pairs.length] + (i % 3 ? '' : ':0.25')).join(',');
  const menus = ['-', '0.25', '0.3,0.5', '0.2,0.6,1', '0.1,0.2,0.4,0.8,1.6'];
  let trials = 0;
  for (const width of [1, 2, 3, 4, 5, 6, 7, 8, 9, 15, 18, 25, 31, 37, 127, 129]) {
    for (const steps of [2, 63, 64, 65, 96, 97, 257, 512, 513]) {
      const args = [
        '--fresh', board, range(width, 0), range(2 + ((width + trials) % 29), 400), '100', '225',
        menus[trials % 5], menus[(trials + 2) % 5], '0.5,1', String(trials % 2), String(steps),
      ];
      const run = (path) => execFileSync(resolve(path), args, { maxBuffer: 16 * 1024 * 1024 });
      assert.ok(run(v18).equals(run(v19)), 'CLI output differs for ' + args.join(' '));
      ++trials;
    }
  }
  console.log(trials, 'byte-identical CLI profiles');
}

function median(values) {
  const xs = [...values].sort((a, b) => a - b);
  return (xs[(xs.length - 1) >> 1] + xs[xs.length >> 1]) / 2;
}

function report(path = new URL('cold19.ndjson', folder)) {
  const recorded = read(path);
  const prior = read(new URL('fresh18.ndjson', folder));
  assert.equal(recorded.length, 2 * panel.length);
  for (const mode of modes) {
    const games = recorded.filter((x) => x.mode === mode);
    assert.equal(games.length, panel.length);
    const wins = { v18: 0, v19: 0 };
    for (const [j, g] of games.entries()) {
      const old = prior.find((r) => r.i === g.i && r.mode === mode);
      assert.equal(g.i, panel[j].i);
      assert.equal(g.deals, panel[j].deals);
      assert.equal(g.n, n);
      for (const key of ['cells', 'gap', 'policy', 'rows', 'pot', 'decisions'])
        assert.equal(g[key], old[key]);
      const sequence = [0, 1, 2].flatMap((pass) => orders[(j + pass) % 2]);
      assert.deepEqual(g.samples.map((s) => s.arm), sequence);
      const perGame = {};
      for (const arm of orders[0]) {
        const times = g.samples.filter((s) => s.arm === arm).map((s) => s.elapsed);
        assert.ok(times.every((t) => Number.isFinite(t) && t > 0));
        perGame[arm] = median(times);
      }
      if (perGame.v19 < perGame.v18) ++wins.v19;
      if (perGame.v18 < perGame.v19) ++wins.v18;
    }
    for (const arm of orders[0]) {
      const times = games.flatMap((g) => g.samples).filter((s) => s.arm === arm)
        .map((s) => s.elapsed).sort((a, b) => a - b);
      console.log({
        mode, arm, gamesFaster: wins[arm], calls: times.length,
        below50ms: times.filter((t) => t < 50).length,
        median: median(times), p95: times[Math.ceil(times.length * 0.95) - 1], max: times.at(-1),
      });
    }
  }
}

const args = process.argv.slice(2);
if (args.length === 3 && args[0] === '--edges') edges(args[1], args[2]);
else if (args.length === 3) await measure(...args);
else if (args.length <= 1) report(...args);
else throw new Error('Supply V18_PACKAGE V18_BINARY V19_BINARY to measure, or [archive] to report');
