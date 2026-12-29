import { solveWideFlop, solveWideTurn } from '../research/solver/wide.ts';
import { readFileSync } from 'node:fs';
const sheet = JSON.parse(
  readFileSync(new URL('../research/solver/wide-turn-example.json', import.meta.url)),
);
const flop = {
  ...sheet,
  board: 'Js 8s 5s',
  oop: '77+,AKs,QJs',
  ip: 'TT+,98s,AKs',
  betSizes: [
    [0.5, 1],
    [0.5, 1],
  ],
  raiseSizes: [0.75],
  maxRaises: 1,
  stack: 320,
  turn: { betSizes: [[0.5], [0.5]], raiseSizes: [0.75], maxRaises: 1 },
  river: {
    betSizes: [
      [0.5, 1],
      [0.5, 1],
    ],
    raiseSizes: [0.75],
    maxRaises: 1,
  },
  iterations: 36,
};
const raw = { prediction: 0.3, positivePower: 1.5, averagePower: 7, negativeRetention: 0.95 };
for (const c of [
  { ...sheet, iterations: 40 },
  { ...sheet, iterations: 136 },
  { ...sheet, board: 'Qh 4c 3s 8c', iterations: 48 },
  { ...sheet, board: 'Ad Th 3h 6s', iterations: 48 },
  flop,
]) {
  const result = { board: c.board, iterations: c.iterations };
  for (const [key, settings] of Object.entries({
    refined: { averaging: 'refined' },
    river: { ...raw, openingPrior: 'uniform' },
    prior: raw,
    fixed: { negativeRetention: 0.95 },
    noForecast: { prediction: 0 },
    predictive: {},
  })) {
    global.gc?.();
    const g = (c.turn ? solveWideFlop : solveWideTurn)({
      ...c,
      backend: 'wasm',
      averaging: 'predictive',
      ...settings,
    });
    result[key] = g.exploitability;
  }
  console.log(JSON.stringify(result));
}
