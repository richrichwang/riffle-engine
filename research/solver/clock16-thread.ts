// Node worker entry. The parent owns the fallback and its own deadline.
// All limits use the same process-wide monotonic origin in Node workers.
import { parentPort, workerData } from 'node:worker_threads';
import { solveRiverAuto, riverBackend } from './backend.js';
import { RiverTimeoutError, type RiverResult, type RiverSpot } from './river.js';
export type Snapshot = Omit<RiverResult, 'spot' | 'hands' | 'root' | 'decisions' | 'strategy'> & {
  rows: number[][][];
};
const port = parentPort!;
const spot: RiverSpot = workerData;
riverBackend();
port.on('message', ({ due, iterations }: { due: number; iterations: number }) => {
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
    if (performance.now() >= due) {
      port.postMessage(null);
      return;
    }
    const { ev, floorEV, exploitability, policyIteration, averageExponents, timingMs } = result;
    const body: Snapshot = {
      ev,
      floorEV,
      exploitability,
      policyIteration,
      averageExponents,
      timingMs,
      iterations: result.iterations,
      rows: result.decisions.map((d) => result.strategy(d)),
    };
    port.postMessage(body);
  } catch (e) {
    if (e instanceof RiverTimeoutError) {
      port.postMessage(null);
      return;
    }
    throw e;
  }
});
port.postMessage('ready');
