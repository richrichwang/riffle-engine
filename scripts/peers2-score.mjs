// Shared-evaluator scores for scripts/peers2-run.py. See research/solver/peers2.md.
//
//   node --import tsx scripts/peers2-score.mjs TREES.json --prep DIR --out DIR \
//        --riffle-root SOURCE --candidate-bin BINARY [--pfs-bin ADAPTER]
//        [--texas-bin DRIVER --texas-resources DIR] [--ids A,B] [--engines a,b] [--no-ladder]
//
// Every policy observed in DIR/raw.ndjson and DIR/ladder.ndjson is recomputed at
// its recorded update count and scored by the one evaluator the panel uses,
// Riffle's TypeScript replay of the full physical tree (scripts/panel60-run.mjs
// `evaluator`). Rows go to DIR/shared.ndjson in the panel's layout.
//
// A peer's policy is exported by its adapter: the solve is repeated to the same
// update count, must print the same report as the measured run, and then writes
// its average strategy at every decision of every runout. While reading it this
// script checks, at every decision: the seat to act, the actions and their chip
// amounts, the chips both seats have put in, the number of board cards, and that
// every live hand's strategy sums to one. The adapter checks that each chance
// node deals exactly the unseen cards. Nothing is renormalized. The evaluator's
// two seat values, two guaranteed values and exploitability for the exported
// table must then agree with the solver's own report within 0.002 chips plus
// 0.00001 of the pot; otherwise the row is "not reproduced" and keeps both
// numbers, as the panel does for OpenSolver.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evaluator } from './panel60-run.mjs';
import { pfsRequest, protocolOf } from './peers2-tree.mjs';

const HERE = fileURLToPath(import.meta.url);
const REPO = resolve(HERE, '../..');
const PEERS = ['postflop-solver', 'texassolver'];
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const rows = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)) : []);
const KINDS = ['fold', 'check', 'call', 'bet ', 'raise to '];
const cardText = (c) => '23456789TJQKA'[c >> 2] + 'cdhs'[c & 3];

function options(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) out._.push(argv[i]);
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
    else out[argv[i].slice(2)] = true;
  }
  return out;
}

/** Chips both seats have put in when `state` is reached, and how many cards are on the board. */
function chipsAt(state, firstCards) {
  let base = 0, owed = 0, paid = 0, cards = firstCards;
  for (const token of state.path) {
    if (/^[2-9TJQKA][shdc]$/.test(token)) {
      cards++;
      base = paid = owed;
    } else if (token === 'check' || token === 'call') paid = owed;
    else [paid, owed] = [owed, base + Number(token.split(' ').at(-1))];
  }
  return { invested: state.player === 0 ? [paid, owed] : [owed, paid], cards };
}

/** Reads an adapter's export into the evaluator's policy table, checking every decision on the way. */
function readExport(file, tree, states, cardName) {
  const bytes = readFileSync(file);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(bytes.subarray(0, 4).toString('latin1'), 'PFS1');
  let at = 4;
  const u32 = () => ((at += 4), view.getUint32(at - 4, true));
  const i32 = () => ((at += 4), view.getInt32(at - 4, true));
  const seats = [0, 1].map(() => {
    const count = u32();
    const index = new Map();
    for (let j = 0; j < count; j++, at += 2) index.set([cardText(bytes[at]), cardText(bytes[at + 1])].sort().join(''), j);
    assert.equal(index.size, count, 'export lists a hand twice');
    return index;
  });
  assert.equal(u32(), states.length, 'export has a different number of decisions');
  const first = tree.config.board.trim().split(/\s+/).length;
  const where = new WeakMap();
  const table = new Array(states.length);
  let rowsRead = 0;
  states.forEach((state, k) => {
    const [player, count, cards] = [bytes[at], bytes[at + 1], bytes[at + 2]];
    at += 4;
    const invested = [i32(), i32()];
    const labels = [];
    for (let i = 0; i < count; i++) {
      const kind = bytes[at];
      at += 4;
      const amount = i32();
      labels.push(KINDS[kind] + (kind >= 3 ? amount : ''));
    }
    const expected = chipsAt(state, first);
    assert.equal(player, state.player, 'seat differs at ' + state.path.join(','));
    assert.deepEqual([...labels].sort(), [...state.actions].sort(), 'actions differ at ' + state.path.join(','));
    assert.deepEqual(invested, expected.invested, 'chips differ at ' + state.path.join(','));
    assert.equal(cards, expected.cards, 'board differs at ' + state.path.join(','));
    const rowOf = state.actions.map((a) => labels.indexOf(a));
    const total = seats[player].size, a = count;
    let slots = where.get(state.hands);
    if (!slots) {
      slots = state.hands.map((h) => seats[player].get(h.map(cardName).sort().join('')));
      assert.ok(slots.every((x) => x !== undefined), 'a live hand is missing from the export');
      where.set(state.hands, slots);
    }
    const mix = new Float64Array(state.hands.length * a);
    slots.forEach((slot, j) => {
      let sum = 0;
      for (let i = 0; i < a; i++) sum += mix[j * a + i] = view.getFloat32(at + 4 * (rowOf[i] * total + slot), true);
      assert.ok(Math.abs(sum - 1) < 1e-5, 'strategy does not sum to one at ' + state.path.join(','));
    });
    at += 4 * a * total;
    table[k] = mix;
    rowsRead += state.hands.length;
  });
  assert.equal(at, bytes.length, 'export has trailing bytes');
  return { table, rows: rowsRead };
}

