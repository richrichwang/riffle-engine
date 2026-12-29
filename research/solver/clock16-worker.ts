import { Worker } from 'node:worker_threads';
import { solveRiverAuto } from './backend.js';
import type { RiverResult, RiverSpot } from './river.js';
import type { Snapshot } from './clock16-thread.js';
export type DeadlineReply = {
  source: 'worker' | 'deadline' | 'busy' | 'safer-baseline';
  elapsedMs: number;
  solution: RiverResult;
};
/** Node package only. Prepare once per fixed game and close in a finally block.
 * A separate timer can return a known strategy while the solver thread stalls.
 * Neither strategy generation nor the Node event loop provides a hard deadline. */
export async function prepareRiverDeadline(spot: RiverSpot, baselineIterations = 125) {
  const started = performance.now();
  const baseline = solveRiverAuto(structuredClone(spot), baselineIterations, {
    averaging: 'tapered',
  });
  const { spot: game, hands, root, decisions } = baseline;
  const baselineMs = performance.now() - started;
  const worker = new Worker(new URL('./clock16-thread.js', import.meta.url), { workerData: game });
  let busy = false,
    closed = false,
    failed: Error | undefined;
  let notify: ((snapshot: Snapshot | null) => void) | undefined;
  let fail: ((error: Error) => void) | undefined;
  const ready = new Promise<void>((resolve, reject) => {
    fail = reject;
    worker.on('message', (message: Snapshot | null | 'ready') => {
      if (message === 'ready') {
        fail = undefined;
        resolve();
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
  await ready;
  const setupMs = performance.now() - started;
  function reply(
    start: number,
    source: DeadlineReply['source'],
    snapshot?: Snapshot,
  ): DeadlineReply {
    const tree = structuredClone({ spot: game, hands, root, decisions });
    const values = snapshot ?? baseline;
    const { iterations, averageExponents, ev, floorEV, exploitability, policyIteration, timingMs } =
      values;
    const solution: RiverResult = {
      ...tree,
      iterations,
      averageExponents: [...averageExponents],
      ev: [...ev],
      floorEV: [...floorEV],
      exploitability,
      policyIteration,
      timingMs,
      strategy: snapshot ? (d) => snapshot.rows[d.id].map((r) => r.slice()) : baseline.strategy,
    };
    return { source, solution, elapsedMs: performance.now() - start };
  }
  return {
    baselineMs,
    setupMs,
    baselineGap: baseline.exploitability,
    async solve(timeBudgetMs: number, iterations = 1_000_000): Promise<DeadlineReply> {
      const start = performance.now();
      if (closed) throw new Error('River worker closed');
      if (failed) throw failed;
      if (!Number.isFinite(timeBudgetMs) || timeBudgetMs <= 0 || timeBudgetMs > 2 ** 31 - 1)
        throw new RangeError('Invalid timeBudgetMs');
      if (!Number.isSafeInteger(iterations) || iterations < 2)
        throw new RangeError('At least two iterations required');
      if (busy) return reply(start, 'busy');
      // Reserve bounded time for sending rows, copying metadata and the caller timer.
      const limit = start + timeBudgetMs;
      const due = limit - Math.min(4, timeBudgetMs * 0.1);
      busy = true;
      return new Promise<DeadlineReply>((resolve, reject) => {
        const timer = setTimeout(() => complete(null), Math.max(0, limit - performance.now() - 1));
        function clear() {
          clearTimeout(timer);
          notify = undefined;
          fail = undefined;
        }
        function complete(snapshot: Snapshot | null) {
          clear();
          if (!snapshot || performance.now() >= limit) {
            resolve(reply(start, 'deadline'));
            return;
          }
          resolve(
            snapshot.exploitability < baseline.exploitability
              ? reply(start, 'worker', snapshot)
              : reply(start, 'safer-baseline'),
          );
        }
        notify = complete;
        fail = (e) => {
          clear();
          reject(e);
        };
        worker.postMessage({ due, iterations });
      });
    },
    async close() {
      if (closed) return;
      closed = true;
      fail?.(new Error('River worker closed'));
      await worker.terminate();
    },
  };
}
