// OpenSolver's UPI benchmark on one CPU. Supply an independently built,
// reviewed binary in the OpenSolver root. See external18.md.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { prepare, verify } from './external16lines.mjs';

const [engine, mode, directory] = process.argv.slice(2);
const upstream = '91580f6b6b0b536d4e92b95d886576ac9a35b680';
assert.ok(['Riffle', 'OpenSolver'].includes(engine));
const diagnostic = mode === 'full' || mode === 'standardSums';
assert.ok(['fixed', 'timed'].includes(mode) || (diagnostic && engine === 'Riffle'));
const budgetMs = mode === 'timed' ? 12000 : null;
const reference = JSON.parse(
  readFileSync(new URL('../research/solver/external16-edge-packed.json', import.meta.url)),
);
const { board, pot, stack, lines, oop, ip } = reference;
const headers = { engine, mode, board, pot, stack, budgetMs, upstream, cpu: cpus()[0].model };

async function openSolver() {
  // Cross-check the exact upstream benchmark input, including raise and
  // check sequences. Only the stopping rule changes for the timed run.
  const cwd = resolve(directory);
  const input = readFileSync(resolve(cwd, 'tests/pio_compare/bench_flop.txt'), 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith('#'));
  const build = [
    'set_range OOP ' + oop,
    'set_range IP ' + ip,
    'set_board ' + board.replaceAll(' ', ''),
    'set_pot 0 0 ' + pot,
    'set_eff_stack ' + stack,
    ...lines.map((line) => 'add_line ' + line.join(' ')),
    'set_threads 1',
    'build_tree',
    'node_count',
    'set_info_freq 1000000',
  ];
  assert.deepEqual(input, [
    ...build,
    'go 60 steps',
    'wait_for_solver',
    'solver_time',
    'calc_results',
  ]);
  const child = spawn(resolve(cwd, 'solver'), [], {
    cwd,
    env: { PATH: '/usr/bin:/bin' },
    stdio: ['pipe', 'pipe', 'inherit'],
    timeout: 120000,
  });
  const status = new Promise((ok, fail) => {
    child.on('error', fail);
    child.on('close', (code) => ok(code));
  });
  const output = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const iter = output[Symbol.asyncIterator]();
  async function readUntil(stop) {
    const messages = [];
    for (;;) {
      const line = await iter.next();
      assert.ok(!line.done, JSON.stringify(messages));
      assert.doesNotMatch(line.value, /ERROR|error:|failed/i);
      if (line.value === stop) return messages;
      messages.push(line.value);
    }
  }
  function send(...commands) {
    child.stdin.write(commands.join('\n') + '\n');
  }
  try {
    send('show_version', 'is_ready');
    const version = (await readUntil('is_ready ok!')).at(-1);
    const start = performance.now();
    send(...build, 'is_ready');
    const ready = await readUntil('is_ready ok!');
    const setup = performance.now() - start;
    assert.ok(ready.includes('set_threads ok!'));
    const go = budgetMs ? 'go ' + (budgetMs - setup) / 1000 + ' seconds' : 'go 60 steps';
    assert.ok(!budgetMs || setup < budgetMs);
    send(go, 'wait_for_solver', 'show_iters', 'is_ready');
    const report = await readUntil('wait_for_solver ok!');
    const scoredMs = performance.now() - start;
    const iterations = Number((await readUntil('is_ready ok!')).at(-1));
    assert.ok(iterations > 0 && (budgetMs || iterations === 60));
    child.stdin.end();
    assert.equal(await status, 0);
    const value = (key) => {
      const line = report.find((s) => s.startsWith(key + ': '));
      assert.ok(line, JSON.stringify(report));
      const n = Number(line.split(': ').at(-1));
      assert.ok(Number.isFinite(n));
      return n;
    };
    const ev = [value('EV OOP'), value('EV IP')];
    const floorEV = [pot - value("IP's MES"), pot - value("OOP's MES")];
    const exploitability = value('Exploitable for');
    assert.ok(Math.abs(ev[0] + ev[1] - pot) < 0.002);
    assert.ok(Math.abs((pot - floorEV[0] - floorEV[1]) / 2 - exploitability) < 0.002);
    const clockMs = setup + 1000 * value('running time');
    assert.ok(!budgetMs || clockMs >= budgetMs - 0.501);
    return {
      version,
      iterations,
      setup,
      clockMs,
      scoredMs,
      ev,
      floorEV,
      exploitability,
      report,
    };
  } finally {
    if (child.exitCode === null) child.kill();
  }
}

async function riffle() {
  // The same cumulative wager adapter as the 1.6 published check. No
  // solver update, evaluation or stopping logic changes in the harness.
  prepare(pot, stack, lines);
  const entry = new URL('../research/solver/wide.ts', import.meta.url).href;
  const adapter = new URL('./external16lines.mjs', import.meta.url).href;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === './river.js' && context.parentURL === entry)
        return { url: adapter, shortCircuit: true };
      return next(specifier, context);
    },
  });
  const { solveWideFlop } = await import(entry);
  hook.deregister();
  const off = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 };
  const game = solveWideFlop({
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
    ...(diagnostic ? { smallSums: false } : {}),
    ...(mode === 'full' ? { averaging: 'predictive', openingPrior: 'uniform' } : {}),
    ...(budgetMs ? { iterations: 1000000, trainingBudgetMs: budgetMs } : { iterations: 60 }),
  });
  const { ev, floorEV, exploitability, timingMs, iterations, averaging, smallSums } = game;
  assert.deepEqual(verify(), reference.tree);
  assert.deepEqual(game.hands, reference.hands);
  assert.equal(game.runoutsTrained, 2352);
  assert.equal(averaging, mode === 'full' ? 'predictive' : 'packedPredictive');
  assert.ok(Math.abs(game.replay().exploitability - exploitability) < 0.00001);
  const clockMs = timingMs.setup + timingMs.training;
  assert.ok(budgetMs ? clockMs >= budgetMs : iterations === 60);
  return {
    version: process.version,
    iterations,
    setup: timingMs.setup,
    clockMs,
    scoredMs: timingMs.total,
    ev,
    floorEV,
    exploitability,
    averaging,
    smallSums,
    openingPrior: game.openingPrior,
    positivePower: game.positivePower,
    trainingBytes: game.trainingBytes,
  };
}

const result = engine === 'Riffle' ? await riffle() : await openSolver();
console.log(JSON.stringify({ ...headers, ...result }));
