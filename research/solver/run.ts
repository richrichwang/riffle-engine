// Solve one river spot and print the result. Run with: npm run solver
// Edit the spot below. Cards are rank then suit: s, h, d, c.
import { cardId, cardName, handClass } from '../../shared/analyzer.js';
import { actionFrequencies, handMasses, rangeFromText, solveRiver } from './river.js';
import type { DecisionNode, RiverSpot, Solution } from './river.js';

const board = 'Ks 7h 7d 4c 2s'.split(' ').map(cardId);
const spot: RiverSpot = {
  board,
  ranges: [
    rangeFromText('AA, KK, AK, KQ, KJ, QQ, JJ, TT, 99, A7s, 76s, QJs, JTs, T9s', board), // out of position, acts first
    rangeFromText('KK, AK, KQ, KJ, KT, 77, 44, A7s, 87s, QQ, JJ, TT, 98s, 65s', board), // in position
  ],
  pot: 100,
  stack: 200,
  betSizes: [
    [0.5, 1],
    [0.5, 1],
  ],
  raiseSizes: [1],
  maxRaises: 1,
};
const iterations = Number(process.argv[2] ?? 500);

const percent = (x: number) => (100 * x).toFixed(0).padStart(4) + '%';

/** One row per hand class: how often each action is taken, averaged over that class's combos. */
function printNode(solution: Solution, node: DecisionNode, title: string) {
  const rows = solution.strategy(node);
  const range = solution.spot.ranges[node.player];
  const mass = handMasses(solution, node);
  const byClass = new Map<string, { weight: number; sums: number[] }>();
  rows.forEach((row, k) => {
    if (!mass[k]) return;
    const name = handClass(range[k].hand.map(cardName));
    const entry = byClass.get(name) ?? { weight: 0, sums: node.actions.map(() => 0) };
    entry.weight += mass[k];
    row.forEach((p, a) => (entry.sums[a] += mass[k] * p));
    byClass.set(name, entry);
  });
  console.log(`\n${title}`);
  console.log('hand   ' + node.actions.map((a) => a.padStart(13)).join(''));
  for (const [name, entry] of byClass) {
    console.log(
      name.padEnd(7) + entry.sums.map((s) => percent(s / entry.weight).padStart(13)).join(''),
    );
  }
  const overall = actionFrequencies(solution, node);
  console.log('range  ' + node.actions.map((a) => percent(overall[a]).padStart(13)).join(''));
}

const started = performance.now();
const solution = solveRiver(spot, iterations);
const seconds = (performance.now() - started) / 1000;

console.log(`Board ${board.map(cardName).join(' ')}, pot ${spot.pot}, stacks ${spot.stack}`);
console.log(
  `${solution.hands[0].length} and ${solution.hands[1].length} combos, ${solution.decisions.length} decision nodes`,
);
console.log(`${iterations} iterations in ${seconds.toFixed(2)} s on this machine`);
console.log(
  `EV out of position ${solution.ev[0].toFixed(2)}, in position ${solution.ev[1].toFixed(2)} (they share the pot of ${spot.pot})`,
);
console.log(
  `Exploitability ${solution.exploitability.toFixed(4)} chips, ${((100 * solution.exploitability) / spot.pot).toFixed(3)}% of the pot`,
);

printNode(solution, solution.root, 'Out of position, first to act');
solution.root.children.forEach((child, a) => {
  if (child.kind === 'decision')
    printNode(solution, child, `In position, after ${solution.root.actions[a]}`);
});
