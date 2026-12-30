import { wideBase64 } from './wideBytes.js';
import { wideBase64 as smallBase64 } from './wideSmallBytes.js';
import type { Frame, Node, Decision } from './wide.js';
import { chanceGroups, recolor, type Deal } from './symmetry.js';
type Seat = 0 | 1;
const seats = [0, 1] as const;
interface Kernel {
  memory: WebAssembly.Memory;
  base(): number;
  prepareAllIns(boards: number, count: number, matrix: number, columns: number): void;
  allIn(
    matrix: number,
    rows: number,
    columns: number,
    u: number,
    data: number,
    stride: number,
    amount: number,
  ): void;
  batch(
    root: number,
    boards: number,
    count: number,
    player: number,
    mode: number,
    data: number,
    stride: number,
    positive: number,
    discount: number,
    negativeRetention: number,
    prediction: number,
    compact: number,
  ): void;
}
let compiled: WebAssembly.Module | null | undefined;
let smallCompiled: WebAssembly.Module | undefined;
export function hasWideWasm() {
  if (compiled === undefined)
    try {
      compiled = new WebAssembly.Module(Uint8Array.from(atob(wideBase64), (c) => c.charCodeAt(0)));
    } catch {
      compiled = null;
    }
  return !!compiled;
}
const child = (f: Frame, card: number) => f.children.find((c) => c.board.at(-1) === card)!;
const padded = (n: number) => (n + 1) & ~1;
const byHand = (a: number, b: number) => Math.min(a, b) * 52 + Math.max(a, b);

// The turn and river are ordered. A turn swap must also recolor the river
// before mapping that line's policy back into the caller's physical hand order.
function expand(
  from: Frame,
  to: Frame,
  suits: number[],
  decisions: Decision[][],
  dest: Uint16Array,
  remap: Uint16Array,
) {
  const street = from.board.length - 3;
  // A public river aliases a compact sorted block. Relabel only the
  // physical-to-compact hand index, shared by every betting history.
  if (street === 2 && !from.kernelIndex) return;
  if (street === 2) {
    to.kernelOffset = from.kernelOffset;
    to.kernelStride = from.kernelStride;
    to.kernelIndex = [new Uint16Array(to.hands[0].length), new Uint16Array(to.hands[1].length)];
  }
  for (const p of seats) {
    const src = from.hands[p],
      target = to.hands[p];
    for (let i = 0; i < target.length; i++) dest[byHand(target[i][0], target[i][1])] = i;
    for (let i = 0; i < src.length; i++) {
      const hand = src[i];
      remap[i] = dest[byHand(recolor(hand[0], suits), recolor(hand[1], suits))];
    }
    if (street === 2) {
      for (let k = 0; k < src.length; ++k) to.kernelIndex![p][remap[k]] = from.kernelIndex![p][k];
      continue;
    }
    for (const d of decisions[street])
      if (d.player === p) {
        const a = d.actions.length;
        for (let k = 0; k < src.length; ++k)
          for (let j = 0; j < a; ++j)
            d.sums[(to.offset[p] + remap[k]) * a + j] = d.sums[(from.offset[p] + k) * a + j];
      }
  }
  for (const next of from.children)
    expand(next, child(to, recolor(next.board[4], suits)), suits, decisions, dest, remap);
}
function groups(frame: Frame, swaps: number[][]) {
  if (!swaps.length) return frame.children.map((f) => ({ f, extra: [] as Deal[] }));
  const { groups, orbit } = chanceGroups(frame.board, frame.match.hands, swaps);
  frame.orbit = orbit;
  return groups.map(([first, ...extra]) => ({ f: child(frame, first.card), extra }));
}

