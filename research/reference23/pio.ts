// Direct source for the two 3BetPot counts and three-action payoffs:
// https://piosolver.com/docs/viewer/numbers_in_piosolver/
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { cardId } from '../../shared/analyzer.js';
import { evaluateArena } from '../solver/arena.js';
import { toSpot } from '../solver/lab.js';
import { rangeFromText, buildTree, Matchups, type WeightedHand } from '../solver/river.js';

const ranges = JSON.parse(readFileSync(new URL('../solver/external16.json', import.meta.url), 'utf8'));
const runouts = (52 - 3 - 4) * (52 - 3 - 4 - 1);

function count(rank: string, expected: number) {
  return ['cdh', 'cds', 'chs', 'dhs'].map((suits) => {
    const flop = [...suits].map((s) => rank + s);
    const board = flop.map(cardId);
    const oop = rangeFromText(ranges.oop, board);
    const ip = rangeFromText(ranges.ip, board);
    const m = new Matchups(board, [oop.map((h) => h.hand), ip.map((h) => h.hand)]);
    // Use the same blocked reach calculation as the wide solver from both seats.
    const mass = (p: 0 | 1, us: WeightedHand[], them: WeightedHand[]) => {
      const legal = m.compatible(p, Float64Array.from(them, (h) => h.weight));
      return us.reduce((sum, h, j) => sum + h.weight * legal[j], 0);
    };
    // An independent integer loop over the individual hands has no rounding
    // ambiguity. This specific range file has percentage-point resolution.
    const pct = (w: number) => {
      const p = Math.round(100 * w);
      assert(Math.abs(p / 100 - w) < 1e-12);
      return p;
    };
    let total = 0;
    for (const a of oop) for (const b of ip) {
      if (!a.hand.some((c) => b.hand.includes(c))) total += pct(a.weight) * pct(b.weight);
    }
    const matchups = runouts * total / 10000;
    assert.equal(matchups, expected);
    for (const x of [mass(0, oop, ip), mass(1, ip, oop)]) {
      assert(Math.abs(runouts * x - matchups) < 1e-5);
    }
    return { flop: flop.join(' '), hands: [oop.length, ip.length], mass: total / 10000, matchups };
  });
}

// Replay a prescribed bet, raise and fold. The cards and board are arbitrary
// because the last action ends play before a showdown.
const spot = toSpot({
  board: '2s 7d 9h Jc Kh', oop: 'AA', ip: 'QQ', pot: 100, stack: 300,
  betSizes: [[.5], []], raiseSizes: [.5], maxRaises: 1, iterations: 1,
});
const game = {
  ...buildTree(spot), spot,
  hands: [spot.ranges[0].map((h) => h.hand), spot.ranges[1].map((h) => h.hand)] as Matchups['hands'],
};
const replay = evaluateArena(game, [{
  name: 'Published betting line',
  strategy(node) {
    const choose = node.actions.length === 1 ? 'check' :
      node === game.root ? 'bet 50' : node.player === 1 ? 'raise to 150' : 'fold';
    assert(node.actions.includes(choose));
    return game.hands[node.player].map(() => node.actions.map((a) => Number(a === choose)));
  },
}]);
const ev = replay.profiles[0].selfEV;
assert.deepEqual(ev, [-50, 150]);
console.log(JSON.stringify({
  rangeFile: 'research/solver/external16.json', runouts,
  results: [...count('A', 123956613), ...count('2', 190261566)],
  line: ['bet 50', 'raise to 150', 'fold'], ev,
}, null, 2));
