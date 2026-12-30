import { Worker } from 'node:worker_threads';
import type { RiverResult, RiverSpot } from './river.js';
import type { Ready, Snapshot, Tree } from './clock16-thread.js';

export type DeadlineReply = {
  source: 'worker' | 'deadline' | 'busy' | 'safer-baseline';
  elapsedMs: number;
  solution: RiverResult;
};

export type RefreshReport = {
  source: DeadlineReply['source'] | 'error';
  elapsedMs: number;
  /** Completed work on a scored candidate. Zero if skipped, null if unknown. */
  iterations: number | null;
  /** Gap of that candidate, even when we kept a safer cached policy. */
  exploitability: number | null;
  accepted: boolean;
  error?: string;
};
export type ServedRiver = {
  /** Every returned strategy predates the refresh this request starts. */
  source: 'baseline' | 'cached';
  /** A frozen view. Call best() to get an independent mutable result. */
  solution: Readonly<RiverResult>;
  /** All root probabilities in range order, prepared alongside the solution. */
  opening: readonly (readonly number[])[];
  elapsedMs: number;
  refresh: 'started' | 'busy' | 'skipped' | 'error';
  /** Always resolves, including on worker failure or an interrupted close. */
  refreshDone: Promise<RefreshReport>;
};
type Completion = {
  source: DeadlineReply['source'];
  candidate?: Snapshot;
  accepted: boolean;
};
type Job = {
  state: 'started' | 'busy' | 'skipped';
  result: Promise<Completion>;
};

// The serve() path shares an immutable policy and opening. Freeze the tree
// once. Later snapshots only need to freeze new metadata and the opening.
// No transferable buffer is exposed through this view.
function freeze<T>(x: T): T {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x)) freeze(v);
  }
  return x;
}

// solve() and best() return independent mutable metadata and rows.
function solutionReader(tree: Tree) {
  let n = 0;
  const layout = tree.decisions.map((d) => {
    const at = n;
    const rows = tree.hands[d.player].length,
      cols = d.actions.length;
    n += rows * cols;
    return { at, rows, cols };
  });
  return (copy: Tree, values: Snapshot): RiverResult => {
    const {
      policy,
      iterations,
      averageExponents,
      ev,
      floorEV,
      exploitability,
      policyIteration,
      timingMs,
    } = values;
    if (policy.length !== n) throw new Error('Invalid river policy length');
    return {
      ...copy,
      iterations,
      averageExponents: [...averageExponents],
      ev: [...ev],
      floorEV: [...floorEV],
      exploitability,
      policyIteration,
      timingMs: timingMs && { ...timingMs },
      strategy(d) {
        const { at, rows, cols } = layout[d.id];
        return Array.from({ length: rows }, (_, i) =>
          Array.from(policy.subarray(at + i * cols, at + (i + 1) * cols)),
        );
      },
    };
  };
}

/** Node package only. Prepare once per fixed game and close in a finally block.
 * A separate timer can return a known strategy while the solver thread stalls.
 * Neither strategy generation nor the Node event loop provides a hard deadline. */
