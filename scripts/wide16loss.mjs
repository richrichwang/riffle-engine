// Isolate the two endpoints of the timed loss to poker-flopsolve.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { defineSpot, createRun } from 'poker-flopsolve';
import { solveWideFlop } from '../research/solver/wide.ts';
import { audit } from './flop12audit.mjs';
import { cases } from './wide15lab-fixtures.mjs';
const data = readFileSync(new URL('../research/solver/wide16.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((x) => JSON.parse(x));
const row = data.find((x) => x.mode === 'timed' && x.name === 'rust-flop');
const c = cases[row.name],
  menus = [c, c.turn, c.river];
assert.deepEqual(row.config, c);
const { board, pot, stack, oop, ip } = c;
const bets = (p) => menus.map((m) => m.betSizes[p]);
const params = {
  board,
  pot,
  stack,
  oop,
  ip,
  betSizes: { oop: bets(0), ip: bets(1) },
  raiseSizes: menus.map((m) => m.raiseSizes),
  maxRaises: menus.map((m) => m.maxRaises + 1),
  maxBytes: 2 ** 31 - 1,
  allowAllIn: false,
  chipScale: 1,
  isomorphism: true,
};

const endpoints = [row.compact.iterations, row.peer.iterations];
// Snapshots share a run's policy buffers. Never step that run again.
const peerSteps = +process.argv[2],
  iterations = +process.argv[3],
  averaging = process.argv[4] ?? 'compact';
assert.ok(
  endpoints.includes(iterations) &&
    ['compact', 'predictive', 'packedPredictive'].includes(averaging),
);
assert.ok(endpoints.includes(peerSteps));
const run = createRun(defineSpot(params), {
  iterations: peerSteps,
  precision: 'f32',
  algorithm: 'dcfr',
  workers: 1,
});
while (run.completed < peerSteps) run.step(1);
const peer = run.snapshot();
assert.equal(peer.iterations, peerSteps);
run.close();
{
  const g = solveWideFlop({ ...c, averaging, backend: 'wasm', iterations });

  const { versus, edge } = audit(c, peer, g, false, true);
  if (
    averaging === 'compact' &&
    iterations === row.compact.iterations &&
    peer.iterations === row.peer.iterations
  )
    assert.ok(Math.abs(edge - row.replay.edge) < 1e-8);
  console.log(
    JSON.stringify({
      board,
      averaging,
      riffleSteps: iterations,
      peerSteps: peer.iterations,
      riffleGap: g.exploitability,
      peerGap: peer.exploitability(),
      versus,
      edge,
    }),
  );
}
