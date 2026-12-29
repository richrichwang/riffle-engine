// Test-only preload. Suspend only the worker on its first solve message,
// after its listener has announced readiness to the caller.
import { isMainThread, parentPort } from 'node:worker_threads';
if (!isMainThread)
  parentPort.once('message', () =>
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 110),
  );
