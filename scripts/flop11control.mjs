// Diagnostic only. Freeze the iteration pair where a pilot showed a
// smaller gap and a loss. Change only Riffle's averaging exponent.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defineSpot, solve } from 'poker-flopsolve';
import { solveWideFlop } from '../research/solver/wide.ts';
import example from '../research/solver/wide-example.json' with { type: 'json' };
import { audit } from './flop11audit.mjs';

const c = { ...example, backend: 'wasm', iterations: 22, negativeRetention: 0.2 };
const { board, pot, stack, oop, ip } = c;
const menus = [c, c.turn, c.river];
const bets = (p) => menus.map((m) => m.betSizes[p]);
const peerPackage = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve')), 'utf8'),
);
assert.equal(peerPackage.version, '0.5.0');
const params = { workers: 1, precision: 'f32', algorithm: 'dcfr', iterations: 24 };
const other = solve(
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
  params,
);
assert.equal(other.iterations, params.iterations);
const cubic = solveWideFlop({ ...c, averaging: 'cubic' });
const accelerated = solveWideFlop({ ...c, averaging: 'accelerated' });
assert.equal(cubic.iterations, accelerated.iterations);
assert.equal(cubic.representatives, accelerated.representatives);
const { deals, policies, validation, legacyVsPeer, currentVsPeer, currentVsLegacy } = audit(
  c,
  other,
  cubic,
  accelerated,
);
const stats = ({
  backend,
  averaging,
  iterations,
  representatives,
  ev,
  floorEV,
  exploitability,
}) => ({
  backend,
  averaging,
  iterations,
  representatives,
  ev,
  floorEV,
  exploitability,
  negativeRetention: c.negativeRetention,
});
console.log(
  JSON.stringify({
    name: 'averaging',
    board,
    pot,
    stack,
    hands: cubic.hands,
    runouts: cubic.runoutsEvaluated,
    deals,
    policies,
    cubic: stats(cubic),
    accelerated: stats(accelerated),
    peer: {
      name: peerPackage.name,
      version: peerPackage.version,
      ...params,
      ev: [0, 1].map((p) => pot / 2 + other.evChips(p)),
      exploitability: other.exploitability(),
    },
    validation: {
      cubic: validation.legacy,
      accelerated: validation.current,
      peer: validation.peer,
    },
    cubicVsPeer: legacyVsPeer,
    acceleratedVsPeer: currentVsPeer,
    acceleratedVsCubic: currentVsLegacy,
  }),
);
