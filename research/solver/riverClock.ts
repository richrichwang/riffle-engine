// Carry the outermost start through range parsing and backend selection.
// Each invocation receives a fresh tagged copy. Never mutate caller options.
const origin = Symbol('riverClockStart');
type Timed = { timeBudgetMs?: number; minIterations?: number; [origin]?: number };
export function startRiverClock<T extends Timed>(options: T): T {
  return options.timeBudgetMs === undefined || options[origin] !== undefined
    ? options
    : { ...options, [origin]: performance.now() };
}

export type RiverTiming = {
  budget: number;
  setup: number;
  training: number;
  scoring: number;
  total: number;
  /** Time through the first complete two-seat update, including setup. */
  firstUpdate: number;
  /** Longest gap between updates, including any intervening checkpoints. */
  longestUpdate: number;
  overrun: number;
  /** A deadline cut the strategy short at the opening update. */
  firstUpdateOnly: boolean;
  stop: 'setup' | 'deadline' | 'iterations' | 'callback' | 'target';
};

/** No usable policy was produced within the clock's minimum-work requirement.
 * There is no extra training, automatic retry or hidden substitute policy. */
export class RiverTimeoutError extends Error {
  constructor(
    readonly stage: 'setup' | 'training',
    readonly iterations: number,
    readonly minIterations: number,
    readonly timeBudgetMs: number,
    readonly elapsedMs: number,
    readonly setupMs: number,
  ) {
    super(
      'River clock stopped during ' +
        stage +
        ' at ' +
        elapsedMs.toFixed(3) +
        ' ms of ' +
        timeBudgetMs +
        ' ms with ' +
        iterations +
        ' of ' +
        minIterations +
        ' required updates',
    );
    this.name = 'RiverTimeoutError';
  }
}
export function riverClock(options: Timed | undefined, cap: number) {
  const budget = options?.timeBudgetMs;
  if (budget === undefined) {
    if (options?.minIterations !== undefined)
      throw new RangeError('minIterations requires timeBudgetMs');
    return;
  }
  const minimum = options?.minIterations === undefined ? Math.min(2, cap) : options.minIterations;
  if (!Number.isSafeInteger(minimum) || minimum < 1 || minimum > cap)
    throw new RangeError('minIterations must be a positive integer at most iterations');
  if (!(Number.isFinite(budget) && budget > 0))
    throw new RangeError('timeBudgetMs must be finite and positive');
  const start = options?.[origin] ?? performance.now();
  let setup = 0,
    last = 0,
    first = 0,
    longest = 0,
    estimate = 0;
  let deadline = false;
  return {
    ready() {
      setup = last = performance.now() - start;
      if (setup >= budget && minimum > 1)
        throw new RiverTimeoutError('setup', 0, minimum, budget, setup, setup);
    },
    // Keep room for the next pass, two to four best responses, self EV
    // and copying the returned policy. Time spent in checkpoints counts.
    tick(iteration: number) {
      const now = performance.now() - start;
      const dt = now - last;
      if (iteration === 1) first = now;
      longest = Math.max(longest, dt);
      last = now;
      estimate = iteration === 1 ? dt : 0.875 * estimate + 0.125 * dt;
      const reserve = Math.min(budget / 4, Math.max(estimate * 4, Math.min(2, budget * 0.03)));
      deadline = now + reserve >= budget;
      if (deadline && iteration < minimum)
        throw new RiverTimeoutError('training', iteration, minimum, budget, now, setup);
      return deadline;
    },
    finish(completed: number, cap: number, callback = false): RiverTiming {
      const total = performance.now() - start;
      const stop = callback
        ? 'callback'
        : completed === cap
          ? 'iterations'
          : !deadline
            ? 'target'
            : setup >= budget
              ? 'setup'
              : 'deadline';
      return {
        budget,
        setup,
        training: last - setup,
        scoring: total - last,
        total,
        firstUpdate: first,
        longestUpdate: longest,
        overrun: Math.max(0, total - budget),
        firstUpdateOnly: completed === 1 && (stop === 'setup' || stop === 'deadline'),
        stop,
      };
    },
  };
}
