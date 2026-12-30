import { riverClock, startRiverClock } from './riverClock.js';
// Offline C++/WebAssembly backend for the same two-seat river API as river.ts.
import {
  buildTree,
  Matchups,
  riverSchedule,
  taperCellLimit,
  guardIteration,
  validateSpot,
  type Hand,
  type TreeNode,
  type RiverSpot,
  type Solution,
  type RiverResult,
  type SolveOptions,
} from './river.js';
import { wasmBase64 } from './wasmBytes.js';

interface Kernel {
  memory: WebAssembly.Memory;
  base(): number;
  seat(u: number, count: number, weights: number, combos: number): void;
  begin(root: number, scratch: number): number;
  step(
    average: number,
    recent: number,
    positive: number,
    accelerated: number,
    prediction: number,
    negativeRetention: number,
  ): void;
  policy(recentSeatMask: number): void;
  evaluate(player: number, best: number): number;
}

let compiled: WebAssembly.Module | null | undefined;
function moduleForRiver() {
  if (compiled !== undefined) return compiled;
  try {
    // Avoid making one callback per byte and a boxed array on the cold path.
    // Buffer is optional in browsers and is not imported into the client bundle.
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      compiled = new WebAssembly.Module(Buffer.from(wasmBase64, 'base64'));
    } else {
      const chars = atob(wasmBase64);
      const bytes = new Uint8Array(chars.length);
      for (let i = 0; i < chars.length; ++i) bytes[i] = chars.charCodeAt(i);
      compiled = new WebAssembly.Module(bytes);
    }
  } catch {
    // Missing SIMD support or a policy that disallows compilation.
    compiled = null;
  }
  return compiled;
}

/** True when this runtime can compile the embedded SIMD kernel. */
export function hasRiverWasm(): boolean {
  return !!moduleForRiver();
}

const sizeOfNode = 40,
  sizeOfCombo = 12,
  pageSize = 65536;
const aligned = (n: number) => Math.ceil(n / 16) * 16;

// V8 gives each new memory a virtual address reservation. Reuse one small
// idle arena per worker. Take it out of circulation before any callback and
// recycle only after copying policies and clearing the entire used region.
// A throw discards the active arena. Large solves never pin a large buffer.
let idle: Kernel | undefined;
const poolLimit = 512 * 1024;

/** Train in isolated scratch storage. Only the exported strategy belongs to the returned solution. */
export function solveRiverWasm(
  spot: RiverSpot,
  iterations: number,
  options: SolveOptions & {
    /** Return true to stop after the current complete update, before final evaluation. */
    stopAfterIteration?: (iteration: number) => boolean;
  } = {},
): RiverResult {
  return runRiverSchedule(spot, iterations, startRiverClock(options), riverSchedule(options));
}

/** @internal Research harness for controlled comparisons using the identical kernel.
 * Only solveRiverWasm and hasRiverWasm are part of the package API. */
export function runRiverSchedule(
  spot: RiverSpot,
  iterations: number,
  options: NonNullable<Parameters<typeof solveRiverWasm>[2]>,
  schedule: ReturnType<typeof riverSchedule>,
  // Diagnostic hook for replaying alternative averaging schedules only.
  discountAt?: (iteration: number) => number,
): RiverResult {
  const clock = riverClock(options, iterations);
  validateSpot(spot, iterations);
  const { checkEvery = 25, targetExploitability: target } = options;
  if (target !== undefined && (!Number.isFinite(target) || target < 0))
    throw new RangeError('targetExploitability must be finite and nonnegative');
  if (!Number.isSafeInteger(checkEvery) || checkEvery < 1)
    throw new RangeError('checkEvery must be a positive integer');
  return encodeArena(spot, schedule, false)(iterations, options, clock, discountAt);
}

type KernelOptions = NonNullable<Parameters<typeof solveRiverWasm>[2]>;

/** @internal One dedicated WASM arena per untrained prepared game. */
export function prepareTaperedKernel(input: RiverSpot) {
  const spot = structuredClone(input);
  validateSpot(spot, 2);
  const run = encodeArena(spot, riverSchedule({ averaging: 'tapered' }), true);
  let active = false;
  return (iterations: number, options: KernelOptions) => {
    if (active) throw new Error('Cannot enter a running river arena twice');
    active = true;
    try {
      return run(iterations, options, riverClock(options, iterations));
    } finally {
      active = false;
    }
  };
}

function freezeTree(x: unknown) {
  if (!x || typeof x !== 'object' || Object.isFrozen(x)) return;
  Object.freeze(x);
  for (const child of Object.values(x)) freezeTree(child);
}

