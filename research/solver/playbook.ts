import { cardName } from '../../shared/analyzer.js';
import { Matchups, type Solution, type Hand, type TreeNode } from './river.js';
import {
  compressStrategy,
  minimumEV,
  type CompressedStrategy,
  type CompressionOptions,
} from './compression.js';
import { evaluateArena } from './arena.js';
import { solveRiverAuto } from './backend.js';
import { toSpot } from './lab.js';
import type { CompressionConfig } from './study.js';

type Seat = 0 | 1;
const label = (hand: Hand) =>
  hand
    .slice()
    .sort((a, b) => b - a)
    .map(cardName)
    .join('');
type Point = { line: string[]; actions: string[] };
export type Playbook = {
  format: 'riffle-1';
  board: string[];
  seat: Seat;
  pot: number;
  stack: number;
  /** One joint lottery per action row. Zero means unrounded probabilities. */
  denominator: number;
  decisions: Point[];
  rules: { hands: string[]; rows: number[][] }[];
};
function points(sol: Solution, p: Seat) {
  const lines: string[][] = [];
  function visit(n: TreeNode, line: string[]) {
    if (n.kind !== 'decision') return;
    lines[n.id] = line;
    n.children.forEach((child, a) => visit(child, [...line, n.actions[a]]));
  }
  visit(sol.root, []);
  return sol.decisions
    .filter((d) => d.player === p)
    .map((d) => ({ line: lines[d.id], actions: d.actions }));
}
export function lookupPlaybook(book: Playbook, hand: Hand, line: string[] = []) {
  const id = book.decisions.findIndex((d) => JSON.stringify(d.line) === JSON.stringify(line));
  const group = book.rules.findIndex((r) => r.hands.includes(label(hand)));
  if (id < 0 || group < 0) throw new Error('Unknown hand or action path.');
  return {
    group,
    actions: book.decisions[id].actions.slice(),
    mix: book.rules[group].rows[id].map((v) => v / (book.denominator || 1)),
  };
}
function active(sol: Solution, p: Seat) {
  const q = 1 - p;
  return sol.spot.ranges[p].map(
    ({ hand, weight }) =>
      weight > 0 &&
      sol.spot.ranges[q].some((o) => o.weight > 0 && !o.hand.some((c) => hand.includes(c))),
  );
}
/** Treat every serialized field as untrusted. Rebuild both the game and
 * the seat's behavioral policy. Disallow silent fallback on live combos. */