function runAdapter(command, text) {
  const child = spawnSync(command[0], command.slice(1), { input: text, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 3600000,
    env: { PATH: process.env.PATH, LC_ALL: 'C', OMP_NUM_THREADS: '4' } });
  const line = (child.stdout ?? '').split('\n').findLast((x) => x.startsWith('PEERS2 '));
  assert.ok(child.status === 0 && line, 'adapter failed: ' + String(child.stderr ?? child.error).trim().split('\n').slice(-2).join(' | ').slice(0, 300));
  return JSON.parse(line.slice(7));
}

/** One peer policy: solve again to the same count, export, read, score, compare with the solver's own report. */
function scorePeer(judge, tree, prep, command, treeFile, iterations, expect, scratch, cardName) {
  mkdirSync(scratch, { recursive: true });
  const file = join(scratch, `${tree.id}-${iterations}-${process.pid}.bin`);
  try {
    const self = runAdapter(command, pfsRequest(prep, { iterations, exportFile: file, treeFile, states: judge.states.map((s) => s.path) }));
    for (const field of ['ev', 'floorEV', 'exploitability', 'iterations'])
      if (JSON.stringify(self[field] ?? null) !== JSON.stringify(expect[field] ?? null)) return { reproduced: false, field: 'the repeated solve reports a different ' + field };
    const { table, rows: count } = readExport(file, tree, judge.states, cardName);
    assert.equal(self.exported.decisions, judge.states.length);
    const shared = judge.score(table);
    // A report without the strategy's own value (TexasSolver) is compared on the three numbers it has.
    const pairs = [[shared.exploitability, self.exploitability], ...[0, 1].map((p) => [shared.floorEV[p], self.floorEV[p]]),
      ...(self.ev ? [0, 1].map((p) => [shared.ev[p], self.ev[p]]) : [])];
    const delta = Math.max(...pairs.map(([x, y]) => Math.abs(x - y)));
    const own = { ev: self.ev ?? null, floorEV: self.floorEV, exploitability: self.exploitability };
    if (!(delta <= 0.002 + 1e-5 * tree.config.pot))
      return { reproduced: false, field: `exported policy disagrees with the solver's own report by ${delta} chips`, unverified: { shared, ownReport: own, deltaChips: delta } };
    return { reproduced: true, shared, exportChecks: { decisions: judge.states.length, chanceNodes: self.exported.chanceNodes, rows: count, comparedNumbers: pairs.length, maxAbsDeltaFromOwnReport: delta } };
  } finally {
    rmSync(file, { force: true });
  }
}

