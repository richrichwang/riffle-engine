// Node-only subpath. Explicitly build a local executable, then send each batch
// over pipes in one process. No C++ extension ABI, runtime dependency or install hook.
import { execFileSync } from 'node:child_process';
import { linkSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FreshRiverInput } from './fresh17.js';
import { rankHand } from '../../shared/analyzer.js';
import {
  buildTree,
  riverSchedule,
  validateSpot,
  type Hand,
  type RiverResult,
  type RiverSpot,
  type SolveOptions,
  type TreeNode,
} from './river.js';

export type NativeOptions = Omit<SolveOptions, 'timeBudgetMs' | 'minIterations'> & {
  /** Path to the trusted executable returned by buildNative. */
  binary: string;
  /** Parallel boards. Defaults to available CPUs, bounded by the batch size and 256. */
  threads?: number;
};

/** Build once on Linux or macOS with a local C++17 GCC or Clang compiler.
 * The output directory must exist. Never replaces an existing file. */
export function buildNative(outputPath: string): string {
  const output = resolve(outputPath);
  const directory = mkdtempSync(join(dirname(output), '.riffle-'));
  try {
    const source = fileURLToPath(new URL('native.cpp', import.meta.url));
    const path = join(directory, 'solve');
    // Embed only the default tapered schedule, never game data. Reuse this
    // runtime's powers so the CLI follows the same floating-point trajectory
    // as the JS batch wrapper, including on systems with a different libm.
    const header = join(directory, 'discounts.hpp');
    const { alpha, exponent } = riverSchedule({ averaging: 'tapered' });
    const constants = Array.from({ length: 512 }, (_, i) => {
      const t = i + 1,
        ratio = t / (t + 1),
        factor = Math.pow(t, alpha);
      return (
        '{' + [Math.pow(ratio, exponent), Math.pow(ratio, 6), factor / (factor + 1)].join(',') + '}'
      );
    });
    writeFileSync(
      header,
      '#define RIFFLE_FIXED_SCHEDULE 1\nstatic constexpr double discounts[][3] = {\n' +
        constants.join(',\n') +
        '\n};\n',
    );
    execFileSync(
      process.env.CXX || 'c++',
      [
        '-std=c++17',
        '-O3',
        '-ffp-contract=off',
        '-pthread',
        ...(process.platform === 'linux' && !(process.env.CXX || '').includes('clang')
          ? ['-fopenmp']
          : []),
        // Build a local binary for the executing CPU. SIMD extensions
        // selected here may be unavailable on a different x86-64 machine.
        ...(process.arch === 'x64' ? ['-march=native'] : []),
        '-include',
        header,
        source,
        '-o',
        path,
      ],
      { stdio: 'inherit' },
    );
    linkSync(path, output);
    return output;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const version = 1001;

function plan(spot: RiverSpot, iterations: number) {
  validateSpot(spot, iterations);
  const tree = buildTree(spot);
  const count = spot.ranges.map((r) => r.length);
  const widths = count.map((n) => n + (n & 1));
  const columns: number[] = [];
  let nodes = 0,
    rows = 0,
    cells = 0,
    input = 2 + 4 * (count[0] + count[1]);
  // The depth-first encoding also defines the returned policy order. Explicit
  // node offsets support spot.addWagers, where IDs can differ from that order.
  function measure(node: TreeNode, depth: number): number {
    if (depth > 128) throw new RangeError('Native tree exceeds 128 levels');
    nodes++;
    if (node.kind !== 'decision') {
      input += 3;
      return 0;
    }
    if (node.actions.length > 4096) throw new RangeError('Native decision exceeds 4096 actions');
    input += 2;
    columns[node.id] = rows;
    rows += node.actions.length * count[node.player];
    cells += node.actions.length * widths[node.player];
    let below = 0;
    for (const child of node.children) below = Math.max(below, measure(child, depth + 1));
    return 1 + node.actions.length + below;
  }
  const temporary = (1 + measure(tree.root, 0)) * Math.max(...widths);
  if (4 * cells + temporary > 2 ** 25)
    throw new RangeError('Native task exceeds 256 MiB of training vectors');
  return { spot, ...tree, columns, nodes, input, rows };
}

type Plan = ReturnType<typeof plan>;

function encode(packet: Float64Array, offset: number, job: Plan) {
  for (const range of job.spot.ranges) {
    packet[offset++] = range.length;
    for (const { hand, weight } of range) {
      packet[offset++] = hand[0];
      packet[offset++] = hand[1];
      packet[offset++] = rankHand([...job.spot.board, ...hand]);
      packet[offset++] = weight;
    }
  }
  function visit(node: TreeNode) {
    if (node.kind === 'decision') {
      packet[offset++] = node.player;
      packet[offset++] = node.actions.length;
      node.children.forEach(visit);
    } else {
      packet[offset++] = node.kind === 'fold' ? node.folder : 2;
      packet[offset++] = 0;
      packet[offset++] = node.kind === 'fold' ? node.loss : node.amount;
    }
  }
  visit(job.root);
  return offset;
}

function decode(
  job: Plan,
  data: Float64Array,
  start: number,
  exponent: number,
  refined: boolean,
): RiverResult {
  const { spot, root, decisions, columns } = job;
  const [iterations, a, b, mask, value] = data.subarray(start, start + 5);
  const half = spot.pot / 2;
  // The native cap of 1M updates reserves the low 20 bits for the checkpoint.
  const flags = refined ? mask >>> 20 : mask;
  const alternate = refined ? 6 : 5;
  const hands: [Hand[], Hand[]] = [
    spot.ranges[0].map(({ hand }) => hand),
    spot.ranges[1].map(({ hand }) => hand),
  ];
  // Keep only this job's table alive when the caller discards other jobs.
  const policy = data.slice(start + 5, start + 5 + job.rows);
  return {
    spot,
    root,
    decisions,
    hands,
    iterations,
    ...(refined ? { policyIteration: mask & 0xfffff } : {}),
    averageExponents: [flags & 1 ? alternate : exponent, flags & 2 ? alternate : exponent],
    ev: [half + value, half - value],
    floorEV: [half - b, half - a],
    exploitability: (a + b) / 2,
    strategy: (node) =>
      hands[node.player].map((_, i) => {
        const base = columns[node.id] + i * node.actions.length;
        return Array.from(policy.subarray(base, base + node.actions.length));
      }),
  };
}

/** Synchronous, input-ordered batch. One independent river per worker at a time.
 * Each result has the same shape and checkpoint semantics as solveRiverWasm. */
export function solveRiverBatchNative(
  spots: readonly RiverSpot[],
  iterations: number,
  options: NativeOptions,
): RiverResult[] {
  if (
    ('timeBudgetMs' in options && options.timeBudgetMs !== undefined) ||
    ('minIterations' in options && options.minIterations !== undefined)
  )
    throw new RangeError('Use solveRiverAuto for a per-solve timeBudgetMs');
  const {
    binary,
    threads = Math.min(256, availableParallelism(), Math.max(1, spots.length)),
    checkEvery = 25,
    targetExploitability: target,
  } = options;
  const { adaptive, accelerated, refined, tapered, predictive, recencyBudget, exponent, alpha } =
    riverSchedule(options);
  if (!binary) throw new RangeError('Specify a trusted native binary path');
  if (!Number.isSafeInteger(threads) || threads < 1 || threads > 256)
    throw new RangeError('threads must be an integer between 1 and 256');
  if (target !== undefined && (!Number.isFinite(target) || target < 0))
    throw new RangeError('targetExploitability must be finite and nonnegative');
  if (!Number.isSafeInteger(checkEvery) || checkEvery < 1)
    throw new RangeError('checkEvery must be a positive integer');
  if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > 1_000_000)
    throw new RangeError('Iterations must be an integer between 1 and 1000000');
  if (spots.length > 1024) throw new RangeError('Native batch exceeds 1024 boards');
  if (!spots.length) return [];
  let size = 8 + 3 * iterations,
    output = 0,
    nodes = 0;
  const jobs = spots.map((spot) => {
    const job = plan(spot, iterations);
    size += job.input;
    output += job.rows + 5;
    nodes += job.nodes;
    if (output > 2 ** 24 || nodes > 1_000_000)
      throw new RangeError('Split the batch into groups below 128 MiB of results and 1M nodes');
    return job;
  });
  const packet = new Float64Array(size);
  packet.set([
    version,
    spots.length,
    threads,
    Math.min(checkEvery, iterations),
    tapered
      ? 6
      : predictive
        ? 5
        : options.averaging === 'stable'
          ? 4
          : refined
            ? 3
            : accelerated
              ? 2
              : +adaptive,
    recencyBudget,
    target ?? -1,
    iterations,
  ]);
  let cursor = 8;
  // Match V8 powers across native libm implementations and across workers.
  for (let t = 1; t <= iterations; t++) {
    const ratio = t / (t + 1),
      factor = Math.pow(t, alpha);
    packet[cursor++] = Math.pow(ratio, exponent);
    packet[cursor++] = tapered ? Math.pow(ratio, 6) : adaptive ? Math.pow(ratio, 5) : 0;
    packet[cursor++] = factor / (factor + 1);
  }
  for (const job of jobs) cursor = encode(packet, cursor, job);
  if (cursor !== size) throw new Error('Native input length mismatch');
  const raw = execFileSync(resolve(binary), [], {
    input: Buffer.from(packet.buffer),
    maxBuffer: output * 8 + 65536,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (raw.byteLength !== output * 8) throw new Error('Native output length mismatch');
  const data = new Float64Array(raw.buffer, raw.byteOffset, output);
  cursor = 0;
  return jobs.map((job) => {
    const start = cursor;
    cursor += 5 + job.rows;
    return decode(job, data, start, exponent, refined || predictive);
  });
}

export type NativeRiverProfile = {
  iterations: number;
  policyIteration: number;
  ev: [number, number];
  floorEV: [number, number];
  exploitability: number;
  hands: [Hand[], Hand[]];
  decisions: {
    line: string[];
    player: 0 | 1;
    actions: string[];
    rows: number[][];
  }[];
};

/**
 * Launch one new native process for a raw text river game. No parsing or
 * training is cached. Always complete the requested work, even if a host
 * stall makes the result late. Use a trusted local binary from buildNative.
 */
export function solveFreshRiverNative(
  input: Extract<FreshRiverInput, { board: string }>,
  options: { binary: string; iterations?: number },
) {
  const start = performance.now();
  const iterations = options.iterations ?? input.iterations ?? 512;
  if (!options.binary) throw new RangeError('Specify a trusted native binary path');
  if (!Number.isSafeInteger(iterations) || iterations < 2 || iterations > 1_000_000)
    throw new RangeError('Iterations must be an integer between 2 and 1000000');
  if ('addWagers' in input && input.addWagers !== undefined)
    throw new RangeError('Use solveRiverBatchNative for custom wager paths');
  if (input.betSizes.length !== 2) throw new RangeError('Specify two bet menus');
  const menu = (numbers: number[]) => {
    if (!Array.isArray(numbers) || !numbers.every((x) => Number.isFinite(x) && x > 0))
      throw new RangeError('Invalid bet or raise sizes');
    return numbers.length ? numbers.join(',') : '-';
  };
  const args = [
    '--fresh',
    input.board,
    input.oop,
    input.ip,
    String(input.pot),
    String(input.stack),
    menu(input.betSizes[0]),
    menu(input.betSizes[1]),
    menu(input.raiseSizes),
    String(input.maxRaises),
    String(iterations),
  ];
  const result = execFileSync(resolve(options.binary), args, {
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const solution: NativeRiverProfile = JSON.parse(result);
  const opening = solution.decisions[0].rows;
  return { source: 'fresh' as const, solution, opening, elapsedMs: performance.now() - start };
}

export type NativeMenu = {
  betSizes: readonly [readonly number[], readonly number[]];
  raiseSizes: readonly number[];
  maxRaises: number;
};
export type NativeWideSpot = {
  /** Use compact river state (default), the same with 16-bit river regrets and
   * averages ('compact16', about 0.57 of the memory), or every action in float32. */
  storage?: 'compact' | 'compact16' | 'float32';
  board: string;
  oop: string;
  ip: string;
  pot: number;
  stack: number;
  iterations: number;
  budgetMs?: number;
  prediction?: number;
  /** 'damped' halves prediction linearly from steps 65–128. Fixed by default. */
  predictionSchedule?: 'fixed' | 'damped';
  positivePower?: number;
  averagePower?: number;
  retentionRamp?: number;
  openingPrior?: 'balanced' | 'uniform';
  isomorphism?: boolean;
  /** One public path per returned policy. The default requests the root. */
  inspect?: readonly (readonly string[])[];
} & (
  | { lines: readonly (readonly number[])[] }
  | (NativeMenu & { turn?: NativeMenu; river: NativeMenu })
);
export type NativeWideResult = {
  storage: 'compact' | 'compact16' | 'float32';
  sharedRunouts: number;
  strategyBytes: number;
  trackedBytes: number;
  iterations: number;
  ev: [number, number];
  floorEV: [number, number];
  exploitability: number;
  hands: [number, number];
  boards: [number, number, number];
  decisions: [number, number, number];
  threads: number;
  lanes: number;
  setup: number;
  clock: number;
  elapsed: number;
  peakKiB: number;
  policies: { player: 0 | 1; actions: string[]; rows: [string, ...number[]][] }[];
};
/** Full-tree flop/turn solve. Durations are cumulative milliseconds inside
 * the native process. clock = setup + training, elapsed also includes scoring.
 * A soft budget always finishes at least one complete alternating iteration. */
export function solveWideNative(
  c: NativeWideSpot,
  /** memoryMiB: the most the solver may allocate for the tree, 2048 by default. */
  options: { binary: string; threads?: number; memoryMiB?: number },
): NativeWideResult {
  if (
    options.threads !== undefined &&
    (!Number.isSafeInteger(options.threads) || options.threads < 1 || options.threads > 256)
  )
    throw new RangeError('threads must be an integer between 1 and 256');
  const { memoryMiB } = options;
  if (
    memoryMiB !== undefined &&
    (!Number.isSafeInteger(memoryMiB) || memoryMiB < 1 || memoryMiB > 1048576)
  )
    throw new RangeError('memoryMiB must be an integer between 1 and 1048576');
  const board = c.board.trim().split(/\s+/);
  const flop = board.length === 3;
  if (!flop && board.length !== 4) throw new RangeError('Expected a flop or turn');
  const custom = 'lines' in c;
  const prior = c.openingPrior ?? (custom ? 'uniform' : 'balanced');
  // Wide raise menus benefit from a milder forecast. Smaller turn
  // menus use the established discount-only update.
  const linesTurn = custom && !flop;
  const wideRaises = !custom && !flop && c.maxRaises > 0 && c.raiseSizes.length >= 5;
  if (!['uniform', 'balanced'].includes(prior)) throw new RangeError('Invalid opening prior');
  const numeric = (v: number) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || /[eE]/.test(String(v)))
      throw new RangeError('Expected nonnegative decimal');
    return String(v);
  };
  const list = (v: readonly number[]) => v.map(numeric).join(',');
  const request = [
    String(board.length),
    c.board,
    c.oop,
    c.ip,
    ...[
      c.pot,
      c.stack,
      c.iterations,
      c.budgetMs ?? 0,
      options.threads ?? 1,
      Number(c.isomorphism !== false),
      Number(prior === 'balanced'),
      c.prediction ?? (linesTurn ? 0.25 : custom ? 0.35 : flop ? 0.2 : wideRaises ? 0.1 : 0),
      c.positivePower ?? (linesTurn ? 1.2 : custom ? 1.25 : flop || wideRaises ? 1.5 : 1.4),
      c.averagePower ?? (linesTurn ? 4 : 5),
      c.retentionRamp ?? (linesTurn ? 6 : flop ? 16 : wideRaises ? 12 : 32),
    ].map(numeric),
  ];
  if (custom) {
    if (!c.lines.length || 'betSizes' in c)
      throw new RangeError('Use either cumulative lines or street menus');
    request.push(String(c.lines.length), ...c.lines.map(list));
  } else {
    if (flop !== !!c.turn) throw new RangeError('Supply the turn menu only for a flop');
    request.push('0');
    for (const x of c.turn ? [c, c.turn, c.river] : [c, c.river]) {
      request.push(
        list(x.betSizes[0]),
        list(x.betSizes[1]),
        list(x.raiseSizes),
        numeric(x.maxRaises),
      );
    }
  }
  const queries = c.inspect ?? [[]];
  request.push(String(queries.length));
  for (const query of queries) {
    if (query.some((x) => typeof x !== 'string' || !x.trim() || x.includes(',')))
      throw new RangeError('Invalid action');
    request.push(query.join(','));
  }
  if (request.some((x) => typeof x !== 'string' || /[\r\n\0]/.test(x)))
    throw new RangeError('Invalid native wide input');
  const storage = c.storage ?? 'compact';
  if (!['compact', 'compact16', 'float32'].includes(storage)) throw new RangeError('Invalid storage mode');
  const schedule = c.predictionSchedule ?? 'fixed';
  if (schedule !== 'fixed' && schedule !== 'damped')
    throw new RangeError('Invalid prediction schedule');
  const mode = storage === 'compact' ? '--wide' : '--wide-' + storage;
  const args = [mode + (schedule === 'damped' ? '-damped' : '')];
  if (memoryMiB !== undefined) args.push('--memory-mib=' + memoryMiB);
  const text = execFileSync(options.binary, args, {
    // Each update has a short serial part between its parallel regions.
    // Workers that sleep through it pay a wake-up per region, which cost
    // small turn trees up to 40% of their updates at four workers with
    // the earlier 500 spins. Waiting workers now stay busy for a bounded
    // number of spins instead. Respect an explicit libgomp policy.
    env:
      (options.threads ?? 1) > 1 && !process.env.OMP_WAIT_POLICY && !process.env.GOMP_SPINCOUNT
        ? { ...process.env, GOMP_SPINCOUNT: '100000' }
        : process.env,
    input: request.join('\n') + '\n',
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
    stdio: 'pipe',
  });
  const result = JSON.parse(text) as NativeWideResult;
  if (
    !Number.isFinite(result.exploitability) ||
    result.storage !== storage ||
    result.policies.length !== queries.length
  )
    throw new Error('Invalid native response');
  return result;
}