export function playbookPolicy(sol: Solution, book: Playbook) {
  const p = book.seat,
    den = book.denominator;
  if (
    book.format !== 'riffle-1' ||
    (p !== 0 && p !== 1) ||
    book.pot !== sol.spot.pot ||
    book.stack !== sol.spot.stack ||
    !Number.isSafeInteger(den) ||
    den < 0 ||
    JSON.stringify(book.board) !== JSON.stringify(sol.spot.board.map(cardName)) ||
    JSON.stringify(book.decisions.map(({ line, actions }) => ({ line, actions }))) !==
      JSON.stringify(points(sol, p))
  )
    throw new Error('Playbook does not match this river game.');
  const alive = active(sol, p);
  const ids = new Map(sol.hands[p].map((h, i) => [label(h), i]));
  const groups = new Map<number, number[][]>();
  for (const rule of book.rules) {
    if (!rule.hands.length || rule.rows.length !== book.decisions.length)
      throw new Error('Incomplete rule.');
    const rows = rule.rows.map((row, i) => {
      if (
        row.length !== book.decisions[i].actions.length ||
        row.some(
          (v) =>
            !Number.isFinite(v) || v < 0 || v > (den || 1) || (den > 0 && !Number.isInteger(v)),
        ) ||
        Math.abs(row.reduce((s, x) => s + x, 0) - (den || 1)) > 1e-9
      )
        throw new Error('Invalid action weights.');
      return row.map((v) => v / (den || 1));
    });
    for (const hand of rule.hands) {
      const i = ids.get(hand);
      if (i === undefined || !alive[i] || groups.has(i))
        throw new Error('Duplicate or invalid hand in rule.');
      groups.set(i, rows);
    }
  }
  if (groups.size !== alive.filter(Boolean).length) throw new Error('Missing reachable hand.');
  const pos = new Map(sol.decisions.filter((d) => d.player === p).map((d, k) => [d.id, k]));
  const tables = sol.decisions.map((d) =>
    d.player !== p
      ? sol.strategy(d)
      : alive.map((ok, i) =>
          ok ? groups.get(i)![pos.get(d.id)!] : d.actions.map((_, a) => Number(a === 0)),
        ),
  );
  return { name: 'Playbook ' + p, strategy: (d: typeof sol.root) => tables[d.id] };
}
export function auditPlaybook(sol: Solution, book: Playbook, retain = 0.99) {
  const policy = playbookPolicy(sol, book);
  const { profiles, matrix } = evaluateArena(sol, [
    { name: 'Original', strategy: sol.strategy },
    policy,
  ]);
  const p = book.seat,
    baseEV = profiles[0].selfEV[p],
    originalFloorEV = profiles[0].floorEV[p];
  const ev = matrix[1][0].ev[p],
    floorEV = profiles[1].floorEV[p];
  const targetEV = minimumEV(baseEV, retain),
    targetFloorEV = minimumEV(originalFloorEV, retain);
  const tol = 1e-10 * Math.max(1, sol.spot.pot, Math.abs(baseEV));
  return {
    baseEV,
    originalFloorEV,
    targetEV,
    targetFloorEV,
    ev,
    floorEV,
    retain,
    pass: ev + tol >= targetEV && floorEV + tol >= targetFloorEV,
  };
}
function quantize(row: number[], den: number) {
  if (!den) return row;
  const out = row.map((v) => Math.floor(v * den));
  const extra = den - out.reduce((s, x) => s + x, 0);
  const order = row.map((v, i) => ({ i, rem: v * den - out[i] })).sort((a, b) => b.rem - a.rem);
  for (let j = 0; j < extra; j++) out[order[j].i]++;
  return out;
}
type Cluster = { ids: number[]; mass: number; flow: number[][] };
export function distillPlaybook(
  sol: Solution,
  options: CompressionOptions = {},
  initial?: CompressedStrategy,
) {
  const start = initial ?? compressStrategy(sol, options);
  const p = start.seat,
    q: Seat = p === 0 ? 1 : 0;
  if (p !== (options.seat ?? 0) || start.retain !== (options.retain ?? 0.99))
    throw new Error('Mismatched compression settings.');
  const { spot, hands } = sol,
    matchup = new Matchups(spot.board, hands);
  const weight = spot.ranges.map((r) => Float64Array.from(r, (h) => h.weight));
  const prior = matchup.compatible(p, weight[q]).map((w, i) => w * weight[p][i]);
  const total = prior.reduce((s, v) => s + v, 0);
  const index = new Map(hands[p].map((h, i) => [label(h), i]));
  const own = sol.decisions.filter((d) => d.player === p);
  const pos = new Map(own.map((d, i) => [d.id, i]));
  const base = sol.decisions.map((d) => sol.strategy(d));
  // Pool own sequence probabilities. A hero who checked with only one
  // member of the group must continue as that member after a check.
  function feature(ids: number[]): Cluster {
    const mass = ids.reduce((s, i) => s + prior[i], 0);
    const flow: number[][] = [];
    function visit(n: TreeNode, r: number[]) {
      if (n.kind !== 'decision') return;
      if (n.player === q) {
        for (const c of n.children) visit(c, r);
        return;
      }
      flow[pos.get(n.id)!] = n.children.map((c, a) => {
        const u = r.map((v, k) => v * base[n.id][ids[k]][a]);
        visit(c, u);
        return u.reduce((s, v) => s + v, 0) / mass;
      });
    }
    visit(
      sol.root,
      ids.map((i) => prior[i]),
    );
    return { ids, mass, flow };
  }
  let groups = start.protectedPlan.rules.map((g) =>
    feature(g.hands.map((h) => index.get(label(h))!)),
  );
  const rows = (g: Cluster) =>
    g.flow.map((row, k) => {
      const mass = row.reduce((s, v) => s + v, 0);
      return mass > 0 ? row.map((v) => v / mass) : base[own[k].id][g.ids[0]];
    });
  const tol = 1e-10 * Math.max(spot.pot, 1, Math.abs(start.baseEV));
  let trials = 0;
  function test(candidate: Cluster[], den: number) {
    trials++;
    const policies = candidate.map((g) => rows(g).map((row) => quantize(row, den)));
    const mapping = new Int32Array(hands[p].length);
    candidate.forEach((g, i) => g.ids.forEach((k) => (mapping[k] = i)));
    function walk(n: TreeNode, r: Float64Array): [Float64Array, Float64Array] {
      if (n.kind !== 'decision') {
        const v = n.kind === 'showdown' ? matchup.showdown(q, r) : matchup.compatible(q, r);
        const factor = n.kind === 'showdown' ? n.amount : n.folder === q ? -n.loss : n.loss;
        for (let i = 0; i < v.length; i++) v[i] *= factor;
        return [v, v];
      }
      const best = new Float64Array(hands[q].length),
        fixed = new Float64Array(best.length);
      if (n.player === q) best.fill(-Infinity);
      const k = pos.get(n.id)!;
      n.children.forEach((child, a) => {
        const next =
          n.player === q ? r : r.map((w, i) => (w * policies[mapping[i]][k][a]) / (den || 1));
        const [b, f] = walk(child, next);
        for (let j = 0; j < best.length; j++) {
          if (n.player === p) {
            best[j] += b[j];
            fixed[j] += f[j];
          } else {
            best[j] = Math.max(best[j], b[j]);
            fixed[j] += f[j] * base[n.id][j][a];
          }
        }
      });
      return [best, fixed];
    }
    const [floorEV, ev] = walk(sol.root, weight[p]).map(
      (v) => spot.pot / 2 - v.reduce((s, x, i) => s + x * weight[q][i], 0) / total,
    );
    return {
      pass: ev + tol >= start.targetEV && floorEV + tol >= start.protectedPlan.targetFloorEV,
      policies,
      denominator: den,
      ev,
      floorEV,
    };
  }
  // Bounded best-first merge search. Consecutive strength buckets can
  // hide similar bluffing plans at opposite ends of the range.
  const limit = 160;
  const possible = [1, 2, 3, 4, 5, 8, 10, 20, 50, 100, 1000, 0];
  const trace: {
    groups: number;
    denominator: number;
    ev: number;
    floorEV: number;
    pass: boolean;
  }[] = [];
  function attempt(candidate: Cluster[], den: number) {
    const t = test(candidate, den);
    const { ev, floorEV, pass } = t;
    trace.push({ groups: candidate.length, denominator: den, ev, floorEV, pass });
    return t;
  }
  while (groups.length > 1 && groups.length <= 180 && trials < limit) {
    const pairs = [];
    for (let i = 1; i < groups.length; i++)
      for (let j = 0; j < i; j++) {
        const a = groups[i],
          b = groups[j];
        let cost = 0;
        for (let k = 0; k < a.flow.length; k++)
          for (let t = 0; t < a.flow[k].length; t++) cost += (a.flow[k][t] - b.flow[k][t]) ** 2;
        pairs.push({ i, j, cost: (cost * a.mass * b.mass) / (a.mass + b.mass) });
      }
    pairs.sort((a, b) => a.cost - b.cost);
    let moved = false;
    for (const { i, j } of pairs) {
      const candidate = groups.slice();
      candidate[j] = feature([...groups[j].ids, ...groups[i].ids]);
      candidate.splice(i, 1);
      if (attempt(candidate, 0).pass) {
        groups = candidate;
        moved = true;
        break;
      }
      if (trials >= limit) break;
    }
    if (!moved) break;
  }
  let final: ReturnType<typeof test> | undefined;
  for (const den of possible) {
    const result = attempt(groups, den);
    if (result.pass) {
      final = result;
      break;
    }
  }
  if (!final) throw new Error('No playbook meets both targets.');
  const chosen = final;
  const book: Playbook = {
    format: 'riffle-1',
    board: spot.board.map(cardName),
    pot: spot.pot,
    stack: spot.stack,
    seat: p,
    denominator: final.denominator,
    decisions: points(sol, p),
    rules: [],
  };
  const seen = new Map<string, number>();
  groups.forEach((g, i) => {
    const rows = chosen.policies[i],
      key = JSON.stringify(rows);
    if (!seen.has(key)) {
      seen.set(key, book.rules.length);
      book.rules.push({ hands: [], rows });
    }
    book.rules[seen.get(key)!].hands.push(...g.ids.map((j) => label(hands[p][j])));
  });
  const encoded = JSON.stringify(book);
  const certificate = auditPlaybook(sol, JSON.parse(encoded), start.retain);
  if (
    !certificate.pass ||
    Math.abs(certificate.ev - final.ev) > tol ||
    Math.abs(certificate.floorEV - final.floorEV) > tol
  )
    throw new Error('Playbook failed independent replay.');
  // Same schema and exact hand coverage, with one full-precision policy per hand.
  const raw: Playbook = {
    ...book,
    denominator: 0,
    rules: groups.flatMap((g) =>
      g.ids.map((i) => ({ hands: [label(hands[p][i])], rows: own.map((d) => base[d.id][i]) })),
    ),
  };
  return {
    book,
    certificate,
    trace,
    handCount: start.handCount,
    ruleCount: book.rules.length,
    previousGroups: start.protectedPlan.ruleCount,
    bytes: encoded.length,
    originalBytes: JSON.stringify(raw).length,
  };
}
export function runPlaybook(c: CompressionConfig) {
  const sol = solveRiverAuto(toSpot(c), c.iterations, {
    averaging: 'adaptive',
    targetExploitability: c.targetExploitability,
  });
  return {
    iterations: sol.iterations,
    exploitability: sol.exploitability,
    ...distillPlaybook(sol, c),
  };
}
