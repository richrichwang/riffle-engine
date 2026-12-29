// Regret matching: the learning rule inside every solver in this folder.

/** Next strategy from cumulative regrets: positive parts, normalized. Uniform if none is positive. */
export function regretMatching(regretSum: number[]): number[] {
  let total = 0;
  for (let a = 0; a < regretSum.length; a++) total += Math.max(regretSum[a], 0);
  const strategy: number[] = [];
  for (let a = 0; a < regretSum.length; a++) {
    strategy.push(total > 0 ? Math.max(regretSum[a], 0) / total : 1 / regretSum.length);
  }
  return strategy;
}

/** Divide by the total so the result sums to 1. Uniform if the total is 0. */
export function normalize(weights: number[]): number[] {
  let total = 0;
  for (const w of weights) total += w;
  return weights.map((w) => (total > 0 ? w / total : 1 / weights.length));
}

export function dot(a: number[], b: number[]): number {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += a[i] * b[i];
  return total;
}