function encodeArena(
  spot: RiverSpot,
  schedule: ReturnType<typeof riverSchedule>,
  reusable: boolean,
) {
  const { adaptive, accelerated, refined, predictive, recencyBudget, exponent, alpha } = schedule;
  const module = moduleForRiver();
  if (!module) throw new Error('WebAssembly SIMD unavailable. Use solveRiver instead.');
  const wasm = idle ?? (new WebAssembly.Instance(module).exports as unknown as Kernel);
  idle = undefined;

  const { root, decisions } = buildTree(spot);
  const hands: [Hand[], Hand[]] = [
    spot.ranges[0].map((x) => x.hand),
    spot.ranges[1].map((x) => x.hand),
  ];
  // Each column starts at a 16-byte boundary, including odd-size ranges.
  const widths = hands.map((list) => list.length + (list.length & 1));
  const vectorBytes = Math.max(...widths) * 8;
  let nodeCount = 0,
    strategyBytes = 0;
  function measure(node: TreeNode): number {
    nodeCount++;
    if (node.kind !== 'decision') return 0;
    const count = node.children.length;
    strategyBytes += widths[node.player] * count * 8;
    let below = 0;
    for (const child of node.children) below = Math.max(below, measure(child));
    return (count + 1) * vectorBytes + below;
  }
  const scratchBytes = vectorBytes + measure(root);
  const tapered = schedule.tapered && strategyBytes <= taperCellLimit * 8;
  const vectors = tapered ? 5 : adaptive || predictive ? 4 : 3;
  const alternate = tapered ? 6 : 5;
  const handBytes = hands.reduce(
    (s, list, i) => s + aligned(list.length * sizeOfCombo) + widths[i] * 8,
    0,
  );
  const nodeStart = wasm.base() + handBytes;
  const policyStart = nodeStart + aligned(sizeOfNode * nodeCount);
  const scratch = policyStart + strategyBytes * vectors;
  const bytes = scratch + scratchBytes;
  if (!Number.isSafeInteger(bytes) || bytes > 512 * 1024 * 1024)
    throw new RangeError(
      'River tree exceeds the 512 MiB WASM arena limit. Reduce the sizes or raise depth.',
    );
  const grow = Math.ceil((bytes - wasm.memory.buffer.byteLength) / pageSize);
  if (grow > 0) wasm.memory.grow(grow);
  const memory = wasm.memory.buffer;
  const view = new DataView(memory);
  const u32 = (at: number, val: number) => view.setUint32(at, val, true);
  const u16 = (at: number, val: number) => view.setUint16(at, val, true);
  const f64 = (at: number, val: number) => view.setFloat64(at, val, true);

  // Showdowns scan contiguous ranges. Other reductions and the public strategy
  // rows use the original input order, even for ties and reversed hole cards.
  // Matchups compiles the five public cards once, reuses both players'
  // shared combinations and sorts stable typed keys. The opponent index
  // for a shared combo starts in its input order and must be remapped.
  const match = new Matchups(spot.board, hands);
  const position = match.sorted.map(({ packed }) => {
    const indices = new Uint16Array(packed.length);
    for (let k = 0; k < packed.length; ++k) indices[packed[k] >>> 12] = k;
    return indices;
  });
  let offset = wasm.base();
  for (const p of [0, 1] as const) {
    const { packed, weakerEnd, strongerStart } = match.sorted[p];
    const weights = offset,
      combos = weights + widths[p] * 8;
    for (let k = 0; k < packed.length; k++) {
      const entry = packed[k],
        i = entry >>> 12,
        twin = match.same[p][i],
        row = combos + k * sizeOfCombo;
      f64(weights + 8 * k, spot.ranges[p][i].weight);
      u16(row, (entry >>> 6) & 63);
      u16(row + 2, entry & 63);
      u16(row + 4, twin < 0 ? 65535 : position[1 - p][twin]);
      u16(row + 6, position[p][k]);
      u16(row + 8, weakerEnd[k]);
      u16(row + 10, strongerStart[k]);
    }
    wasm.seat(p, packed.length, weights, combos);
    offset = combos + aligned(packed.length * sizeOfCombo);
  }
  let nextNode = nodeStart + sizeOfNode,
    nextPolicy = policyStart;
  const columns: number[] = [];
  function encode(node: TreeNode, at: number) {
    if (node.kind !== 'decision') {
      u32(at, node.kind === 'fold' ? node.folder : 2);
      f64(at + 32, node.kind === 'fold' ? node.loss : node.amount);
      return;
    }
    const first = nextNode,
      count = node.children.length;
    nextNode += count * sizeOfNode;
    columns[node.id] = (nextPolicy - policyStart) / 8;
    u32(at, node.player);
    u32(at + 4, count);
    u32(at + 8, first);
    for (let i = 0; i < 3; i++) u32(at + 12 + 4 * i, nextPolicy + i * strategyBytes);
    if (adaptive || tapered) u32(at + 24, nextPolicy + 3 * strategyBytes);
    if (predictive) u32(at + 28, nextPolicy + (vectors - 1) * strategyBytes);
    nextPolicy += widths[node.player] * count * 8;
    node.children.forEach((child, i) => encode(child, first + i * sizeOfNode));
  }
  encode(root, nodeStart);
  if (reusable) freezeTree({ spot, root, decisions, hands });
  return (
    iterations: number,
    options: KernelOptions,
    clock: ReturnType<typeof riverClock>,
    discountAt?: (iteration: number) => number,
  ): RiverResult => {
    const { checkEvery = 25, targetExploitability: target } = options;
    // Zero policy, regrets, averages, forecasts and scratch after any prior
    // run, including an interrupted run. begin resets the C++ schedule.
    if (reusable) new Uint8Array(memory).fill(0, policyStart, bytes);
    const deals = wasm.begin(nodeStart, scratch);
    if (!(deals > 0 && Number.isFinite(deals)))
      throw new RangeError('Range weights are outside numerical precision');

    const floorEV: [number, number] = [0, 0];
    // Retain one complete strategy at geometric checkpoints. Looking at a peer
    // or replacing individual actions here would invalidate the reported floor.
    const rows = new Float64Array(memory, policyStart, strategyBytes / 8);
    let best:
      | {
          t: number;
          gap: number;
          a: number;
          b: number;
          powers: [number, number];
          policy: Float64Array;
        }
      | undefined;
    let completed = 0,
      exploitability = Infinity;
    const averageExponents: [number, number] = [exponent, exponent];
    let callbackStop = false;
    clock?.ready();
    for (let t = 1; t <= iterations; t++) {
      const ratio = t / (t + 1),
        factor = Math.pow(t, alpha);
      wasm.step(
        discountAt ? discountAt(t) : Math.pow(ratio, exponent),
        adaptive || tapered ? Math.pow(ratio, alternate) : 0,
        factor / (factor + 1),
        tapered ? 5 : predictive ? 4 : schedule.stable && t === 1 ? 3 : refined ? 2 : +accelerated,
        schedule.prediction,
        schedule.negativeRetention,
      );
      callbackStop = options.stopAfterIteration?.(t) ?? false;
      const stop = clock?.tick(t) || callbackStop;
      const checkpoint = schedule.safeguard && guardIteration(t, schedule.stable || predictive);
      const test = target !== undefined && t % checkEvery === 0;
      if (!stop && !test && !checkpoint && t !== iterations) continue;
      wasm.policy(0);
      let a = wasm.evaluate(0, 1),
        b = wasm.evaluate(1, 1);
      if (adaptive || tapered) {
        wasm.policy(3);
        const ra = wasm.evaluate(0, 1),
          rb = wasm.evaluate(1, 1);
        // Seat 0 protects against BR1 and vice versa. Keep each seat intact.
        const mask = (rb - b < recencyBudget ? 1 : 0) | (ra - a < recencyBudget ? 2 : 0);
        averageExponents[0] = rb - b < recencyBudget ? alternate : exponent;
        averageExponents[1] = ra - a < recencyBudget ? alternate : exponent;
        if (mask !== 3) wasm.policy(mask);
        if (mask & 2) a = ra;
        if (mask & 1) b = rb;
      }
      floorEV[0] = spot.pot / 2 - b;
      floorEV[1] = spot.pot / 2 - a;
      exploitability = (a + b) / 2;
      completed = t;
      if (
        stop ||
        t === iterations ||
        (test && Math.min(exploitability, best?.gap ?? Infinity) <= target!)
      )
        break;
      if (checkpoint && (!best || exploitability < best.gap)) {
        const policy: Float64Array = best?.policy ?? new Float64Array(rows.length);
        policy.set(rows);
        best = { t, gap: exploitability, a, b, powers: [...averageExponents], policy };
      }
    }
    let policyIteration = completed;
    if (best && best.gap < exploitability) {
      rows.set(best.policy);
      exploitability = best.gap;
      floorEV[0] = spot.pot / 2 - best.b;
      floorEV[1] = spot.pot / 2 - best.a;
      policyIteration = best.t;
      [averageExponents[0], averageExponents[1]] = best.powers;
    }
    const value = wasm.evaluate(0, 0);
    const policies = rows.slice();
    if (!reusable && memory.byteLength <= poolLimit) {
      new Uint8Array(memory).fill(0, wasm.base(), bytes);
      idle = wasm;
    }
    return {
      spot,
      root,
      decisions,
      hands,
      strategy: readPolicies(policies, columns, widths, position),
      ev: [spot.pot / 2 + value, spot.pot / 2 - value],
      exploitability,
      floorEV,
      iterations: completed,
      ...(clock ? { timingMs: clock.finish(completed, iterations, callbackStop) } : {}),
      ...(refined || predictive ? { policyIteration } : {}),
      averageExponents,
    };
  };
}

// Keep this closure outside solveRiverWasm so retaining a Solution cannot
// retain the large linear memory or training arrays through captured locals.
function readPolicies(
  policies: Float64Array,
  columns: number[],
  widths: number[],
  position: Uint16Array[],
): Solution['strategy'] {
  return (node) =>
    Array.from(position[node.player], (_, i) =>
      node.actions.map(
        (_, a) => policies[columns[node.id] + a * widths[node.player] + position[node.player][i]],
      ),
    );
}
