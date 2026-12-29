// Hold Riffle at its recorded iteration count and grant the peer 5%
// extra iterations, rounded up. This is not another timing measurement.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRun, defineSpot } from 'poker-flopsolve';
import { solveWideFlop } from '../research/solver/wide.ts';
import example from '../research/solver/wide-example.json' with { type: 'json' };
import { audit } from './flop11audit.mjs';
const rows = readFileSync(new URL('../research/solver/flop11.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((row) => JSON.parse(row));
const [name] = process.argv.slice(2);
if (!name) {
  for (const row of rows) {
    const child = spawnSync(
      process.execPath,
      ['--import', 'tsx', fileURLToPath(import.meta.url), row.name],
      { stdio: 'inherit' },
    );
    assert.equal(child.status, 0, 'Sensitivity failed on ' + row.name);
  }
  process.exit(0);
}
const original = rows.find((r) => r.name === name);
assert.ok(original);
const c = {
  ...example,
  board: original.board,
  backend: 'wasm',
  iterations: original.current.iterations,
  averaging: original.current.averaging,
  negativeRetention: original.current.negativeRetention,
};
const current = solveWideFlop(c);
assert.ok(Math.abs(current.exploitability - original.current.exploitability) < 1e-6);
assert.ok(Math.abs(current.ev[0] - original.current.ev[0]) < 1e-6);
const { board, oop, ip, pot, stack } = c;
const menus = [c, c.turn, c.river];
const bets = (p) => menus.map((m) => m.betSizes[p]);
const run = createRun(
  defineSpot({
    board,
    pot,
    stack,
    oop,
    ip,
    betSizes: { oop: bets(0), ip: bets(1) },
    raiseSizes: menus.map((m) => m.raiseSizes),
    maxRaises: menus.map((m) => m.maxRaises + 1),
    allowAllIn: false,
    isomorphism: true,
  }),
  { workers: 1, precision: 'f32', algorithm: 'dcfr' },
);
assert.equal(run.engine, 'wasm');
const count = original.peer.iterations;
for (let i = 0; i < count; i++) run.step(1);
assert.ok(Math.abs(run.snapshot().exploitability() - original.peer.exploitability) < 1e-5);
const extra = Math.ceil(count / 20);
for (let i = 0; i < extra; i++) run.step(1);
const peer = run.snapshot();
const peerGap = peer.exploitability();
const replay = audit(c, peer, null, current);
run.close();
console.log(
  JSON.stringify({
    name,
    board,
    pot,
    iterations: current.iterations,
    peerIterations: peer.iterations,
    originalPeerIterations: count,
    extra,
    originalEdge: original.currentVsPeer.edge,
    exploitability: current.exploitability,
    peerGap,
    ...replay,
  }),
);
