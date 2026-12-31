// Smallest verified playbook search for one seat of a solved river game.
//
// Rule language (unchanged 'riffle-1' schema): a rule is a set of hands and one
// probability row per decision of the seat. Hands in a rule share every row.
//
// The search starts from the full policy and only ever keeps a candidate that
// passes the same per-seat rules as the certificate (certify.ts: judge), using
// the same evaluator and the same numbers a reader gets from the file. It
//   1. pools hands whose own action sequences are identical,
//   2. builds a merge order over those pools (most similar plans first),
//   3. for each rounding grid finds the coarsest passing cut of that order,
//   4. tries more aggressive cuts and repairs them: the opponent's best
//      response is replayed against the full policy and the candidate, the loss
//      is attributed to rules, and the rules that lose most are split or given
//      another decimal digit,
//   5. tries single extra merges of the result.
// The result is the smallest plan FOUND. Nothing here proves a minimum.
import { cardName } from '../../shared/analyzer.js';
import {
  asWritten,
  evaluate,
  handLabel,
  judge,
  points,
  type Game,
  type Seat,
  type Tables,
} from './certify.js';
import type { Playbook } from './playbook.js';
import type { TreeNode } from './river.js';

export type SmallestOptions = {
  /** Wall-clock budget for this seat. The best verified plan so far is returned at the deadline. */
  deadlineMs?: number;
  /** 1: plan similarity only, one grid, no repair. 2 (default): strength-aware order, repair and
   * extra merges. 3: also re-solve the rows of coarser cuts as a game in which the seat cannot
   * tell the hands of a rule apart. */
  round?: number;
  /** Updates per re-solve in round 3. */
  resolveIterations?: number;
};
/** Decimal digits of a rule's rows. FULL keeps unrounded probabilities. */
const FULL = -1;
type Node = {
  hands: number[];
  mass: number;
  /** Mass-weighted sum of own sequence probabilities, one cell per (decision, action). */
  flow: Float64Array;
  equity: number;
  born: number;
  dies: number;
  left?: Node;
  right?: Node;
};
type Candidate = { nodes: Node[]; digits: number[] };