export function makeWideKernel(
  root: Node,
  initial: Frame,
  swaps: number[][],
  width: number,
  prediction: number,
  compact: boolean,
  smallSums: boolean,
) {
  if (!hasWideWasm() || !compiled) throw new Error('WebAssembly SIMD unavailable');
  const module = smallSums
    ? (smallCompiled ??= new WebAssembly.Module(
        Uint8Array.from(atob(smallBase64), (c) => c.charCodeAt(0)),
      ))
    : compiled;
  const wasm = new WebAssembly.Instance(module).exports as unknown as Kernel;
  const fromFlop = initial.board.length === 3;
  const turns = fromFlop ? groups(initial, swaps) : [{ f: initial, extra: [] as Deal[] }];
  if (fromFlop) initial.groups = turns;
  const decisions: Decision[][] = [[], [], []];
  const roots = new Map<Node, number>(),
    boards = new Map<Frame, number>();
  const offsets = [0, 0],
    stride = padded(width);
  const sums = new Map<Decision, number>();
  let cursor = wasm.base();
  const alloc = (bytes: number) => {
    const start = cursor;
    cursor += Math.ceil(bytes / 16) * 16;
    if (cursor > 2 ** 31 - 1) throw new RangeError('Wide kernel memory limits exceeded');
    return start;
  };
  // Plan before growing so typed views remain live throughout the solve.
  const populate: ((buffer: ArrayBuffer) => void)[] = [];
  // Intersect the symmetry group with the ordered runout's stabilizer.
  // Representatives share a policy. Keep every physical combo in the
  // showdown sweep so that blockers and non-uniform weights are counted.
  const positions = new Uint16Array(52 * 52);
  function privateRows(f: Frame, p: Seat, fixed: number[][]) {
    const sorted = f.match.sorted[p].packed;
    const n = sorted.length;
    const inverse = new Uint16Array(n);
    const owner = new Uint16Array(n);
    for (let k = 0; k < n; k++) {
      inverse[sorted[k] >>> 12] = k;
      owner[k] = k;
    }
    if (!fixed.length) return { inverse, owner, count: n };
    for (let k = 0; k < n; k++) {
      const hand = f.hands[p][sorted[k] >>> 12];
      positions[byHand(hand[0], hand[1])] = k;
    }
    function root(i: number) {
      while (owner[i] !== i) i = owner[i];
      return i;
    }
    for (const perm of fixed)
      for (let k = 0; k < n; k++) {
        const hand = f.hands[p][sorted[k] >>> 12];
        const j = positions[byHand(recolor(hand[0], perm), recolor(hand[1], perm))];
        const a = root(k),
          b = root(j);
        owner[Math.max(a, b)] = Math.min(a, b);
      }
    let count = 0;
    for (let k = 0; k < n; k++) {
      owner[k] = owner[k] === k ? count++ : owner[owner[k]];
      inverse[sorted[k] >>> 12] = owner[k];
    }
    return { inverse, owner, count };
  }
  for (const { f: turn } of turns) {
    const fixedTurn = fromFlop
      ? swaps.filter((s) => recolor(turn.board[3], s) === turn.board[3])
      : swaps;
    const list = (turn.groups = groups(turn, fixedTurn));
    const head = alloc(68 * list.length);
    boards.set(turn, head);
    list.forEach(({ f, extra }, i) => {
      const record = head + 68 * i,
        match = f.match;
      f.kernelOffset = [offsets[0], offsets[1]];
      const fixed = compact ? fixedTurn.filter((s) => recolor(f.board[4], s) === f.board[4]) : [];
      const slices = seats.map((p) => privateRows(f, p, fixed));
      f.kernelIndex = [slices[0].inverse, slices[1].inverse];
      f.kernelStride = [padded(slices[0].count), padded(slices[1].count)];
      for (const p of seats) {
        const { packed, weakerEnd, strongerStart } = match.sorted[p];
        const { owner, count } = slices[p];
        const n = packed.length,
          off = offsets[p],
          size = f.kernelStride[p];
        offsets[p] += size;
        const combos = alloc(12 * count),
          expanded = n === count ? combos : alloc(12 * n),
          idx = alloc(n * 2),
          aliases = alloc(n * 2 * extra.length);
        populate.push((buf) => {
          new Uint32Array(buf, record + 28 * p, 7).set([
            count,
            size,
            off,
            combos,
            idx,
            n,
            expanded,
          ]);
          new Uint32Array(buf, record + 56, 3)[0] = extra.length;
          new Uint32Array(buf, record + 60, 2)[p] = aliases;
          const rows = new Uint16Array(buf, combos, count * 6),
            full = new Uint16Array(buf, expanded, n * 6),
            parent = new Uint16Array(buf, idx, n);
          const copies = new Uint16Array(buf, aliases, n * extra.length);
          let written = 0;
          for (let k = 0; k < n; k++) {
            const h = packed[k],
              original = h >>> 12,
              twin = match.same[p][original];
            const a = (h >>> 6) & 63,
              b = h & 63;
            full[k * 6] = a;
            full[k * 6 + 1] = b;
            full[k * 6 + 2] = owner[k];
            full[original * 6 + 3] = k;
            full[k * 6 + 4] = weakerEnd[k];
            full[k * 6 + 5] = strongerStart[k];
            if (owner[k] === written) {
              const slot = 6 * written++;
              rows[slot] = a;
              rows[slot + 1] = b;
              rows[slot + 2] = twin < 0 ? 65535 : slices[1 - p].inverse[twin];
              rows[slot + 4] = weakerEnd[k];
              rows[slot + 5] = strongerStart[k];
            }
            parent[k] = f.index[p][original];
            for (let j = 0; j < extra.length; ++j) copies[n * j + k] = extra[j].index[p][original];
          }
        });
      }
    });
  }
  let scratch = 0,
    sumBytes = 0;
  function encode(t: Node, ptr: number, depth: number) {
    while (t.kind === 'decision' && t.children.length === 1) t = t.children[0];
    if (t.kind === 'chance') throw new Error('Unexpected chance after river');
    if (t.kind !== 'decision') {
      const actor = t.kind === 'fold' ? t.folder : 2,
        amount = t.kind === 'fold' ? t.loss : t.amount;
      populate.push((buf) => {
        new Uint32Array(buf, ptr, 1)[0] = actor;
        new Float64Array(buf, ptr + 24, 1)[0] = amount;
      });
      return;
    }
    const { player, children } = t,
      a = children.length,
      bytes = offsets[player] * a * 4;
    const next = alloc(32 * a),
      regret = alloc(bytes),
      sum = alloc(smallSums ? bytes / 2 : bytes),
      forecast = prediction && !compact ? alloc(bytes) : 0;
    sums.set(t, sum);
    sumBytes += bytes;
    populate.push((buf) =>
      new Uint32Array(buf, ptr, 6).set([player, a, next, regret, sum, forecast]),
    );
    const layer = depth + 1 + 2 * a;
    scratch = Math.max(scratch, layer);
    children.forEach((node, i) => encode(node, next + i * 32, layer));
  }
  function visit(t: Node, street: number) {
    if (street === 2) {
      const ptr = alloc(32);
      roots.set(t, ptr);
      encode(t, ptr, 0);
    } else if (t.kind === 'chance') visit(t.next, street + 1);
    else if (t.kind === 'decision') {
      if (t.children.length > 1) decisions[street].push(t);
      t.children.forEach((c) => visit(c, street));
    }
  }
  visit(root, initial.board.length - 3);
  const data = alloc((6 + scratch) * stride * 8);
  // Avoid quadratic setup on broad ranges or when there are few all-ins.
  // Only enable on packed flops so older trajectories remain reproducible.
  let terminals = 0;
  for (const t of roots.keys()) if (t.kind === 'showdown') terminals++;
  const matrices = new Map<Frame, number>();
  const matrixBytes = turns.reduce(
    (total, { f }) => total + f.hands[0].length * padded(f.hands[1].length) * 4,
    0,
  );
  if (
    compact &&
    prediction &&
    fromFlop &&
    terminals >= 8 &&
    matrixBytes <= 8 * 1024 ** 2 &&
    cursor + matrixBytes + turns.length * 16 < 2 ** 31
  ) {
    for (const { f } of turns)
      matrices.set(f, alloc(f.hands[0].length * padded(f.hands[1].length) * 4));
  }
  const grow = Math.ceil((cursor - wasm.memory.buffer.byteLength) / 65536);
  if (grow > 0) wasm.memory.grow(grow);
  const buf = wasm.memory.buffer;
  for (const fill of populate) fill(buf);
  for (const [f, ptr] of matrices) {
    wasm.prepareAllIns(boards.get(f)!, f.groups!.length, ptr, padded(f.hands[1].length));
  }
  const mine = new Float64Array(buf, data, width),
    theirs = new Float64Array(buf, data + stride * 8, width),
    v = new Float64Array(buf, data + stride * 16, width);
  return {
    representatives: turns.reduce((n, { f }) => n + f.groups!.length, 0),
    bytes: buf.byteLength,
    sumBytes,
    holds: (d: Decision) => sums.has(d),
    run(
      t: Node,
      turn: Frame,
      p: Seat,
      own: Float64Array,
      other: Float64Array,
      out: Float64Array,
      mode: 'train' | 'average' | 'best',
    ) {
      if (t.kind === 'showdown' && matrices.size) {
        // A padded lane has zero coefficient. Clear it since the shared
        // scratch slice may still hold data from a different turn.
        theirs.set(other);
        if (other.length < width) theirs[other.length] = 0;
        wasm.allIn(
          matrices.get(turn)!,
          turn.hands[0].length,
          padded(turn.hands[1].length),
          p,
          data,
          stride,
          t.amount,
        );
        out.set(v);
        return;
      }
      if (mode === 'train') mine.set(own);
      theirs.set(other);
      wasm.batch(
        roots.get(t)!,
        boards.get(turn)!,
        turn.groups!.length,
        p,
        mode === 'train' ? 0 : mode === 'average' ? 1 : 2,
        data,
        stride,
        turn.positive,
        turn.discount,
        turn.negative,
        prediction,
        fromFlop && prediction && compact && turn.visits === 1 ? 2 : compact ? 1 : 0,
      );
      out.set(v);
    },
    finish() {
      // Frozen training memory belongs only to this result. No new solve
      // reuses it. Long-lived callers can explicitly releaseWorkspace().
      for (const [d, addr] of sums) {
        const cells = offsets[d.player] * d.children.length;
        if (smallSums) d.short = new Uint16Array(buf, addr, cells);
        else d.sums = new Float32Array(buf, addr, cells);
        d.inWorkspace = true;
      }
      const dest = new Uint16Array(52 * 52),
        remap = new Uint16Array(width);
      for (const { f: turn, extra } of turns) {
        for (const { f, extra: other } of turn.groups!)
          for (const deal of other)
            expand(f, child(turn, deal.card), deal.suits, decisions, dest, remap);
        for (const deal of extra)
          expand(turn, child(initial, deal.card), deal.suits, decisions, dest, remap);
      }
    },
  };
}
