// One Riffle flop solve in a fresh process, for scripts/fullsize-run.py.
//
//   node --import tsx scripts/fullsize-riffle.mjs < request.json
//
// request: { root, binary, config, iterations, budgetMs, threads, memoryMiB, inspect, audit }
//   root       the Riffle source tree whose research/solver/native.ts starts the solver
//   binary     the native solver built from that tree
//   memoryMiB  the solver's storage limit (2048 where the source does not know the option)
// Prints one line of JSON: the solver's own report, or { failed, reason, ... } and exit code 3
// when the solver refused the tree, crashed or was killed.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const request = JSON.parse(readFileSync(0, 'utf8'));
const { solveWideNative } = await import(pathToFileURL(resolve(request.root, 'research/solver/native.ts')).href);
const config = {
  ...request.config,
  iterations: request.budgetMs ? 1000000 : request.iterations,
  budgetMs: request.budgetMs ?? 0,
  inspect: request.inspect ?? [],
};
let result;
try {
  result = solveWideNative(config, { binary: request.binary, threads: request.threads ?? 1, memoryMiB: request.memoryMiB });
} catch (error) {
  const text = String(error.stderr ?? error.message ?? error).trim().split('\n').filter((x) => x.trim()).slice(-3).join(' | ').slice(-400);
  const killed = error.signal === 'SIGKILL' || error.status === 137;
  const reason = killed ? 'oom' : /storage limit/.test(text) ? 'limit' : /bad_alloc|Cannot allocate|out of memory/.test(text) ? 'oom' : 'crash';
  console.log(JSON.stringify({ failed: true, reason, signal: error.signal ?? null, exit: error.status ?? null, error: text }));
  process.exit(3);
}
const { policies, ...stats } = result;
if (request.audit) {
  // The menu at every inspected decision, and whether play there is still uniform.
  stats.menus = policies.map((p) => [p.player, p.actions]);
  stats.uniform = policies.every((p) => p.rows.every(([, ...w]) => w.length === p.actions.length && w.every((x) => Math.abs(x - 1 / w.length) <= 1e-6)));
}
console.log(JSON.stringify(stats));
