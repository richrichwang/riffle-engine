// Reproduce the schedule ablation with the pinned Riffle 1.5 engine.
// Run one case per process to keep memory bounded. See schedule16.md.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, name, profile = 'full'] = process.argv.slice(2);
const pkg = resolve(root);
assert.equal(JSON.parse(readFileSync(resolve(pkg, 'package.json'))).version, '1.5.0');
const { solveWideFlop, solveWideTurn } = await import(
  pathToFileURL(resolve(pkg, 'research/solver/index.js')).href
);
const data = readFileSync(new URL('../research/solver/wide15.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((x) => JSON.parse(x));
const base = data.find((x) => x.name === name && x.mode === 'fixed');
assert.ok(base && (base.refined || name.endsWith('turn')));
const small = {
  oop: '99+,AJs+,A5s,KQs,QJs:0.5,T9s:0.5,98s,AQo:0.5',
  ip: '88+,ATs+,A4s,KQs,JTs,98s,AKo:0.5',
};
assert.ok(profile === 'full' || (profile === 'small' && ['flop', 'rust-turn'].includes(name)));
const config = {
  ...base.config,
  ...(profile === 'small' ? small : {}),
  iterations: base.predictive.iterations,
};
const trials = {
  refined: { averaging: 'refined' },
  ramp: { prediction: 0, positivePower: 1.4 },
  noForecast: { prediction: 0 },
  predictive: {},
  fixed20: { prediction: 0, negativeRetention: 0.2, positivePower: 1.4, averagePower: 4 },
  fixed50: { prediction: 0, negativeRetention: 0.5, positivePower: 1.4 },
};
const options =
  profile === 'small'
    ? ['refined', 'noForecast', 'predictive', 'fixed20', 'fixed50']
    : name === 'deep-turn'
      ? ['refined', 'ramp', 'noForecast', 'predictive']
      : ['turn', 'rust-turn'].includes(name)
        ? Object.keys(trials)
        : name === 'flop'
          ? ['refined', 'noForecast', 'predictive', 'fixed20', 'fixed50']
          : ['rust-flop', 'deep-flop'].includes(name)
            ? ['refined', 'noForecast', 'predictive']
            : ['ramp', 'predictive'];
const result = { name, profile, board: config.board, iterations: config.iterations };
for (const key of options) {
  global.gc?.();
  const g = (config.turn ? solveWideFlop : solveWideTurn)({
    ...config,
    backend: 'wasm',
    averaging: 'predictive',
    ...trials[key],
  });
  assert.equal(g.runoutsTrained, config.turn ? 2352 : 48);
  if (profile === 'full' && ['refined', 'predictive'].includes(key))
    assert.ok(Math.abs(g.exploitability - base[key].exploitability) < 1e-6);
  result.hands = g.hands;
  result[key] = g.exploitability;
}
console.log(JSON.stringify(result));
