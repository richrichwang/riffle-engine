// Three independent checks from https://blog.gtowizard.com/how-to-solve-toy-games/.
// The reference is a mathematical profile we construct from the article's equations.
import assert from 'node:assert/strict';
import { cardName } from '../../shared/analyzer.js';
import { evaluateArena } from '../solver/arena.js';
import { riverBackend, solveRiverAuto } from '../solver/backend.js';
import { toSpot } from '../solver/lab.js';
import type { DecisionNode } from '../solver/river.js';

const board = '2s 2h 2d 3c 3s';
const baseSteps = 25000;
const mix = (p: number) => [1 - p, p];
function child(node: DecisionNode, action: string): DecisionNode {
  const next = node.children[node.actions.indexOf(action)];
  assert(next?.kind === 'decision');
  return next;
}

function solve(name: string, pot: number, amounts: number[], iterations = baseSteps) {
  const quiz = name === 'quiz';
  const traps = name === 'traps';
  const bettor = traps ? 1 : 0;
  const defender = 1 - bettor;
  const menu = amounts.map((b) => b / pot);
  const game = {
    board, pot, stack: Math.max(...amounts), iterations,
    oop: traps ? 'QQ:90%,AA:10%' : quiz ? 'AA,AsAh:0,QQ' : 'AA,QQ',
    ip: traps ? 'KK,JJ' : 'KK',
    betSizes: [traps ? [] : menu, menu] as [number[], number[]],
    raiseSizes: [], maxRaises: 0,
  };
  const result = solveRiverAuto(toSpot(game), iterations, { averaging: 'tapered' });
  const open = traps ? child(result.root, 'check') : result.root;
  const replies = amounts.map((b) => child(open, 'bet ' + b));
  const t = traps ? 0.1 : 0;
  const valueShare = quiz ? 5 / 11 : 0.5;
  // All menus lie in the region where MDF exceeds the trap frequency.
  const defense = menu.map((s) => 1 / (1 + s));
  assert(defense.every((d) => d > t));
  const value = menu.map((s, j) => 1 - t + s * (defense[j] - 2 * t));
  const choice = value.indexOf(Math.max(...value));
  const bluff = (valueShare / (1 - valueShare)) * (1 - defense[choice]);
  const price = menu[choice] / (1 + 2 * menu[choice]);
  const call = (defense[choice] - t) / (1 - t);
  const ev = valueShare * pot * value[choice];
  const rank = (node: DecisionNode, i: number) => cardName(result.hands[node.player][i][0])[0];
  const strong = traps ? 'K' : 'A';
  const weak = traps ? 'J' : 'Q';
  const catcher = traps ? 'Q' : 'K';
  const reference = (node: DecisionNode) => result.hands[node.player].map((_, i) => {
    const r = rank(node, i);
    if (node === open) {
      const p = r === strong ? 1 : bluff;
      return [1 - p, ...menu.map((_, j) => j === choice ? p : 0)];
    }
    const j = replies.indexOf(node);
    if (j >= 0) return mix(r === 'A' ? 1 : (defense[j] - t) / (1 - t));
    // Forced OOP check in the trap game. In the first two games, KK
    // checks behind. When it deviates to a bet, AA calls and QQ folds.
    if (traps) { assert.equal(node, result.root); return [1]; }
    return node.player === 1 ? mix(0) : mix(r === 'A' ? 1 : 0);
  });
  const arena = evaluateArena(result, [
    { name: 'Riffle', strategy: result.strategy },
    { name: 'Analytical', strategy: reference },
  ]);
  const [fitted, exact] = arena.profiles;
  assert(exact.exploitability < 1e-10 && Math.abs(exact.selfEV[bettor] - ev) < 1e-10);
  assert(fitted.floorEV[bettor] <= ev + 1e-9 && ev <= pot - fitted.floorEV[defender] + 1e-9);
  const average = (node: DecisionNode, r: string, action: number) => {
    const rows = result.strategy(node).filter((_, i) => rank(node, i) === r);
    assert(rows.length === (quiz && r === 'A' ? 5 : 6));
    return rows.reduce((sum, row) => sum + row[action], 0) / rows.length;
  };
  const valueBets = amounts.map((_, j) => average(open, strong, j + 1));
  const bluffBets = amounts.map((_, j) => average(open, weak, j + 1));
  const callCatcher = average(replies[choice], catcher, 1);
  const meanBet = amounts.reduce((sum, b, j) => sum + valueBets[j] * b, 0)
    / valueBets.reduce((sum, p) => sum + p, 0);
  const modalBet = amounts[valueBets.indexOf(Math.max(...valueBets))];
  const valueMass = valueShare * valueBets[choice];
  const bluffMass = (1 - valueShare) * bluffBets[choice];
  const bluffFraction = bluffMass / (valueMass + bluffMass);
  const cross = arena.matrix[0][1];
  return {
    name, backend: riverBackend(), game, bettor, deals: arena.deals, amounts,
    analytical: { bet: amounts[choice], ev, bluff, price, call, gap: exact.exploitability },
    riffle: {
      ev: fitted.selfEV[bettor], gap: fitted.exploitability, valueBets, bluffBets,
      bluffFraction, callCatcher, meanBet, modalBet,
      floor: fitted.floorEV[bettor], ceiling: pot - fitted.floorEV[defender],
      evVersusReference: cross.ev, seatAverageEdge: cross.edge,
    },
  };
}

const dense = Array.from({ length: 200 }, (_, i) => i + 1);
console.log(JSON.stringify([
  solve('even', 10, [10]),
  solve('quiz', 10, [7]),
  solve('traps', 100, dense),
  solve('traps', 100, dense, 100000),
], null, 2));
