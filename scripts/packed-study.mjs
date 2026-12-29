// Reproducible test of the shipped RFP1 bytes, including the game header.
import assert from 'node:assert/strict';
import {
  cardId,
  rangeFromText,
  solveRiverAuto,
  packRiverPolicy,
  unpackRiverPolicy,
  evaluateArena,
} from '../research/solver/index.ts';
import { panel } from './panel.mjs';
for (const c of panel(531128, 4)) {
  const board = c.board.split(' ').map(cardId);
  const spot = {
    board,
    pot: c.pot,
    stack: c.stack,
    betSizes: [c.bets, c.bets],
    raiseSizes: c.raises,
    maxRaises: c.cap,
    ranges: [c.oop, c.ip].map((r) => rangeFromText(r, board)),
  };
  const sol = solveRiverAuto(spot, 500, { averaging: 'accelerated' });
  const { bytes, ...result } = packRiverPolicy(sol);
  const copy = unpackRiverPolicy(spot, Uint8Array.from(bytes));
  const report = evaluateArena(sol, [{ name: 'Source', strategy: sol.strategy }, copy]);
  assert.deepEqual(report.profiles[1].floorEV, result.floorEV);
  assert.deepEqual(report.matrix[1][0].ev, result.ev);
  assert.ok(result.passed.every(Boolean));
  console.log(
    JSON.stringify({
      name: c.name,
      board: c.board,
      iterations: sol.iterations,
      hands: report.hands,
      bytes: bytes.length,
      ...result,
    }),
  );
}