export async function prepareRiverDeadline(spot: RiverSpot, baselineIterations = 125) {
  const started = performance.now();
  const worker = new Worker(new URL('./clock16-thread.js', import.meta.url), {
    workerData: { spot, baselineIterations },
  });
  let busy = false,
    closed = false,
    failed: Error | undefined;
  let notify: ((snapshot: Snapshot | null) => void) | undefined;
  let fail: ((error: Error) => void) | undefined;
  const ready = new Promise<Ready>((resolve, reject) => {
    fail = reject;
    worker.on('message', (message: Snapshot | null | Ready) => {
      if (message && 'baseline' in message) {
        fail = undefined;
        resolve(message);
        return;
      }
      busy = false;
      notify?.(message);
    });
    worker.on('error', (error: Error) => {
      failed = error;
      fail?.(error);
    });
    worker.on('exit', () => {
      if (!closed) {
        failed ??= new Error('River worker exited');
        fail?.(failed);
      }
    });
  });
  const { tree, baseline, baselineMs } = await ready;
  const read = solutionReader(tree);
  function view(snapshot: Snapshot) {
    const solution = freeze(read(tree, snapshot));
    const opening = freeze(solution.strategy(solution.root));
    return { solution, opening };
  }
  let best = baseline;
  let prepared = view(best);
  const setupMs = performance.now() - started;

  function validate(timeBudgetMs: number, iterations: number) {
    if (closed) throw new Error('River worker closed');
    if (!Number.isFinite(timeBudgetMs) || timeBudgetMs <= 0 || timeBudgetMs > 2 ** 31 - 1)
      throw new RangeError('Invalid timeBudgetMs');
    if (!Number.isSafeInteger(iterations) || iterations < 2)
      throw new RangeError('At least two iterations required');
  }
  function startJob(start: number, timeBudgetMs: number, iterations: number): Job {
    if (busy)
      return { state: 'busy', result: Promise.resolve({ source: 'busy', accepted: false }) };
    // Leave room for event-loop wakeup and thread contention. A timer fired
    // at the outer limit cannot cover a delayed wakeup on a loaded machine.
    const cutoff = start + timeBudgetMs - Math.min(14, 0.28 * timeBudgetMs);
    const due = cutoff - Math.min(3, 0.06 * timeBudgetMs);
    if (due - performance.now() < 1)
      return { state: 'skipped', result: Promise.resolve({ source: 'deadline', accepted: false }) };
    busy = true;
    const result = new Promise<Completion>((resolve, reject) => {
      const timer = setTimeout(() => complete(null), Math.max(0, cutoff - performance.now()));
      function clear() {
        clearTimeout(timer);
        notify = undefined;
        fail = undefined;
      }
      function complete(candidate: Snapshot | null) {
        clear();
        if (!candidate || performance.now() >= cutoff) {
          resolve({ source: 'deadline', accepted: false });
          return;
        }
        const accepted = candidate.exploitability < best.exploitability;
        if (accepted) {
          prepared = view(candidate);
          best = candidate;
        }
        resolve({
          candidate,
          accepted,
          source: candidate.exploitability < baseline.exploitability ? 'worker' : 'safer-baseline',
        });
      }
      notify = complete;
      fail = (e) => {
        clear();
        reject(e);
      };
      try {
        worker.postMessage({ due, cutoff, iterations });
      } catch (e) {
        busy = false;
        failed = e instanceof Error ? e : new Error(String(e));
        fail(failed);
      }
    });
    return { state: 'started', result };
  }
  return {
    baselineMs,
    setupMs,
    baselineGap: baseline.exploitability,
    /** Materialize this before a critical section when even a delayed timer is unacceptable. */
    best(): RiverResult {
      return read(structuredClone(tree), best);
    },
    /** Return the safest existing policy now. Try to improve the next request's
     * policy in the background. No queue and no work credited to this read. */
    serve(refreshBudgetMs: number, iterations = 1_000_000): ServedRiver {
      const start = performance.now();
      validate(refreshBudgetMs, iterations);
      const { solution, opening } = prepared;
      const source = best === baseline ? 'baseline' : 'cached';
      function failure(error: unknown): RefreshReport {
        return {
          source: 'error',
          accepted: false,
          elapsedMs: performance.now() - start,
          iterations: null,
          exploitability: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
      if (failed)
        return {
          source,
          solution,
          opening,
          elapsedMs: performance.now() - start,
          refresh: 'error',
          refreshDone: Promise.resolve(failure(failed)),
        };
      const { state, result } = startJob(start, refreshBudgetMs, iterations);
      const refreshDone = result.then(
        ({ source, accepted, candidate }): RefreshReport => ({
          source,
          accepted,
          elapsedMs: performance.now() - start,
          iterations: candidate?.iterations ?? (state === 'started' ? null : 0),
          exploitability: candidate?.exploitability ?? null,
        }),
        failure,
      );
      return {
        source,
        solution,
        opening,
        elapsedMs: performance.now() - start,
        refresh: state,
        refreshDone,
      };
    },
    async solve(timeBudgetMs: number, iterations = 1_000_000): Promise<DeadlineReply> {
      const start = performance.now();
      validate(timeBudgetMs, iterations);
      if (failed) throw failed;
      // Clone on entry, never on the timer path. Include this in the budget.
      const copy = structuredClone(tree);
      const { source, candidate } = await startJob(start, timeBudgetMs, iterations).result;
      const solution = read(copy, source === 'worker' ? candidate! : baseline);
      return { source, solution, elapsedMs: performance.now() - start };
    },
    async close() {
      if (closed) return;
      closed = true;
      fail?.(new Error('River worker closed'));
      await worker.terminate();
    },
  };
}
