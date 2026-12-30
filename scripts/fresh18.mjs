// One new process per request. Run under taskset -c <one logical CPU> on Linux.
// The native clock includes exec, raw range parsing, tree construction,
// training, best responses, all policy rows, process exit and JSON decoding.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { execFileSync } from 'node:child_process';
import { cpus } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const [kind, mode, previous, current, binary, child] = process.argv.slice(2);
const n = 512;
const rows = readFileSync(new URL('../research/solver/small15.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s))
  .filter((x) => x.seed !== null);
assert.equal(rows.length, 36);
const load = (dir) => import(pathToFileURL(resolve(dir, 'research/solver/index.js')));
function config({ board, oop, ip, pot, stack, bets, raises, cap }) {
  return { board, oop, ip, pot, stack, betSizes: [bets, bets], raiseSizes: raises, maxRaises: cap };
}
const options = { iterations: n, minIterations: n, timeBudgetMs: 10000 };
const round = (ms) => +ms.toFixed(4);
function pack(solution) {
  const { iterations, policyIteration, ev, floorEV, hands, exploitability } = solution;
  const decisions = [];
  function visit(d, line) {
    if (d.kind !== 'decision') return;
    decisions.push({ line, player: d.player, actions: d.actions, rows: solution.strategy(d) });
    for (let i = 0; i < d.children.length; ++i) visit(d.children[i], [...line, d.actions[i]]);
  }
  visit(solution.root, []);
  return { iterations, policyIteration, ev, floorEV, hands, exploitability, decisions };
}
let native;
if (kind === 'native')
  native = await import(pathToFileURL(resolve(current, 'research/solver/native.js')));
function run(binary, spot) {
  const t = performance.now();
  const { solution: data } = native.solveFreshRiverNative(config(spot), { binary });
  return { elapsed: round(performance.now() - t), data };
}
async function withLoad(fn) {
  let contender;
  if (mode === 'loaded') {
    contender = new Worker(
      "require('node:worker_threads').parentPort.postMessage('ready');for(;;){}",
      { eval: true },
    );
    await once(contender, 'message');
  }
  try {
    await fn();
  } finally {
    await contender?.terminate();
  }
}

assert.ok(['plain', 'loaded'].includes(mode));
assert.ok(['native', 'wasm'].includes(kind));
if (child !== undefined) {
  const start = performance.now();
  const { solveFreshRiver } = await load(previous);
  const init = round(performance.now() - start);
  const game = config(rows[Number(child)].spot);
  await withLoad(() => {
    const t = performance.now();
    const { solution } = solveFreshRiver(game, options);
    const elapsed = round(performance.now() - t);
    const { training, setup, longestUpdate } = solution.timingMs;
    console.log(JSON.stringify({
      init, elapsed, training: round(training), setup: round(setup),
      longestUpdate: round(longestUpdate), data: pack(solution),
    }));
  });
} else {
  const { solveFreshRiver, evaluateArena } = await load(previous);
  assert.equal(JSON.parse(readFileSync(resolve(previous, 'package.json'))).version, '1.7.0');
  async function bench() {
    for (const [j, { i, spot, cells, deals }] of rows.entries()) {
      const samples = [];
      if (kind === 'native') {
        // One observation per board per pass, independent of any JS warm-up.
        for (let k = 0; k < 3; ++k) samples.push(run(binary, spot));
      } else {
        // One whole new Node process per arm. Alternate first position.
        for (const arm of j % 2 ? ['v18', 'v17'] : ['v17', 'v18']) {
          const folder = arm === 'v17' ? previous : current;
          const cmd = [fileURLToPath(import.meta.url), kind, mode, folder, '-', '-', String(j)];
          const result = JSON.parse(execFileSync(process.execPath, cmd, { encoding: 'utf8' }));
          samples.push({ arm, ...result });
        }
      }
      // Replay a v1.7 reference outside the clocks and require exact equality
      // of every actual profile with that independently checked profile.
      const { solution } = solveFreshRiver(config(spot), options);
      const oracle = pack(solution);
      const arena = evaluateArena(solution, [{ name: 'reference', strategy: solution.strategy }]);
      assert.equal(arena.deals, deals);
      assert.ok(Math.abs(arena.profiles[0].exploitability - solution.exploitability) < 1e-8);
      for (const { data } of samples) assert.deepEqual(data, oracle);
      const summary = {
        i, mode, n, cells, gap: solution.exploitability, pot: spot.pot,
        policy: solution.policyIteration, decisions: oracle.decisions.length,
        rows: oracle.decisions.reduce((s, d) => s + d.rows.length, 0),
        samples: samples.map(({ data, ...timing }) => timing),
      };
      if (!j) Object.assign(summary, { node: process.version, cpu: cpus()[0].model });
      console.log(JSON.stringify(summary));
    }
  }
  if (kind === 'native') await withLoad(bench);
  else await bench();
}
