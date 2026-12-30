import { boardRanker } from './rank19.js';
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

type RiverRows = {
  card: number;
  extras: number[][];
  index: [Uint16Array, Uint16Array];
  stride: [number, number];
  offset: [number, number];
};

// Only retain the original-to-sorted row maps for the exported policy.
// The JS boards and relabelled aliases are unnecessary for training or
// scoring. Keep this closure outside the planner to avoid retaining its
// scratch space or WASM memory after releaseWorkspace().
function deferRivers(turn: Frame, rows: RiverRows[], dest: Uint16Array, remap: Uint16Array) {
  const load = turn.loadRivers!;
  turn.loadRivers = () => {
    load();
    for (const row of rows) {
      const river = child(turn, row.card);
      river.kernelOffset = row.offset;
      river.kernelStride = row.stride;
      river.kernelIndex = row.index;
      for (const suits of row.extras)
        expand(river, child(turn, recolor(row.card, suits)), suits, [], dest, remap);
    }
  };
}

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
  if (street !== 2) {
    const load = to.loadRivers!;
    to.loadRivers = () => {
      from.loadRivers?.();
      load();
      for (const next of from.children)
        expand(next, child(to, recolor(next.board[4], suits)), suits, [], dest, remap);
    };
  }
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
    boards = new Map<Frame, { head: number; length: number }>();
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
  // Stream rank rows directly into linear memory. Keeping a JS Matchups
  // for every physical river as well would duplicate these same tables.
  const positions = [new Uint16Array(52 * 52), new Uint16Array(52 * 52)];
  const ranks = [new Float64Array(width), new Float64Array(width)];
  const owners = [new Uint16Array(width), new Uint16Array(width)];
  const count = [0, 0];
  function privateRows(
    f: Frame,
    p: Seat,
    index: Uint16Array,
    fixed: number[][],
    rank: (a: number, b: number) => number,
  ) {
    const hands = f.hands[p],
      n = index.length;
    const keys = ranks[p],
      owner = owners[p],
      pos = positions[p];
    // Match the stable tie order of Matchups. Eleven low bits hold the
    // original row, leaving an exact integer even for the highest rank.
    for (let k = 0; k < n; k++) {
      const h = hands[index[k]];
      keys[k] = rank(h[0], h[1]) * 2048 + k;
    }
    keys.subarray(0, n).sort();
    // The position map can be reused without clearing it. A private
    // hand that survives the board is either present in this seat's
    // starting range (so we update its slot) or never present.
    for (let k = 0; k < n; k++) {
      const h = hands[index[keys[k] & 2047]];
      pos[byHand(h[0], h[1])] = k + 1;
      owner[k] = k;
    }
    function root(i: number) {
      while (owner[i] !== i) i = owner[i];
      return i;
    }
    for (const perm of fixed)
      for (let k = 0; k < n; k++) {
        const hand = hands[index[keys[k] & 2047]];
        const j = pos[byHand(recolor(hand[0], perm), recolor(hand[1], perm))] - 1;
        const a = root(k),
          b = root(j);
        owner[Math.max(a, b)] = Math.min(a, b);
      }
    let unique = 0;
    const inverse = new Uint16Array(n);
    for (let k = 0; k < n; k++) {
      owner[k] = owner[k] === k ? unique++ : owner[owner[k]];
      inverse[keys[k] & 2047] = owner[k];
    }
    count[p] = unique;
    return inverse;
  }
  let table = new Uint16Array(wasm.memory.buffer);
  let header = new Uint32Array(wasm.memory.buffer);
  function fill(
    record: number,
    f: Frame,
    p: Seat,
    index: [Uint16Array, Uint16Array],
    extra: Deal[],
  ) {
    const size = padded(count[p]),
      hands = f.hands[p],
      n = index[p].length,
      unique = count[p];
    const combos = alloc(12 * unique),
      expanded = n === unique ? combos : alloc(12 * n),
      idx = alloc(n * 2),
      aliases = alloc(n * 2 * extra.length);
    // Grow only the metadata region during setup. Retain no views across
    // growth. Policy views are created once the entire layout is known.
    if (cursor > table.byteLength) {
      const pages = Math.ceil((cursor - table.byteLength) / 65536);
      wasm.memory.grow(pages);
      table = new Uint16Array(wasm.memory.buffer);
      header = new Uint32Array(wasm.memory.buffer);
    }
    const at = (record + 28 * p) / 4;
    header[at] = unique;
    header[at + 1] = size;
    header[at + 2] = offsets[p];
    header[at + 3] = combos;
    header[at + 4] = idx;
    header[at + 5] = n;
    header[at + 6] = expanded;
    header[record / 4 + 14] = extra.length;
    header[record / 4 + 15 + p] = aliases;
    offsets[p] += size;
    const keys = ranks[p],
      other = ranks[1 - p],
      owner = owners[p];
    const twins = positions[1 - p],
      opp = owners[1 - p],
      m = index[1 - p].length;
    let written = 0,
      lo = 0,
      hi = 0;
    for (let k = 0; k < n; k++) {
      const original = keys[k] & 2047,
        strength = keys[k] - original,
        hand = hands[index[p][original]],
        a = hand[0],
        b = hand[1];
      while (lo < m && other[lo] < strength) lo++;
      while (hi < m && other[hi] < strength + 2048) hi++;
      const full = expanded / 2 + k * 6;
      table[full] = a;
      table[full + 1] = b;
      table[full + 2] = owner[k];
      table[expanded / 2 + original * 6 + 3] = k;
      table[full + 4] = lo;
      table[full + 5] = hi;
      if (owner[k] === written) {
        const slot = combos / 2 + 6 * written++;
        const twin = twins[byHand(a, b)];
        table[slot] = a;
        table[slot + 1] = b;
        table[slot + 2] = twin ? opp[twin - 1] : 65535;
        table[slot + 4] = lo;
        table[slot + 5] = hi;
      }
      table[idx / 2 + k] = index[p][original];
      for (let j = 0; j < extra.length; ++j)
        table[aliases / 2 + n * j + k] = extra[j].index[p][original];
    }
  }
  const dest = new Uint16Array(52 * 52),
    remap = new Uint16Array(width);
  const parent: [Uint16Array, Uint16Array] = [new Uint16Array(width), new Uint16Array(width)];
  const survivors: [Uint16Array, Uint16Array] = [parent[0], parent[1]];
  for (const { f: turn } of turns) {
    const fixedTurn = fromFlop
      ? swaps.filter((s) => recolor(turn.board[3], s) === turn.board[3])
      : swaps;
    const rows: RiverRows[] = [];
    const grouped = fixedTurn.length ? chanceGroups(turn.board, turn.hands, fixedTurn) : null;
    turn.orbit = grouped?.orbit;
    const length = grouped ? grouped.groups.length : 48;
    const head = alloc(68 * length);
    boards.set(turn, { head, length });
    const board = [...turn.board, 0];
    function encodeRiver(card: number, index: [Uint16Array, Uint16Array], extra: Deal[]) {
      board[4] = card;
      const rank = boardRanker(board);
      const fixed = compact ? fixedTurn.filter((s) => recolor(card, s) === card) : [];
      const inverse: [Uint16Array, Uint16Array] = [
        privateRows(turn, 0, index[0], fixed, rank),
        privateRows(turn, 1, index[1], fixed, rank),
      ];
      const record = head + 68 * rows.length;
      rows.push({
        card,
        extras: extra.map((deal) => deal.suits),
        index: inverse,
        stride: [padded(count[0]), padded(count[1])],
        offset: [offsets[0], offsets[1]],
      });
      fill(record, turn, 0, index, extra);
      fill(record, turn, 1, index, extra);
    }
    // With no public permutations, preserve all 48 boards including
    // rivers that block an entire range. Reuse the two parent buffers.
    if (grouped) {
      for (const [first, ...extra] of grouped.groups) encodeRiver(first.card, first.index, extra);
    } else {
      for (let c = 0; c < 52; c++) {
        if (turn.board.includes(c)) continue;
        for (const p of seats) {
          let n = 0;
          const hands = turn.hands[p];
          for (let i = 0; i < hands.length; i++) {
            const h = hands[i];
            if (h[0] !== c && h[1] !== c) parent[p][n++] = i;
          }
          survivors[p] = parent[p].subarray(0, n);
        }
        encodeRiver(c, survivors, []);
      }
    }
    deferRivers(turn, rows, dest, remap);
  }
  // Node and policy storage is planned before the final memory growth.
  const populate: ((buffer: ArrayBuffer) => void)[] = [];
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
    const board = boards.get(f)!;
    wasm.prepareAllIns(board.head, board.length, ptr, padded(f.hands[1].length));
  }
  const mine = new Float64Array(buf, data, width),
    theirs = new Float64Array(buf, data + stride * 8, width),
    v = new Float64Array(buf, data + stride * 16, width);
  return {
    representatives: turns.reduce((n, { f }) => n + boards.get(f)!.length, 0),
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
      const board = boards.get(turn)!;
      wasm.batch(
        roots.get(t)!,
        board.head,
        board.length,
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
      for (const { f: turn, extra } of turns) {
        for (const deal of extra)
          expand(turn, child(initial, deal.card), deal.suits, decisions, dest, remap);
      }
    },
  };
}
