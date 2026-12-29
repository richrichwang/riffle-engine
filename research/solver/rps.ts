// Rock-paper-scissors solved by two regret matchers playing each other.
import { dot, normalize, regretMatching } from './regret.js';

/** Payoff to player 1. Rows and columns are rock, paper, scissors. */
export const RPS: number[][] = [
  [0, -1, 1],
  [1, 0, -1],
  [-1, 1, 0],
];

/** Value of each of player 1's actions against player 2's mix q. */
export function rowValues(A: number[][], q: number[]): number[] {
  return A.map((row) => dot(row, q));
}

/** Value to player 2 of each of their actions against player 1's mix p. */
export function columnValues(A: number[][], p: number[]): number[] {
  return A[0].map((_, j) => -A.reduce((sum, row, i) => sum + p[i] * row[j], 0));
}

/** How much the two players could gain in total by switching to best responses. 0 at equilibrium. */
export function nashConv(A: number[][], p: number[], q: number[]): number {
  return Math.max(...rowValues(A, q)) + Math.max(...columnValues(A, p));
}

/**
 * Self-play with exact expected values. Each iteration:
 * 1. both strategies from regret matching, 2. each action's value against the other player,
 * 3. regret = action value minus strategy value, 4. add regrets, 5. add strategies to the averages.
 */
export function trainMatrixGame(
  A: number[][],
  iterations: number,
  start1: number[],
  start2: number[],
) {
  const regret1 = [...start1];
  const regret2 = [...start2];
  const sum1 = start1.map(() => 0);
  const sum2 = start2.map(() => 0);
  for (let t = 0; t < iterations; t++) {
    const p = regretMatching(regret1);
    const q = regretMatching(regret2);
    const v1 = rowValues(A, q);
    const v2 = columnValues(A, p);
    const u1 = dot(p, v1);
    const u2 = dot(q, v2);
    for (let a = 0; a < p.length; a++) {
      regret1[a] += v1[a] - u1;
      sum1[a] += p[a];
    }
    for (let a = 0; a < q.length; a++) {
      regret2[a] += v2[a] - u2;
      sum2[a] += q[a];
    }
  }
  const average1 = normalize(sum1);
  const average2 = normalize(sum2);
  return { average1, average2, exploitability: nashConv(A, average1, average2) / 2 };
}
