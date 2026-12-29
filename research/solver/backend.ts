import { solveRiver } from './river.js';
import { solveRiverWasm, hasRiverWasm } from './wasm.js';
export function riverBackend() {
  return hasRiverWasm() ? 'wasm' : 'typescript';
}
/** Synchronous, dependency-free river solver. Use the C++ SIMD module when
 * available and the portable TypeScript implementation elsewhere. */
export const solveRiverAuto: typeof solveRiver = (spot, iterations, options) =>
  (hasRiverWasm() ? solveRiverWasm : solveRiver)(spot, iterations, options);