async function main() {
  const o = options(process.argv.slice(2));
  const file = o._[0];
  for (const key of ['prep', 'out', 'riffle-root', 'candidate-bin']) assert.ok(o[key], 'missing --' + key);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(data.format, 1);
  const digest = sha(file);
  const ids = o.ids ? new Set(o.ids.split(',')) : null;
  const only = o.engines ? new Set(o.engines.split(',')) : null;
  const { cardName } = await import(pathToFileURL(resolve(REPO, 'shared/analyzer.ts')).href);
  const riffle = { engine: 'riffle', root: resolve(o['riffle-root']), binary: resolve(o['candidate-bin']) };
  // TexasSolver is solved again as the audit accepted the tree: with or without its suit isomorphism.
  const withoutIsomorphism = new Set();
  for (const r of rows(join(o.out, 'audit.ndjson')))
    if (r.engine === 'texassolver' && r.audit === 'ok') withoutIsomorphism[r.isomorphism === false ? 'add' : 'delete'](r.id);
  const commands = {
    'postflop-solver': o['pfs-bin'] ? () => [resolve(o['pfs-bin'])] : null,
    texassolver: o['texas-bin'] ? (id) => [resolve(o['texas-bin']), resolve(o['texas-resources']), ...(withoutIsomorphism.has(id) ? ['no-isomorphism'] : [])] : null,
  };
  const out = join(o.out, 'shared.ndjson');
  const observed = [...rows(join(o.out, 'raw.ndjson')), ...(o['no-ladder'] ? [] : rows(join(o.out, 'ladder.ndjson')))]
    .filter((r) => r.status === 'ok' && r.treesSha256 === digest);
  const have = new Set(rows(out).map((r) => [r.tree, r.engine, r.iterations].join('|')));
  const evaluatorSha = sha(resolve(REPO, 'research/solver/wide.ts'));
  for (const raw of [...data.panel, ...(data.reserve ?? [])]) {
    if (ids && !ids.has(raw.id)) continue;
    const tree = { ...raw, ...protocolOf(raw) };
    // Policies are deterministic in the update count: one score serves every observation that stopped there.
    const wanted = new Map();
    for (const r of observed.filter((x) => x.tree === tree.id)) {
      if (only && !only.has(r.engine)) continue;
      if (PEERS.includes(r.engine) && !commands[r.engine]) continue;
      const id = [r.tree, r.engine, r.iterations].join('|');
      if (!have.has(id) && !wanted.has(id)) wanted.set(id, r);
    }
    if (!wanted.size) continue;
    const start = performance.now();
    const judge = await evaluator(tree);
    const prep = JSON.parse(readFileSync(join(o.prep, 'prep', tree.id + '.json'), 'utf8'));
    console.error(`${tree.id}: evaluator ready, ${judge.states.length} decisions, ${((performance.now() - start) / 1000).toFixed(1)} s`);
    for (const r of wanted.values()) {
      const t = performance.now();
      let result;
      try {
        const expect = { ...r.self, iterations: r.iterations };
        if (r.engine === 'candidate') result = await judge.riffle(riffle, r.iterations, expect);
        else result = scorePeer(judge, tree, prep, commands[r.engine](tree.id), resolve(o.prep, 'prep', tree.id + '.texas.json'), r.iterations, expect, join(o.out, 'tmp'), cardName);
      } catch (error) {
        result = { reproduced: false, field: 'export failed: ' + String(error.message).split('\n')[0].slice(0, 200) };
      }
      const line = {
        kind: 'shared', tree: tree.id, engine: r.engine, iterations: r.iterations, pot: tree.config.pot,
        evaluator: 'riffle wide.ts replay, sha256 ' + evaluatorSha, decisions: judge.states.length,
        reproduced: result.reproduced, ...(result.reproduced ? { shared: result.shared } : { reason: result.field }),
        ...(result.exportChecks ? { exportChecks: result.exportChecks } : {}),
        ...(result.unverified ? { unverified: result.unverified } : {}),
        self: r.self, treesSha256: digest, scoringMs: performance.now() - t,
      };
      appendFileSync(out, JSON.stringify(line) + '\n');
      console.error(`${tree.id} ${r.engine} at ${r.iterations} updates: ` + (result.reproduced
        ? `shared ${(100 * result.shared.exploitability / tree.config.pot).toFixed(4)}% of pot, own report ${(100 * r.self.exploitability / tree.config.pot).toFixed(4)}%`
        : 'not reproduced (' + result.field + ')'));
    }
  }
}

if (process.argv[1] === HERE) await main();
