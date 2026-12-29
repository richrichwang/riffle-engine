import { evaluateArena, type ArenaPolicy } from './arena.js';
import { minimumEV } from './compression.js';
import {
  buildTree,
  Matchups,
  validateSpot,
  type RiverSpot,
  type Solution,
  type TreeNode,
} from './river.js';

const seats = [0, 1] as const;
type Seat = (typeof seats)[number];

// Bind the payload to the actual hand order, range weights and action tree.
// Supplying a spot instead of parsing a game from the payload also prevents
// a malformed file from controlling the cost of constructing a betting tree.
function header(s: RiverSpot) {
  const weights = [...new Set(s.ranges.flatMap((r) => r.map((h) => h.weight)))];
  const lookup = new Map(weights.map((w, i) => [w, i]));
  const spec = new TextEncoder().encode(
    'RFP1' +
      JSON.stringify([
        s.board,
        s.pot,
        s.stack,
        s.betSizes,
        s.raiseSizes,
        s.maxRaises,
        s.addWagers?.map((w) => [w.line, w.total]) ?? [],
        weights,
        s.ranges.map((r) => r.length),
      ]),
  );
  // Twelve bits identify an ordered hand. The remaining four encode
  // up to 16 distinct range weights, with a wider fallback for arbitrary mixes.
  const stride = weights.length <= 16 ? 2 : 4;
  const rows = new Uint8Array(stride * (s.ranges[0].length + s.ranges[1].length));
  const view = new DataView(rows.buffer);
  let pos = 0;
  for (const range of s.ranges)
    for (const {
      hand: [a, b],
      weight,
    } of range) {
      const word = (lookup.get(weight)! << 12) | (52 * a + b);
      if (stride === 2) view.setUint16(pos, word, true);
      else view.setUint32(pos, word, true);
      pos += stride;
    }
  return concat([spec, rows]);
}
function concat(parts: Uint8Array[]) {
  const buf = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
  let i = 0;
  for (const p of parts) {
    buf.set(p, i);
    i += p.length;
  }
  return buf;
}
function quantize(row: number[]) {
  const scaled = row.map((v) => v * 255);
  const bytes = Uint8Array.from(scaled, Math.floor);
  const order = row.map((_, i) => i).sort((a, b) => scaled[b] - bytes[b] - (scaled[a] - bytes[a]));
  const left = 255 - bytes.reduce((s, x) => s + x, 0);
  for (let i = 0; i < left; i++) bytes[order[i]]++;
  return bytes;
}

// A hand's vector contains its own probability of reaching and taking each
// action, including branches an opponent could select after deviating.
function vectors(sol: Solution, p: Seat, match: Matchups) {
  const weights = Float64Array.from(sol.spot.ranges[1 - p], (r) => r.weight);
  const legal = match.compatible(p, weights);
  const mass = sol.spot.ranges[p].map(({ weight }, k) => Math.max(0, legal[k] * weight));
  const features = mass.map(() => [] as number[]);
  const paths = new Map<number, number[][]>();
  function walk(d: TreeNode, reach: number[]) {
    if (d.kind !== 'decision') return;
    if (d.player !== p) {
      for (const c of d.children) walk(c, reach);
      return;
    }
    const rows = sol.strategy(d).map((row, i) => Array.from(row, (x) => x * reach[i]));
    paths.set(d.id, rows);
    rows.forEach((row, i) => {
      for (const x of row) features[i].push(x);
    });
    d.children.forEach((c, a) =>
      walk(
        c,
        rows.map((r) => r[a]),
      ),
    );
  }
  walk(
    sol.root,
    mass.map(() => 1),
  );
  return { features, mass, paths };
}

function distance(a: number[], b: number[]) {
  let d = 0;
  for (let i = 0; i < a.length; ++i) d += (a[i] - b[i]) ** 2;
  return d;
}
type Data = ReturnType<typeof vectors>;
// Weighted farthest-first initialization and deterministic Lloyd steps.
// Duplicate or unreachable vectors need no extra codebook entries.
function cluster({ features: xs, mass }: Data, count: number) {
  const centers = [xs[mass.indexOf(Math.max(...mass))]];
  const best = xs.map(() => Infinity);
  while (centers.length < count) {
    let index = -1,
      score = 0;
    for (let i = 0; i < xs.length; i++) {
      best[i] = Math.min(best[i], distance(xs[i], centers.at(-1)!));
      if (mass[i] * best[i] > score) {
        score = mass[i] * best[i];
        index = i;
      }
    }
    if (index < 0) break;
    centers.push(xs[index]);
  }
  const ids = new Uint8Array(xs.length);
  for (let pass = 0; pass < 30; pass++) {
    let changed = false;
    const sums = centers.map(() => xs[0].map(() => 0)),
      weights = centers.map(() => 0);
    for (let i = 0; i < xs.length; i++) {
      let g = 0,
        cost = Infinity;
      for (let j = 0; j < centers.length; j++) {
        const d = distance(centers[j], xs[i]);
        if (d < cost) {
          cost = d;
          g = j;
        }
      }
      if (g !== ids[i]) changed = true;
      ids[i] = g;
      weights[g] += mass[i];
      for (let k = 0; k < xs[i].length; k++) sums[g][k] += xs[i][k] * mass[i];
    }
    if (!changed) break;
    for (let g = 0; g < centers.length; ++g)
      if (weights[g] > 0) centers[g] = sums[g].map((x) => x / weights[g]);
  }
  return { ids, groups: centers.length };
}

