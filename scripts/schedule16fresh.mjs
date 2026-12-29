// Verify the historical packages and compare a locked panel of nine new turns.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { panel } from './panel.mjs';
import { solveWideTurn } from '../research/solver/wide.ts';

async function historical(directory, version) {
  const root = resolve(directory);
  assert.equal(JSON.parse(readFileSync(resolve(root, 'package.json'))).version, version);
  return (await import(pathToFileURL(resolve(root, 'research/solver/index.js')).href))
    .solveWideTurn;
}
const old = await historical(process.argv[2], '1.4.0');
const previous = await historical(process.argv[3], '1.5.0');
for (const hand of panel(160231, 3)) {
  const board = hand.board.split(' ').slice(0, 4).join(' ');
  const menu = { betSizes: [hand.bets, hand.bets], raiseSizes: hand.raises, maxRaises: hand.cap };
  const config = {
    oop: hand.oop,
    ip: hand.ip,
    pot: hand.pot,
    stack: hand.stack,
    board,
    iterations: 56,
    ...menu,
    river: menu,
  };
  const result = { name: hand.name, board, iterations: config.iterations };
  for (const [key, engine, properties] of [
    ['refined', old, {}],
    ['ramp', previous, { averaging: 'predictive', positivePower: 1.4, prediction: 0 }],
    ['predictive', previous, {}],
    ['compact', solveWideTurn, {}],
  ]) {
    global.gc?.();
    const g = engine({ ...config, backend: 'wasm', ...properties });
    assert.equal(g.runoutsTrained, 48);
    assert.equal(g.averaging, key === 'ramp' ? 'predictive' : key);
    if (result.hands) assert.deepEqual(g.hands, result.hands);
    result.hands = g.hands;
    result[key] = g.exploitability;
  }
  console.log(JSON.stringify(result));
}
