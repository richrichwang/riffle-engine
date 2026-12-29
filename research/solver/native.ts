// Node-only subpath. Explicitly build a local executable, then send each batch
// over pipes in one process. No C++ extension ABI, runtime dependency or install hook.
import { execFileSync } from 'node:child_process';
import { linkSync, mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  /** Parallel boards. Defaults to up to eight available threads. */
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
    execFileSync(
      process.env.CXX || 'c++',
      ['-std=c++17', '-O3', '-ffp-contract=off', '-pthread', source, '-o', path],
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
    threads = Math.min(8, availableParallelism()),
    checkEvery = 25,
    targetExploitability: target,
  } = options;
  const { adaptive, accelerated, refined, tapered, predictive, recencyBudget, exponent, alpha } =
    riverSchedule(options);
  if (!binary) throw new RangeError('Specify a trusted native binary path');
  if (!Number.isSafeInteger(threads) || threads < 1 || threads > 64)
    throw new RangeError('threads must be an integer between 1 and 64');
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