// The two-byte seat tag encodes 0 for lossless, 1..256 for clustered and
// 257 for a direct byte table with one independent row per hand.
function encode(sol: Solution, p: Seat, data: Data, count: number) {
  const groups = count > 0 && count <= 256 ? cluster(data, count) : undefined;
  const tag = groups?.groups ?? count;
  const parts = [Uint8Array.of(tag & 255, tag >> 8)];
  if (groups) parts.push(groups.ids);
  for (const d of sol.decisions)
    if (d.player === p) {
      const rows = sol.strategy(d);
      if (!tag) {
        const bytes = new Uint8Array(rows.length * d.actions.length * 8);
        const view = new DataView(bytes.buffer);
        rows.forEach((r, i) =>
          r.forEach((x, a) => view.setFloat64(8 * (i * d.actions.length + a), x, true)),
        );
        parts.push(bytes);
      } else if (!groups) {
        for (const row of rows) parts.push(quantize(Array.from(row)));
      } else {
        const pooled = Array.from({ length: tag }, () => d.actions.map(() => 0));
        data.paths.get(d.id)!.forEach((r, i) => {
          const row = pooled[groups.ids[i]];
          r.forEach((x, a) => {
            row[a] += data.mass[i] * x;
          });
        });
        for (const row of pooled) {
          const total = row.reduce((a, b) => a + b, 0);
          parts.push(quantize(row.map((x, a) => (total > 0 ? x / total : Number(a === 0)))));
        }
      }
    }
  return concat(parts);
}

/** Reconstruct a policy using only its original game definition and packed bytes. */
export function unpackRiverPolicy(spot: RiverSpot, bytes: Uint8Array): ArenaPolicy {
  validateSpot(spot, 1);
  const meta = header(spot);
  const invalid = () => new Error('Invalid packed policy or incompatible river spot');
  if (!(bytes instanceof Uint8Array) || !meta.every((x, i) => bytes[i] === x)) throw invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const { decisions } = buildTree(spot);
  const table: number[][][] = [];
  let pos = meta.length;
  for (const p of seats) {
    if (pos + 2 > bytes.length) throw invalid();
    const tag = view.getUint16(pos, true);
    pos += 2;
    const n = spot.ranges[p].length,
      pooled = tag >= 1 && tag <= 256;
    if (tag > 257 || (pooled && (tag > n || pos + n > bytes.length))) throw invalid();
    const ids = pooled ? bytes.subarray(pos, pos + n) : undefined;
    if (ids) {
      if (ids.some((i) => i >= tag)) throw invalid();
      pos += n;
    }
    for (const d of decisions)
      if (d.player === p) {
        const count = pooled ? tag : n;
        if (pos + count * d.actions.length * (tag ? 1 : 8) > bytes.length) throw invalid();
        const rows = Array.from({ length: count }, () => {
          const row = d.actions.map(() => {
            if (tag) return bytes[pos++] / 255;
            const x = view.getFloat64(pos, true);
            pos += 8;
            return x;
          });
          if (
            row.some((x) => !(x >= 0 && x <= 1)) ||
            Math.abs(row.reduce((s, x) => s + x, 0) - 1) > 1e-9
          )
            throw invalid();
          return row;
        });
        table[d.id] = ids ? Array.from(ids, (g) => rows[g]) : rows;
      }
  }
  if (pos !== bytes.length) throw invalid();
  return { name: 'Packed', strategy: (d) => table[d.id].map((r) => r.slice()) };
}

/** Select each seat independently. A smaller policy is accepted only after its
 * decoded fixed-opponent EV and its exact best-response floor both pass. */
export function packRiverPolicy(sol: Solution, retain = 0.99) {
  minimumEV(1, retain);
  const original = { name: 'Source', strategy: sol.strategy };
  const meta = header(sol.spot),
    match = new Matchups(sol.spot.board, sol.hands);
  const input = seats.map((p) => vectors(sol, p, match));
  const exact = seats.map((p) => encode(sol, p, input[p], 0));
  const chosen = exact.slice();
  function audit(parts: Uint8Array[]) {
    const bytes = concat([meta, ...parts]);
    const replay = evaluateArena(sol, [original, unpackRiverPolicy(sol.spot, bytes)]);
    const [source, packed] = replay.profiles,
      { ev, edge } = replay.matrix[1][0];
    const passed = seats.map(
      (p) =>
        ev[p] >= minimumEV(source.selfEV[p], retain) &&
        packed.floorEV[p] >= minimumEV(source.floorEV[p], retain),
    );
    return {
      bytes,
      ev,
      edge,
      source,
      floorEV: packed.floorEV,
      exploitability: packed.exploitability,
      passed,
    };
  }
  const tested = [false, false];
  for (const count of [4, 8, 16, 32, 64, 128, 256, 257]) {
    const candidate = seats.map((p) => {
      if ((tested[p] && count !== 257) || (count !== 257 && count >= sol.hands[p].length))
        return chosen[p];
      const packed = encode(sol, p, input[p], count);
      return packed.length < chosen[p].length ? packed : chosen[p];
    });
    if (candidate.every((v, i) => v === chosen[i])) continue;
    const { passed } = audit(candidate);
    for (const p of seats)
      if (passed[p] && candidate[p] !== chosen[p]) {
        chosen[p] = candidate[p];
        tested[p] = true;
      }
    if (tested.every(Boolean)) break;
  }
  const result = audit(chosen);
  if (!result.passed.every(Boolean)) throw new Error('Packed strategy failed final replay');
  return {
    ...result,
    headerBytes: meta.length,
    sourceTableBytes: exact[0].length + exact[1].length - 4,
    seats: chosen.map((v) => {
      const tag = v[0] + 256 * v[1];
      return {
        encoding: tag === 0 ? 'float64' : tag === 257 ? 'uint8' : 'clustered',
        groups: tag >= 1 && tag <= 256 ? tag : null,
        bytes: v.length,
      };
    }),
    retain,
  };
}
