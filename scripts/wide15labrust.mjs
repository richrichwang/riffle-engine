// Single-worker upstream WASM, unmodified. See wide15lab.md for setup.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cases, budget, upstream } from './wide15lab-fixtures.mjs';

function checked(path, sha) {
  const bytes = readFileSync(path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha);
  return bytes;
}
function menu(street) {
  const [bets, ip] = street.betSizes;
  assert.deepEqual(bets, ip);
  assert.equal(street.maxRaises, 1);
  const raises = street.raiseSizes.map((f) => {
    if (f === 64) return 1024; // large enough to be stack-capped
    assert.equal(bets[1], 64);
    assert.equal(bets.length, 2);
    // The only non-jam opening is b * pot. A raise to x * b * pot
    // equals b * pot + f * (pot + 2 * b * pot).
    return 1 + f * (1 / bets[0] + 2);
  });
  return { bets, raises, raise_all_in: false, bet_all_in: false };
}
function spec(c) {
  const { board, pot, stack, oop, ip } = c;
  const streets = c.turn
    ? { flop: menu(c), turn: menu(c.turn), river: menu(c.river) }
    : { turn: menu(c), river: menu(c.river) };
  return JSON.stringify({
    board,
    pot,
    stack,
    oop,
    ip,
    bet_tree: { streets, max_raises: 1 },
    iterations: 1000000,
    report_every: 1000000,
    isomorphism: true,
    compress: false,
  });
}
const [root, name, mode] = process.argv.slice(2);
assert.ok(name.startsWith('rust-') && Object.hasOwn(cases, name));
assert.ok(['fixed', 'timed', 'uniform'].includes(mode));
const c = cases[name];
const path = resolve(root, 'postflop_rs.mjs');
checked(path, '4b2d34d34fe92b54b6a7220675b75016ab620b11d464e294de9b5e9b0d40e414');
const bytes = checked(
  resolve(root, 'postflop_rs_bg.wasm'),
  '92ac3dc3eab0a647ac29cd31095314f38a11eaaf619a3e3bc4df4270dc386c8f',
);
const lib = await import(pathToFileURL(path).href);
lib.initSync({ module: bytes });
const limit = budget(name);
const budgetMs = mode === 'timed' ? limit.budgetMs : null;
const iters = mode === 'uniform' ? 1 : limit.iterations;
const mark = process.cpuUsage(),
  start = performance.now();
const solver = new lib.WasmSolver(spec(c));
try {
  const ready = performance.now();
  let done = 0;
  do {
    solver.step(1);
    done++;
  } while (budgetMs ? performance.now() - start < budgetMs : done < iters);
  const end = performance.now(),
    cpu = process.cpuUsage(mark);
  assert.equal(solver.iterations(), done);
  solver.finish();
  const out = JSON.parse(solver.output());
  const scored = performance.now();
  assert.equal(out.iterations, done);
  assert.equal(out.exploitability.length, 1);
  const stats = {
    iterations: done,
    budgetMs,
    setupMs: ready - start,
    clockMs: end - start,
    cpuMs: (cpu.system + cpu.user) / 1000,
    scoringMs: scored - end,
    ev: out.ev.map((v) => v + c.pot / 2),
    floorEV: out.br.map((v) => c.pot / 2 - v).reverse(),
    exploitability: out.exploitability[0].bb,
    nodes: out.tree,
    maxRSS: process.resourceUsage().maxRSS,
  };
  const input = JSON.parse(spec(c));
  console.log(
    JSON.stringify({
      name,
      mode,
      upstream,
      config: c,
      tree: input.bet_tree,
      stats,
      hands: out.hands,
      paths: out.nodes.map((n) => ({ path: n.path, actions: n.actions, player: n.player })),
    }),
  );
} finally {
  solver.free();
}
