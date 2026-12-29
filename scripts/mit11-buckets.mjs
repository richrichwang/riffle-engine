// Compare post-solve grouping criteria at the same number of private-hand groups.
// Run from the repository root with node --import tsx scripts/mit11-buckets.mjs
import assert from 'node:assert/strict';
import { cardId } from '../shared/analyzer.ts';
import { Matchups, rangeFromText } from '../research/solver/river.ts';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { minimumEV } from '../research/solver/compression.ts';
import { evaluateArena } from '../research/solver/arena.ts';
import { panel } from './panel.mjs';

const seeds = [173937, 8173938];
const iterations = 500;
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const squared = (x, y) => {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += (x[i] - y[i]) ** 2;
  return s;
};

// Deterministic weighted k-means. Start with a high-mass hand, choose new
// centers by largest weighted residual and break ties by private hand index.
function partition(xs, mass, count) {
  const centers = [xs[mass.indexOf(Math.max(...mass))]];
  const minDist = xs.map(() => Infinity);
  while (centers.length < count) {
    const scores = xs.map((x, i) => {
      minDist[i] = Math.min(minDist[i], squared(x, centers.at(-1)));
      return minDist[i] * mass[i];
    });
    centers.push(xs[scores.indexOf(Math.max(...scores))]);
  }
  let groups = [];
  for (let pass = 0; pass < 40; pass++) {
    const sizes = new Array(count).fill(0);
    const next = xs.map((x) => {
      let best = 0, cost = Infinity;
      for (let j = 0; j < count; j++) {
        const d = squared(x, centers[j]);
        if (d < cost) [best, cost] = [j, d];
      }
      sizes[best]++;
      return best;
    });
    for (let j = 0; j < count; j++) {
      if (sizes[j]) continue;
      // Ensure equal budgets even if several hands have identical features.
      const score = xs.map((x, i) => sizes[next[i]] > 1
        ? mass[i] * squared(x, centers[next[i]]) : -1);
      const i = score.indexOf(Math.max(...score));
      assert(score[i] >= 0);
      sizes[next[i]]--;
      next[i] = j;
      sizes[j]++;
    }
    if (next.every((v, i) => v === groups[i])) break;
    groups = next;
    const weights = new Float64Array(count);
    for (let j = 0; j < count; j++) centers[j] = new Float64Array(xs[0].length);
    for (let i = 0; i < xs.length; i++) {
      const j = groups[i];
      weights[j] += mass[i];
      for (let f = 0; f < xs[i].length; f++) centers[j][f] += mass[i] * xs[i][f];
    }
    for (let j = 0; j < count; j++)
      for (let f = 0; f < centers[j].length; f++) centers[j][f] /= weights[j];
  }
  assert.equal(new Set(groups).size, count);
  return groups;
}

// Two pair tiers, suited/offsuit crossed with ace, non-ace broadway,
// and other hands. These are fixed before the solve for all boards.
function segment([a, b]) {
  const hi = Math.max(a, b) >> 2, lo = Math.min(a, b) >> 2;
  if (hi === lo) return hi >= 8 ? 0 : 1;
  return (a % 4 === b % 4 ? 2 : 5) + (hi === 12 ? 0 : lo >= 8 ? 1 : 2);
}

function features(sol, p, match) {
  const q = 1 - p;
  const opp = Float64Array.from(sol.spot.ranges[q], (r) => r.weight);
  const alive = match.compatible(p, opp);
  const mass = sol.spot.ranges[p].map((r, i) => r.weight * alive[i]);
  assert(mass.every((w) => w > 0));
  const scalar = match.showdown(p, opp).map((x, i) => 0.5 + 0.5 * x / alive[i]);
  const vector = Array.from({ length: 8 }, (_, bucket) => {
    const w = opp.map((x, i) => segment(sol.hands[q][i]) === bucket ? x : 0);
    const legal = match.compatible(p, w);
    return match.showdown(p, w).map((x, i) =>
      legal[i] > 0 ? 0.5 + 0.5 * x / legal[i] : scalar[i]);
  });
  const hands = sol.hands[p];
  const rows = [];
  const sequence = hands.map(() => []);
  // Keep the acting player's realization weights only. The opponent may
  // deviate at *every* branch, even those with zero reach under self-play.
  function visit(node, reach) {
    if (node.kind !== 'decision') return;
    if (node.player !== p) {
      for (const child of node.children) visit(child, reach);
      return;
    }
    const probs = sol.strategy(node);
    const byHand = hands.map((_, i) => Array.from(probs[i], (v) => reach[i] * v));
    rows.push({ node, byHand });
    byHand.forEach((row, i) => sequence[i].push(...row));
    node.children.forEach((child, a) => visit(child, byHand.map((row) => row[a])));
  }
  visit(sol.root, hands.map(() => 1));
  return {
    mass, rows, sequence,
    scalar: Array.from(scalar, (x) => [x]),
    vector: hands.map((_, i) => vector.map((col) => col[i])),
  };
}

// A row has 255 integer probability units. Allocate residuals by largest
// fractional part. Rows are decoded before any comparison or selection.
function packRow(row) {
  const scaled = Array.from(row, (p) => p * 255);
  const bytes = Uint8Array.from(scaled, Math.floor);
  const order = scaled.map((_, i) => i).sort((a, b) =>
    (scaled[b] - bytes[b]) - (scaled[a] - bytes[a]));
  const leftover = 255 - sum(bytes);
  for (let k = 0; k < leftover; k++) bytes[order[k]]++;
  assert.equal(sum(bytes), 255);
  return bytes;
}

