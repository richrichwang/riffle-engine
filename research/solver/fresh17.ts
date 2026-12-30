import { toSpot } from './lab.js';
import { startRiverClock } from './riverClock.js';
import type { RiverSpot, RiverResult } from './river.js';
import { prepareTaperedKernel, solveRiverWasm } from './wasm.js';

export type FreshRiverInput =
  | RiverSpot
  | (Omit<Parameters<typeof toSpot>[0], 'iterations' | 'targetExploitability'> & {
      iterations?: number;
    });

export type FreshRiverOptions = {
  /** Total soft wall budget, including parsing, scoring and opening probabilities. Default 50 ms. */
  timeBudgetMs?: number;
  /** Ceiling on complete alternating updates. Overrides a text input's cap. Default 512. */
  iterations?: number;
  /** Fail if interrupted before this much training. Default 2 updates. */
  minIterations?: number;
};

export type FreshRiverResult = {
  source: 'fresh';
  solution: RiverResult;
  opening: number[][];
  elapsedMs: number;
  timeBudgetMs: number;
  overrunMs: number;
};

/**
 * Solve a new river game synchronously from zero regrets. Requires SIMD WASM.
 * No training or game preparation is shared between requests. A time limit
 * cannot interrupt setup, a complete update, scoring, or a host pause.
 */
export function solveFreshRiver(
  input: FreshRiverInput,
  options: FreshRiverOptions = {},
): FreshRiverResult {
  return execute(input, options);
}

/**
 * Build the private hand maps and betting tree once, without training.
 * Every solve starts with empty training vectors. Shared game metadata
 * is immutable. Release the returned object to free its WASM arena.
 */
export function prepareFreshRiver(input: FreshRiverInput) {
  const start = performance.now();
  const ceiling = 'iterations' in input ? input.iterations : undefined;
  const spot = 'ranges' in input ? input : toSpot({ ...input, iterations: ceiling ?? 512 });
  const train = prepareTaperedKernel(spot);
  return {
    setupMs: performance.now() - start,
    solve(options: FreshRiverOptions = {}): FreshRiverResult {
      return execute(spot, { iterations: ceiling, ...options }, train);
    },
  };
}

function execute(
  input: FreshRiverInput,
  options: FreshRiverOptions,
  prepared?: ReturnType<typeof prepareTaperedKernel>,
): FreshRiverResult {
  const start = performance.now();
  const { timeBudgetMs = 50, minIterations = 2 } = options;
  const iterations =
    options.iterations ?? ('iterations' in input ? input.iterations : undefined) ?? 512;
  if (!Number.isFinite(timeBudgetMs) || timeBudgetMs <= 0)
    throw new RangeError('timeBudgetMs must be finite and positive');
  if (!Number.isSafeInteger(iterations) || iterations < 2)
    throw new RangeError('At least two iterations required');
  if (!Number.isSafeInteger(minIterations) || minIterations < 2 || minIterations > iterations)
    throw new RangeError('minIterations must be at least two and at most iterations');

  // For a 50 ms request, aim to finish training by 18 ms. An update,
  // scoring or a descheduled caller can take the remainder. Larger budgets
  // still reserve at most 32 ms. If startup ate this allowance, aim for
  // 125 steps when possible, subject to the outer clock's minimum check.
  const cutoff = start + timeBudgetMs - Math.min(32, timeBudgetMs * 0.64);
  const preferred = Math.max(minIterations, 125);
  const clock = startRiverClock({ timeBudgetMs, minIterations });
  const config: NonNullable<Parameters<typeof solveRiverWasm>[2]> = {
    ...clock,
    averaging: 'tapered',
    stopAfterIteration: (t) => t >= preferred && performance.now() >= cutoff,
  };
  const solution = prepared
    ? prepared(iterations, config)
    : solveRiverWasm(
        'ranges' in input ? input : toSpot({ ...input, iterations }),
        iterations,
        config,
      );
  const opening = solution.strategy(solution.root);
  const elapsedMs = performance.now() - start;
  return {
    source: 'fresh',
    solution,
    opening,
    elapsedMs,
    timeBudgetMs,
    overrunMs: Math.max(0, elapsedMs - timeBudgetMs),
  };
}
