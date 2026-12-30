// Run one fresh-process setup and numerical check with the 1.6 preview kernel.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { cpus } from 'node:os';
const [root, name, variant, round, runtime] = process.argv.slice(2);
const panel = readFileSync(new URL('../research/solver/wide16.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map(JSON.parse);
const c = panel.find((x) => x.name === name && x.mode === 'fixed').config;
const { solveWideFlop, solveWideTurn } = await import(
  pathToFileURL(
    resolve(root, runtime === 'compiled' ? 'research/solver/wide.js' : 'research/solver/wide.ts'),
  )
);
global.gc?.();
const result = (c.turn ? solveWideFlop : solveWideTurn)({
  ...c,
  iterations: 1,
  averaging: 'compact',
  backend: 'wasm',
});
assert.equal(result.runoutsTrained, c.turn ? 2352 : 48);
console.log(
  JSON.stringify({
    name,
    variant,
    runtime,
    round: +round,
    cpu: cpus()[0].model,
    node: process.version,
    setup: result.timingMs.setup,
    training: result.timingMs.training,
    ev: result.ev,
    floor: result.floorEV,
    representatives: result.representatives,
  }),
);