export function smallestPlaybook(game: Game, solved: Tables, p: Seat, options: SmallestOptions = {}) {
  const started = performance.now();
  // Work from the policy exactly as the baseline files will state it.
  const full = asWritten(game, solved);
  const { deadlineMs = 20_000, round = 2, resolveIterations = 300 } = options;
  const expired = () => performance.now() - started > deadlineMs;
  const q: Seat = p === 0 ? 1 : 0;
  const { spot, match, weights, mass: deals } = game;
  const own = game.own[p];
  const hands = game.hands[p];
  const n = hands.length;
  const offset: number[] = [];
  let dim = 0;
  for (const d of own) {
    offset.push(dim);
    dim += d.actions.length;
  }
  const position = new Map(own.map((d, k) => [d.id, k]));
  // Parent sequence of each own decision, and the chips at risk after each action.
  const parent = new Int32Array(own.length).fill(-1);
  const stake = new Float64Array(dim);
  (function visit(node: TreeNode, last: number, committed: number, owed: number) {
    if (node.kind !== 'decision') return;
    const sized = (action: string) => Number(action.split(' ').at(-1));
    if (node.player !== p) {
      node.children.forEach((child, a) => {
        const amount = sized(node.actions[a]);
        visit(child, last, committed, Number.isFinite(amount) ? amount : owed);
      });
      return;
    }
    const k = position.get(node.id)!;
    parent[k] = last;
    node.children.forEach((child, a) => {
      const amount = sized(node.actions[a]);
      const paid = Number.isFinite(amount) ? amount : node.actions[a] === 'call' ? owed : committed;
      stake[offset[k] + a] = 1 + (2 * paid) / spot.pot;
      visit(child, offset[k] + a, paid, owed);
    });
  })(game.root, -1, 0, 0);

  const base = evaluate(game, p, full, full);
  const baseline = { value: base.value!, floor: base.floor };
  // Per-hand deal mass and showdown equity against the opposing range.
  const facing = match.compatible(p, weights[q]);
  const edge = match.showdown(p, weights[q]);
  const alive: number[] = [];
  for (let i = 0; i < n; i++) if (game.alive[p][i]) alive.push(i);
  const handMass = (i: number) => (weights[p][i] * facing[i]) / deals;
  const handEquity = (i: number) => (facing[i] > 0 ? 0.5 * (1 + edge[i] / facing[i]) : 0.5);
  // Own sequence probabilities of each hand.
  const flows = alive.map(() => new Float64Array(dim));
  (function visit(node: TreeNode, reach: Float64Array) {
    if (node.kind !== 'decision') return;
    if (node.player !== p) {
      for (const child of node.children) visit(child, reach);
      return;
    }
    const k = position.get(node.id)!,
      A = node.actions.length,
      t = full[node.id]!;
    node.children.forEach((child, a) => {
      const next = new Float64Array(alive.length);
      for (let x = 0; x < alive.length; x++) {
        next[x] = reach[x] * t[alive[x] * A + a];
        flows[x][offset[k] + a] = next[x];
      }
      visit(child, next);
    });
  })(game.root, new Float64Array(alive.length).fill(1));

  // 1. Pool hands with identical plans. This loses nothing.
  const pools = new Map<string, Node>();
  alive.forEach((i, x) => {
    const key = Array.from(flows[x], (v) => Math.round(v * 1e9)).join(',');
    let node = pools.get(key);
    if (!node) {
      node = { hands: [], mass: 0, flow: new Float64Array(dim), equity: 0, born: 0, dies: Infinity };
      pools.set(key, node);
    }
    const m = handMass(i);
    node.hands.push(i);
    node.mass += m;
    node.equity += m * handEquity(i);
    for (let s = 0; s < dim; s++) node.flow[s] += m * flows[x][s];
  });
  const leaves = [...pools.values()];

  // 2. Merge order. The cost of joining two pools is the mass that must move
  // between action sequences, times how differently the opponent sees the two
  // pools at showdown. Identical plans cost nothing whatever their strength.
  const blocker = 0.02;
  function cost(a: Node, b: Node) {
    let moved = 0;
    for (let s = 0; s < dim; s++)
      moved += stake[s] * Math.abs(a.flow[s] / a.mass - b.flow[s] / b.mass);
    const gap = round === 1 ? 1 : blocker + Math.abs(a.equity / a.mass - b.equity / b.mass);
    return ((a.mass * b.mass) / (a.mass + b.mass)) * moved * gap;
  }
  const join = (a: Node, b: Node, step: number): Node => {
    const flow = new Float64Array(dim);
    for (let s = 0; s < dim; s++) flow[s] = a.flow[s] + b.flow[s];
    a.dies = b.dies = step + 1;
    return {
      hands: [...a.hands, ...b.hands],
      mass: a.mass + b.mass,
      flow,
      equity: a.equity + b.equity,
      born: step + 1,
      dies: Infinity,
      left: a,
      right: b,
    };
  };
  const all: Node[] = leaves.slice();
  {
    const L = leaves.length;
    const active: (Node | null)[] = leaves.slice();
    const D = new Float64Array(L * L).fill(Infinity);
    const near = new Int32Array(L).fill(-1);
    const rescan = (i: number) => {
      let best = -1;
      for (let j = 0; j < L; j++)
        if (j !== i && active[j] && (best < 0 || D[i * L + j] < D[i * L + best])) best = j;
      near[i] = best;
    };
    for (let i = 0; i < L; i++)
      for (let j = 0; j < i; j++) D[i * L + j] = D[j * L + i] = cost(leaves[i], leaves[j]);
    for (let i = 0; i < L; i++) rescan(i);
    for (let step = 0; step < L - 1; step++) {
      let i = -1;
      for (let k = 0; k < L; k++)
        if (active[k] && near[k] >= 0 && (i < 0 || D[k * L + near[k]] < D[i * L + near[i]])) i = k;
      const j = near[i];
      const merged = join(active[i]!, active[j]!, step);
      all.push(merged);
      active[i] = merged;
      active[j] = null;
      for (let k = 0; k < L; k++) {
        if (k === i || !active[k]) continue;
        D[i * L + k] = D[k * L + i] = cost(merged, active[k]!);
      }
      rescan(i);
      for (let k = 0; k < L; k++) {
        if (k === i || !active[k]) continue;
        if (near[k] === i || near[k] === j) rescan(k);
        else if (D[k * L + i] < D[k * L + near[k]]) near[k] = i;
      }
    }
  }
  /** The partition with `count` rules along the merge order. */
  const cut = (count: number) => {
    const t = leaves.length - Math.max(1, Math.min(leaves.length, count));
    return all.filter((node) => node.born <= t && t < node.dies);
  };

  // Rows of a rule: pooled conditional frequencies, rounded by largest remainder.
  function rowsOf(node: Node, digits: number) {
    return own.map((d, k) => {
      const A = d.actions.length;
      let total = 0;
      for (let a = 0; a < A; a++) total += node.flow[offset[k] + a];
      // Never reached by these hands: any row will do, so take the shortest.
      if (!(total > 1e-14 * node.mass)) return d.actions.map((_, a) => Number(a === 0));
      const exact = d.actions.map((_, a) => node.flow[offset[k] + a] / total);
      if (digits === FULL) return exact;
      const scale = 10 ** digits;
      const out = exact.map((v) => Math.floor(v * scale));
      const order = exact
        .map((v, a) => ({ a, rem: v * scale - out[a] }))
        .sort((x, y) => y.rem - x.rem || x.a - y.a);
      let extra = scale - out.reduce((s, v) => s + v, 0);
      for (let j = 0; extra > 0; j++, extra--) out[order[j % A].a]++;
      // Stored as the probability a reader recovers: integer / 10^digits.
      return out.map((v) => v / scale);
    });
  }
  /** Sequence probabilities implied by rounded rows, per unit of mass. */
  function impliedFlow(rows: number[][]) {
    const out = new Float64Array(dim);
    own.forEach((d, k) => {
      const reach = parent[k] < 0 ? 1 : out[parent[k]];
      d.actions.forEach((_, a) => (out[offset[k] + a] = reach * rows[k][a]));
    });
    return out;
  }
  const header = {
    format: 'riffle-1' as const,
    board: spot.board.map(cardName),
    seat: p,
    pot: spot.pot,
    stack: spot.stack,
  };
  const decisions = points(game, p);
  const labels = hands.map(handLabel);
  function bookOf(c: Candidate, rows: number[][][]): Playbook {
    const uniform = c.digits.every((d) => d === c.digits[0]) && c.digits[0] !== FULL;
    const build = (denominator: number): Playbook => {
      const seen = new Map<string, number>();
      const rules: Playbook['rules'] = [];
      c.nodes.forEach((node, g) => {
        const scaled = denominator
          ? rows[g].map((row) => row.map((v) => Math.round(v * denominator)))
          : rows[g];
        const key = JSON.stringify(scaled);
        if (!seen.has(key)) {
          seen.set(key, rules.length);
          rules.push({ hands: [], rows: scaled });
        }
        rules[seen.get(key)!].hands.push(...node.hands.map((i) => labels[i]));
      });
      return { ...header, denominator, decisions, rules };
    };
    const decimal = build(0);
    if (!uniform) return decimal;
    const integer = build(10 ** c.digits[0]);
    return JSON.stringify(integer).length <= JSON.stringify(decimal).length ? integer : decimal;
  }
  function tablesOf(c: Candidate, rows: number[][][]): Tables {
    const tables: Tables = [];
    own.forEach((d, k) => {
      const A = d.actions.length;
      const t = new Float64Array(n * A);
      for (let i = 0; i < n; i++) t[i * A] = 1;
      c.nodes.forEach((node, g) => {
        for (const i of node.hands) t.set(rows[g][k], i * A);
      });
      tables[d.id] = t;
    });
    return tables;
  }
  let evaluations = 0;
  const trace: { rules: number; digits: string; bytes: number; floorDrop: number; valueLoss: number; pass: boolean; step: string }[] = [];
  function score(c: Candidate, step: string) {
    evaluations++;
    const rows = c.nodes.map((node, g) => rowsOf(node, c.digits[g]));
    const tables = tablesOf(c, rows);
    const result = evaluate(game, p, tables, full);
    const verdict = judge(baseline, { value: result.value!, floor: result.floor }, spot.pot);
    const book = bookOf(c, rows);
    const bytes = JSON.stringify(book).length;
    const pass = verdict.valueOK && verdict.floorOK && verdict.absoluteOK;
    const levels = [...new Set(c.digits)].sort().map((d) => (d === FULL ? 'full' : d)).join('/');
    trace.push({
      rules: book.rules.length,
      digits: levels,
      bytes,
      floorDrop: verdict.floorDrop,
      valueLoss: baseline.value - result.value!,
      pass,
      step,
    });
    return { c, rows, tables, book, bytes, pass, verdict, value: result.value!, floor: result.floor, response: result.response };
  }
  type Scored = ReturnType<typeof score>;
  const uniform = (nodes: Node[], digits: number): Candidate => ({
    nodes,
    digits: nodes.map(() => digits),
  });

  /** Seat p's unnormalized value for each of its hands against a fixed opponent. */
  function handValues(mine: Tables, theirs: Tables) {
    const m = game.hands[q].length;
    function visit(node: TreeNode, reach: Float64Array): Float64Array {
      if (node.kind !== 'decision') {
        const v = node.kind === 'showdown' ? match.showdown(p, reach) : match.compatible(p, reach);
        const factor = node.kind === 'showdown' ? node.amount : node.folder === p ? -node.loss : node.loss;
        for (let i = 0; i < n; i++) v[i] *= factor;
        return v;
      }
      const A = node.actions.length;
      const out = new Float64Array(n);
      if (node.player === p) {
        const t = mine[node.id]!;
        node.children.forEach((child, a) => {
          const v = visit(child, reach);
          for (let i = 0; i < n; i++) out[i] += t[i * A + a] * v[i];
        });
        return out;
      }
      const t = theirs[node.id]!;
      node.children.forEach((child, a) => {
        const next = new Float64Array(m);
        for (let j = 0; j < m; j++) next[j] = reach[j] * t[j * A + a];
        const v = visit(child, next);
        for (let i = 0; i < n; i++) out[i] += v[i];
      });
      return out;
    }
    return visit(game.root, weights[q]);
  }
  /** Chips per deal that each hand loses when the opponent plays `reply`. Sums to
   * at least the fall in value against that reply. */
  function losses(s: Scored, reply: Tables) {
    const before = handValues(full, reply),
      after = handValues(s.tables, reply);
    const out = new Float64Array(n);
    for (const i of alive) out[i] = (weights[p][i] * (before[i] - after[i])) / deals;
    return out;
  }

  // 3. Coarsest passing cut for each rounding grid.
  let best: Scored | undefined;
  const keep = (s: Scored) => {
    if (s.pass && (!best || s.bytes < best.bytes)) best = s;
    return s.pass;
  };
  const grids = round === 1 ? [2] : [0, 1, 2, 3];
  const coarsest: { digits: number; count: number }[] = [];
  for (const digits of grids) {
    if (expired()) break;
    if (!keep(score(uniform(cut(leaves.length), digits), 'grid'))) continue;
    let lo = 1,
      hi = leaves.length; // hi passes
    while (lo < hi && !expired()) {
      const mid = (lo + hi) >> 1;
      if (keep(score(uniform(cut(mid), digits), 'cut'))) hi = mid;
      else lo = mid + 1;
    }
    coarsest.push({ digits, count: hi });
  }
  if (!best && !expired()) keep(score(uniform(cut(leaves.length), FULL), 'unrounded pools'));

  // 4. Aggressive cuts, repaired where the best response gains most.
  function repair(start: Candidate, label: string) {
    let c = start;
    for (let iteration = 0; iteration < 24 && !expired(); iteration++) {
      const s = score(c, label);
      if (s.pass) return keep(s);
      if (best && s.bytes >= best.bytes) return false;
      // Explain the failure with the reply that causes it.
      const floorFails = !s.verdict.floorOK || !s.verdict.absoluteOK;
      const loss = losses(s, floorFails ? s.response : full);
      const perRule = c.nodes.map((node) => node.hands.reduce((sum, i) => sum + loss[i], 0));
      const order = perRule.map((v, g) => g).sort((a, b) => perRule[b] - perRule[a]);
      const total = perRule.reduce((sum, v) => sum + Math.max(0, v), 0);
      const nodes: Node[] = [],
        digits: number[] = [];
      const chosen = new Set<number>();
      let covered = 0;
      for (const g of order) {
        if (perRule[g] <= 0 || covered >= 0.6 * total || chosen.size >= Math.max(1, c.nodes.length >> 2)) break;
        chosen.add(g);
        covered += perRule[g];
      }
      let changed = false;
      c.nodes.forEach((node, g) => {
        if (!chosen.has(g)) {
          nodes.push(node);
          digits.push(c.digits[g]);
          return;
        }
        // Which hurts more here: pooling different plans, or rounding the pooled plan?
        const implied = impliedFlow(s.rows[g]);
        let rounding = 0,
          pooling = 0;
        for (let k = 0; k < dim; k++) rounding += stake[k] * Math.abs(node.flow[k] - node.mass * implied[k]);
        if (node.left && node.right)
          for (const child of [node.left, node.right])
            for (let k = 0; k < dim; k++)
              pooling += stake[k] * Math.abs(child.flow[k] - (child.mass / node.mass) * node.flow[k]);
        const finer = c.digits[g] === FULL ? FULL : c.digits[g] >= 3 ? FULL : c.digits[g] + 1;
        if (node.left && node.right && (pooling >= rounding || finer === c.digits[g])) {
          nodes.push(node.left, node.right);
          digits.push(c.digits[g], c.digits[g]);
          changed = true;
        } else if (finer !== c.digits[g]) {
          nodes.push(node);
          digits.push(finer);
          changed = true;
        } else {
          nodes.push(node);
          digits.push(c.digits[g]);
        }
      });
      if (!changed) return false;
      c = { nodes, digits };
    }
    return false;
  }
  if (round >= 2 && best) {
    for (const { digits, count } of coarsest) {
      for (const share of [0.4, 0.6, 0.8]) {
        if (expired()) break;
        const target = Math.max(1, Math.floor(count * share));
        if (target < count) repair(uniform(cut(target), digits), 'repair');
      }
      if (digits > 1 && !expired()) repair(uniform(cut(count), digits - 1), 'repair grid');
    }
  }

  // 4b. Round 3. Pooled averages are not the best rows a coarse partition can
  // have. Treat the partition as an abstraction: the seat sees only its rule,
  // the opponent still sees its exact hand and showdowns use the real cards.
  // Discounted regret minimization on that game gives rows chosen for the
  // partition; the result is then rounded and judged like any other candidate.
  function resolve(nodes: Node[]): Node[] {
    const G = nodes.length,
      m = game.hands[q].length;
    const ruleOf = new Int32Array(n).fill(-1);
    nodes.forEach((node, g) => node.hands.forEach((i) => (ruleOf[i] = g)));
    const mine = own.map((d) => ({
      regret: new Float64Array(G * d.actions.length),
      sum: new Float64Array(G * d.actions.length),
      now: new Float64Array(G * d.actions.length),
    }));
    const theirs = new Map(
      game.own[q].map((d) => [
        d.id,
        { regret: new Float64Array(m * d.actions.length), now: new Float64Array(m * d.actions.length) },
      ]),
    );
    const match = (regret: Float64Array, now: Float64Array, A: number) => {
      for (let base = 0; base < regret.length; base += A) {
        let total = 0;
        for (let a = 0; a < A; a++) total += Math.max(regret[base + a], 0);
        for (let a = 0; a < A; a++) now[base + a] = total > 0 ? Math.max(regret[base + a], 0) / total : 1 / A;
      }
    };
    let positive = 1,
      averaging = 1;
    const discount = (regret: Float64Array) => {
      for (let x = 0; x < regret.length; x++) regret[x] *= regret[x] > 0 ? positive : 0.5;
    };
    /** Update the seat. Returns each hand's counterfactual value. */
    function seatWalk(node: TreeNode, reachOpp: Float64Array, reachRule: Float64Array): Float64Array {
      if (node.kind !== 'decision') {
        const v = node.kind === 'showdown' ? game.match.showdown(p, reachOpp) : game.match.compatible(p, reachOpp);
        const factor = node.kind === 'showdown' ? node.amount : node.folder === p ? -node.loss : node.loss;
        for (let i = 0; i < n; i++) v[i] *= factor;
        return v;
      }
      const A = node.actions.length;
      const out = new Float64Array(n);
      if (node.player === q) {
        const { now } = theirs.get(node.id)!;
        node.children.forEach((child, a) => {
          const next = new Float64Array(m);
          for (let j = 0; j < m; j++) next[j] = reachOpp[j] * now[j * A + a];
          const v = seatWalk(child, next, reachRule);
          for (let i = 0; i < n; i++) out[i] += v[i];
        });
        return out;
      }
      const table = mine[position.get(node.id)!];
      match(table.regret, table.now, A);
      const values = node.children.map((child, a) => {
        const next = new Float64Array(G);
        for (let g = 0; g < G; g++) next[g] = reachRule[g] * table.now[g * A + a];
        return seatWalk(child, reachOpp, next);
      });
      for (const i of alive) {
        const g = ruleOf[i];
        let v = 0;
        for (let a = 0; a < A; a++) v += table.now[g * A + a] * values[a][i];
        out[i] = v;
        for (let a = 0; a < A; a++) table.regret[g * A + a] += weights[p][i] * (values[a][i] - v);
      }
      discount(table.regret);
      for (let g = 0; g < G; g++)
        for (let a = 0; a < A; a++)
          table.sum[g * A + a] = (table.sum[g * A + a] + reachRule[g] * table.now[g * A + a]) * averaging;
      return out;
    }
    /** Update the opponent against the seat's current rows. */
    function replyWalk(node: TreeNode, reach: Float64Array): Float64Array {
      if (node.kind !== 'decision') {
        const v = node.kind === 'showdown' ? game.match.showdown(q, reach) : game.match.compatible(q, reach);
        const factor = node.kind === 'showdown' ? node.amount : node.folder === q ? -node.loss : node.loss;
        for (let j = 0; j < m; j++) v[j] *= factor;
        return v;
      }
      const A = node.actions.length;
      const out = new Float64Array(m);
      if (node.player === p) {
        const { now } = mine[position.get(node.id)!];
        node.children.forEach((child, a) => {
          const next = new Float64Array(n);
          for (const i of alive) next[i] = reach[i] * now[ruleOf[i] * A + a];
          const v = replyWalk(child, next);
          for (let j = 0; j < m; j++) out[j] += v[j];
        });
        return out;
      }
      const table = theirs.get(node.id)!;
      match(table.regret, table.now, A);
      const values = node.children.map((child) => replyWalk(child, reach));
      for (let j = 0; j < m; j++) {
        let v = 0;
        for (let a = 0; a < A; a++) v += table.now[j * A + a] * values[a][j];
        out[j] = v;
        for (let a = 0; a < A; a++) table.regret[j * A + a] += values[a][j] - v;
      }
      discount(table.regret);
      return out;
    }
    const start = new Float64Array(n);
    for (const i of alive) start[i] = weights[p][i];
    for (let t = 1; t <= resolveIterations && !expired(); t++) {
      const power = Math.pow(t, 1.5);
      positive = power / (power + 1);
      averaging = Math.pow(t / (t + 1), 2);
      seatWalk(game.root, weights[q], new Float64Array(G).fill(1));
      for (const table of mine) {
        // The reply faces the rows this update produced.
        const A = table.now.length / G;
        match(table.regret, table.now, A);
      }
      replyWalk(game.root, start);
    }
    // Average rows, expressed as the sequence probabilities they imply.
    return nodes.map((node, g) => {
      const rows = own.map((d, k) => {
        const A = d.actions.length;
        let total = 0;
        for (let a = 0; a < A; a++) total += mine[k].sum[g * A + a];
        return d.actions.map((_, a) => (total > 0 ? mine[k].sum[g * A + a] / total : Number(a === 0)));
      });
      const implied = impliedFlow(rows);
      const flow = new Float64Array(dim);
      for (let x = 0; x < dim; x++) flow[x] = node.mass * implied[x];
      return { ...node, flow };
    });
  }
  // 5. Single extra merges of the best plan, cheapest first.
  let rejected: Scored | undefined;
  let rejectedPair: [Node, Node] | undefined;
  function polish() {
    if (!best || round < 2) return;
    rejected = undefined;
    rejectedPair = undefined;
    for (let pass = 0; pass < 3 && !expired(); pass++) {
      const current: Scored = best;
      const { nodes, digits } = current.c;
      const pairs: { i: number; j: number; cost: number }[] = [];
      for (let i = 1; i < nodes.length; i++)
        for (let j = 0; j < i; j++) pairs.push({ i, j, cost: cost(nodes[i], nodes[j]) });
      pairs.sort((x, y) => x.cost - y.cost);
      let live: Candidate = { nodes: nodes.slice(), digits: digits.slice() };
      const used = new Set<Node>();
      let improved = false,
        tried = 0;
      for (const { i, j } of pairs) {
        if (expired() || tried >= 4 * nodes.length + 40) break;
        const a = nodes[i],
          b = nodes[j];
        if (used.has(a) || used.has(b)) continue;
        tried++;
        const merged = join({ ...a }, { ...b }, -1);
        const at = live.nodes.indexOf(a);
        const next: Candidate = {
          nodes: live.nodes.filter((x) => x !== a && x !== b),
          digits: live.digits.filter((_, g) => live.nodes[g] !== a && live.nodes[g] !== b),
        };
        next.nodes.push(merged);
        const da = live.digits[at],
          db = live.digits[live.nodes.indexOf(b)];
        next.digits.push(da === FULL || db === FULL ? FULL : Math.max(da, db));
        const s = score(next, 'merge');
        if (s.pass && s.bytes < best!.bytes) {
          best = s;
          live = next;
          used.add(a).add(b);
          improved = true;
        } else if (!s.pass && !rejected) {
          rejected = s;
          rejectedPair = [a, b];
        }
      }
      if (!improved) break;
      // A rejection recorded against an older plan no longer describes the result.
      rejected = undefined;
      rejectedPair = undefined;
    }
  }
  polish();
  // Round 3 runs after the merges above, so it can only add to round 2.
  let resolves = 0;
  if (round >= 3 && best) {
    const before = best.bytes;
    let lo = 1,
      hi = best.c.nodes.length;
    while (lo < hi && !expired()) {
      const mid = (lo + hi) >> 1;
      const nodes = resolve(cut(Math.min(mid, leaves.length)));
      resolves++;
      let passed = false;
      for (const digits of [1, 2, 3]) {
        if (expired()) break;
        if (keep(score(uniform(nodes, digits), 'resolve'))) {
          passed = true;
          break;
        }
      }
      if (passed) hi = mid;
      else lo = mid + 1;
    }
    if (best.bytes < before) polish();
  }
  // The next coarser cut explains the result when no single merge was tried.
  if (best && !rejected && !expired()) {
    const fewer = best.c.nodes.length - 1;
    if (round < 3 && fewer >= 1 && best.c.nodes.every((node) => all.includes(node))) {
      const s = score(uniform(cut(fewer), Math.max(...best.c.digits.map((d) => (d === FULL ? 3 : d)))), 'next cut');
      if (!s.pass) rejected = s;
    }
  }

  const fullRules = alive.length;
  // No file in this schema can be shorter than one rule that lists every
  // reachable hand with one-character weights. A plan of exactly that size is a
  // proven minimum; anything larger is only the smallest found.
  const lowerBoundBytes = JSON.stringify({
    ...header,
    denominator: 1,
    decisions,
    rules: [
      {
        hands: alive.map((i) => labels[i]),
        rows: own.map((d) => d.actions.map((_, a) => Number(a === 0))),
      },
    ],
  } satisfies Playbook).length;
  if (!best) {
    // Nothing passed in time: hand back the full policy, one rule per hand.
    const rows = alive.map((i) =>
      own.map((d) => Array.from(full[d.id]!.subarray(i * d.actions.length, (i + 1) * d.actions.length))),
    );
    const book: Playbook = {
      ...header,
      denominator: 0,
      decisions,
      rules: alive.map((i, x) => ({ hands: [labels[i]], rows: rows[x] })),
    };
    return {
      book,
      label: 'full policy' as const,
      rules: fullRules,
      hands: fullRules,
      pools: leaves.length,
      bytes: JSON.stringify(book).length,
      lowerBoundBytes,
      floorDrop: 0,
      valueLoss: 0,
      worstHands: [] as { hand: string; chips: number }[],
      evaluations,
      ms: performance.now() - started,
      expired: expired(),
      rejected: null,
      trace,
    };
  }
  const result: Scored = best;
  // Describe the next simplification that failed and the reply that punishes it.
  let explanation = null;
  if (rejected) {
    const r: Scored = rejected;
    const loss = losses(r, r.response);
    const worst = alive
      .map((i) => ({ hand: labels[i], chips: loss[i] }))
      .sort((a, b) => b.chips - a.chips)
      .slice(0, 5);
    const switches: { line: string[]; from: string; to: string; hands: number; examples: string[] }[] = [];
    for (const d of game.own[q]) {
      const A = d.actions.length;
      const before = result.response[d.id]!,
        after = r.response[d.id]!;
      const moved = new Map<string, string[]>();
      game.hands[q].forEach((hand, j) => {
        if (!game.alive[q][j]) return;
        let x = 0,
          y = 0;
        for (let a = 0; a < A; a++) {
          if (before[j * A + a]) x = a;
          if (after[j * A + a]) y = a;
        }
        if (x === y) return;
        const key = d.actions[x] + '>' + d.actions[y];
        if (!moved.has(key)) moved.set(key, []);
        moved.get(key)!.push(handLabel(hand));
      });
      for (const [key, list] of moved) {
        const [from, to] = key.split('>');
        switches.push({ line: game.lines[d.id], from, to, hands: list.length, examples: list.slice(0, 3) });
      }
    }
    switches.sort((a, b) => b.hands - a.hands);
    explanation = {
      change: rejectedPair
        ? 'merge two rules'
        : 'one rule fewer along the merge order',
      groups: rejectedPair ? rejectedPair.map((node) => node.hands.map((i) => labels[i])) : null,
      rules: r.book.rules.length,
      bytes: r.bytes,
      floorDrop: r.verdict.floorDrop,
      allowedDrop: Math.min(0.001 * spot.pot, baseline.floor - r.verdict.floorTarget),
      valueLoss: baseline.value - r.value,
      failed: [
        ...(r.verdict.absoluteOK ? [] : ['absolute floor limit']),
        ...(r.verdict.floorOK ? [] : ['99% of floor']),
        ...(r.verdict.valueOK ? [] : ['99% of value against the solved opponent']),
      ],
      // How the opponent's best response differs from its best response to the accepted plan.
      counterstrategy: switches.slice(0, 8),
      worstHands: worst,
    };
  }
  const conceded = losses(result, result.response);
  const worstHands = alive
    .map((i) => ({ hand: labels[i], chips: conceded[i] }))
    .sort((a, b) => b.chips - a.chips)
    .slice(0, 5);
  return {
    book: result.book,
    label: result.bytes === lowerBoundBytes ? ('minimum' as const) : ('smallest found' as const),
    rules: result.book.rules.length,
    hands: fullRules,
    pools: leaves.length,
    bytes: result.bytes,
    lowerBoundBytes,
    floorDrop: result.verdict.floorDrop,
    valueLoss: baseline.value - result.value,
    // Hands that lose most, in chips per deal, to the best response against this plan.
    worstHands,
    evaluations,
    resolves,
    ms: performance.now() - started,
    expired: expired(),
    rejected: explanation,
    trace,
  };
}
