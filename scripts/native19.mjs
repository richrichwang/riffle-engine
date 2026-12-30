import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { execFileSync } from 'node:child_process';
import { solveWideNative } from '../research/solver/native.ts';
import assert from 'node:assert/strict';
const [binary, dir, id, workers = '1', reps = '2', first = '1'] = process.argv.slice(2);
const games = JSON.parse(
  readFileSync(new URL('../research/solver/open19-games.json', import.meta.url)),
);
const game = games.find((g) => g.id === id);
const threads = Number(workers);
assert.ok(game);
const cpu = cpus()[0].model;
function match(mode, trial, engine) {
  if (engine === 'OpenSolver') {
    const text = execFileSync(
      'python3',
      ['scripts/open19.py', dir, mode, '--game', id, '--threads', workers],
      { encoding: 'utf8' },
    );
    const peer = JSON.parse(text);
    assert.equal(peer.id, id);
    const {
      iterations,
      exploitability,
      setupMs: setup,
      clockMs: clock,
      scoredMs: elapsed,
      ev,
      peakKiB,
      bestResponse,
      budgetMs,
    } = peer;
    console.log(
      JSON.stringify({
        engine,
        id,
        threads,
        mode,
        trial,
        cpu,
        budgetMs,
        iterations,
        exploitability,
        setup,
        clock,
        elapsed,
        ev,
        peakKiB,
        bestResponse,
      }),
    );
    return;
  }
  const budgetMs = mode === 'timed' ? game.budgetMs : 0;
  const iterations = budgetMs ? 1e6 : mode === 'uniform' ? 1 : game.iterations;
  const { policies, ...r } = solveWideNative(
    { ...game, iterations, budgetMs, inspect: [] },
    { binary, threads },
  );
  assert.deepEqual(r.decisions, id === 'turn' ? [0, 10, 59] : [6, 15, 24]);
  if (!budgetMs) assert.equal(r.iterations, iterations);
  else assert.ok(r.clock >= budgetMs);
  console.log(JSON.stringify({ engine, id, mode, trial, cpu, budgetMs, ...r }));
}
if (first === '1') match('uniform', 0, 'Riffle');
for (let i = Number(first); i <= Number(reps); i++) {
  for (const mode of ['fixed', 'timed']) {
    const order = ['OpenSolver', 'Riffle'];
    if ((i % 2 === 1) === (mode === 'fixed')) order.reverse();
    for (const engine of order) match(mode, i, engine);
  }
}
