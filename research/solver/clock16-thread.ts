// Node worker entry. Both endpoints share the process-wide monotonic origin.
import { parentPort, workerData } from 'node:worker_threads';
import { solveRiverAuto } from './backend.js';
import { RiverTimeoutError, type RiverResult, type RiverSpot } from './river.js';

export type Tree = Pick<RiverResult, 'spot' | 'hands' | 'root' | 'decisions'>;
export type Snapshot = Omit<RiverResult, keyof Tree | 'strategy'> & {
  policy: Float64Array<ArrayBuffer>;
};
export type Ready = { tree: Tree; baseline: Snapshot; baselineMs: number };

const port = parentPort!;
const { spot, baselineIterations }: { spot: RiverSpot; baselineIterations: number } = workerData;

// Send one transferable buffer instead of cloning a nested array per hand.
// The caller knows the layout because this worker only handles a single game.
function snapshot(result: RiverResult): Snapshot {
  const { ev, floorEV, exploitability, policyIteration, averageExponents, timingMs, iterations } =
    result;
  const policy = new Float64Array(
    result.decisions.reduce((n, d) => n + result.hands[d.player].length * d.actions.length, 0),
  );
  let at = 0;
  for (const d of result.decisions) {
    for (const row of result.strategy(d)) {
      policy.set(row, at);
      at += row.length;
    }
  }
  return {
    ev,
    floorEV,
    exploitability,
    policyIteration,
    averageExponents,
    timingMs,
    iterations,
    policy,
  };
}
port.on(
  'message',
  ({ due, cutoff, iterations }: { due: number; cutoff: number; iterations: number }) => {
    const available = due - performance.now();
    if (available <= 0) {
      port.postMessage(null);
      return;
    }
    try {
      const result = solveRiverAuto(spot, iterations, {
        averaging: 'tapered',
        timeBudgetMs: available,
      });
      if (performance.now() >= cutoff) {
        port.postMessage(null);
        return;
      }
      const body = snapshot(result);
      port.postMessage(body, [body.policy.buffer]);
    } catch (e) {
      if (e instanceof RiverTimeoutError) {
        port.postMessage(null);
        return;
      }
      throw e;
    }
  },
);

// Prime the actual worker with the requested preparation work. Its first
// clocked solve no longer needs cold validation, compilation and ranking code.
function prepare() {
  const start = performance.now();
  const result = solveRiverAuto(spot, baselineIterations, { averaging: 'tapered' });
  const { hands, root, decisions } = result;
  const baseline = snapshot(result);
  const message: Ready = {
    tree: { spot, hands, root, decisions },
    baseline,
    baselineMs: performance.now() - start,
  };
  port.postMessage(message, [baseline.policy.buffer]);
}
prepare();