function pool(seats, name, count) {
  const table = [], bytes = [];
  for (const seat of seats) {
    const group = partition(seat[name], seat.mass, count);
    const ids = Uint8Array.from(group);
    let byteCount = ids.byteLength;
    for (const { node, byHand } of seat.rows) {
      const sums = Array.from({ length: count }, () => new Float64Array(node.actions.length));
      byHand.forEach((row, i) => {
        const total = sums[group[i]];
        row.forEach((x, a) => { total[a] += seat.mass[i] * x; });
      });
      const averaged = sums.map((xs) => {
        const w = sum(xs);
        const packed = packRow(xs.map((x, a) => w > 0 ? x / w : Number(a === 0)));
        byteCount += packed.byteLength;
        return Float64Array.from(packed, (x) => x / 255);
      });
      table[node.id] = Array.from(ids, (g) => averaged[g]);
    }
    bytes.push(byteCount);
  }
  return { name, groups: [count, count], bytes, strategy: (d) => table[d.id] };
}

function study(seed, c) {
  const board = c.board.split(' ').map(cardId);
  const ranges = [c.oop, c.ip].map((r) => rangeFromText(r, board));
  const sol = solveRiverWasm({
    board, ranges, pot: c.pot, stack: c.stack,
    betSizes: [c.bets, c.bets], raiseSizes: c.raises, maxRaises: c.cap,
  }, iterations, { averaging: 'adaptive' });
  const match = new Matchups(board, sol.hands);
  const seats = [0, 1].map((p) => features(sol, p, match));
  const chosen = [null, null];
  const dense = seats.map((seat) => sum(seat.rows.map(({ node }) =>
    seat.mass.length * node.actions.length * Float64Array.BYTES_PER_ELEMENT)));
  const quantized = sol.decisions.map((d) =>
    Array.from(sol.strategy(d), (row) => Float64Array.from(packRow(row), (x) => x / 255)));
  // Isolate dropping actions from changing the relative frequencies of
  // surviving actions. Keep source ratios everywhere the byte row is positive.
  const pruned = sol.decisions.map((d) => Array.from(sol.strategy(d), (row, i) => {
    const kept = Array.from(row, (x, a) => quantized[d.id][i][a] ? x : 0);
    const mass = sum(kept);
    assert(mass > 0);
    return kept.map((x) => x / mass);
  }));
  for (const count of [16, 32, 64]) {
    const policies = [
      { name: 'source', bytes: dense, strategy: sol.strategy },
      ...['scalar', 'vector', 'sequence'].map((name) => pool(seats, name, count)),
      { name: 'dense8', bytes: dense.map((n) => n / 8), strategy: (d) => quantized[d.id] },
      { name: 'pruneOnly', bytes: dense, strategy: (d) => pruned[d.id] },
    ];
    const { profiles, matrix, hands, deals } = evaluateArena(sol, policies);
    assert(Math.abs(profiles[0].exploitability - sol.exploitability) < 1e-8);
    const measurements = profiles.map(({ name, floorEV, exploitability }, i) => {
      const { ev, edge } = matrix[i][0];
      const pass = ev.map((x, p) => x >= minimumEV(profiles[0].selfEV[p], 0.99)
        && floorEV[p] >= minimumEV(profiles[0].floorEV[p], 0.99));
      assert(Math.abs(edge + matrix[0][i].edge) < 1e-8);
      assert(ev.every((x, p) => floorEV[p] <= x + 1e-8));
      return {
        name, ev, floorEV, exploitability, edge, bytes: policies[i].bytes,
        pass, retain99: pass.every(Boolean),
      };
    });
    // Prefer fewer groups. Break ties by best floor in that seat. Do not use
    // opponents' true hands or observed results to select a policy.
    for (const p of [0, 1]) {
      if (chosen[p]) continue;
      const candidates = [1, 2, 3].filter((i) => measurements[i].pass[p]);
      const best = candidates.sort((a, b) => profiles[b].floorEV[p] - profiles[a].floorEV[p])[0];
      if (best !== undefined || count === 64) {
        const i = best ?? 0;
        chosen[p] = { count: i ? count : null, policy: policies[i], predicted: measurements[i] };
      }
    }
    let guarded;
    if (count === 64) {
      const replay = evaluateArena(sol, [
        policies[0], { name: 'guarded', strategy: (d) => chosen[d.player].policy.strategy(d) },
      ]);
      const { floorEV, exploitability } = replay.profiles[1];
      const { edge, ev } = replay.matrix[1][0];
      const picks = chosen.map(({ count, policy, predicted }, p) => {
        assert(predicted.pass[p]);
        assert(Math.abs(ev[p] - predicted.ev[p]) < 1e-8);
        assert(Math.abs(floorEV[p] - predicted.floorEV[p]) < 1e-8);
        return { name: policy.name, count, bytes: policy.bytes[p] };
      });
      guarded = { picks, ev, floorEV, exploitability, edge };
    }
    console.log(JSON.stringify({
      seed, iterations, name: c.name, board: c.board, count, hands, deals, measurements, guarded,
    }));
  }
}

for (const seed of seeds) {
  for (const c of panel(seed, 4)) study(seed, c);
}
