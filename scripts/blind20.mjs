// Node side of blind20.py. The package builds the native request with release
// defaults. Inspection and independent range checks run in a separate solve.
import { readFileSync } from 'node:fs';
import { solveWideNative } from '../research/solver/native.ts';
import { rangeFromText } from '../research/solver/ranges.ts';
import { cardId, cardName } from '../shared/analyzer.ts';
const { binary, game, threads, mode, inspect } = JSON.parse(readFileSync(0, 'utf8'));
const budgetMs = mode === 'timed' ? game.budgetMs : 0;
const iterations = budgetMs ? 1000000 : mode === 'audit' ? 1 : game.iterations;
const input = { ...game, iterations, budgetMs, inspect: inspect ?? [] };
if (mode === 'audit') input.openingPrior = 'uniform';
const { policies, ...result } = solveWideNative(input, { binary, threads });
if (mode === 'audit') {
  const board = game.board.split(' ').map(cardId);
  result.ranges = [game.oop, game.ip].map((text) =>
    Object.fromEntries(
      rangeFromText(text, board).map(({ hand, weight }) => [
        hand.map(cardName).sort().join(''),
        weight,
      ]),
    ),
  );
  result.menus = policies.map(({ player, actions, rows }, i) => {
    const runout = input.inspect[i].filter((x) => /^[2-9TJQKA][shdc]$/.test(x));
    const live = Object.keys(result.ranges[player]).filter(
      (h) => !runout.some((card) => h.includes(card)),
    );
    const combos = rows.map(([h]) => [h.slice(0, 2), h.slice(2)].sort().join(''));
    if (rows.length !== live.length || [...live].sort().join() !== combos.sort().join())
      throw new Error('Private card remap failed');
    for (const [, ...weights] of rows)
      if (
        weights.length !== actions.length ||
        weights.some((x) => Math.abs(x - 1 / actions.length) > 1e-6)
      )
        throw new Error('Nonuniform action in audit');
    return [player, actions];
  });
}
console.log(JSON.stringify(result));
