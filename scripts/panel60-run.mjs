// Solver panel runner (plan section 4). Riffle v3.0.0, the candidate and
// poker-flopsolve on the trees made by scripts/panel60-fixtures.py.
//
//   node --import tsx scripts/panel60-run.mjs validate TREES.json
//   node --import tsx scripts/panel60-run.mjs run TREES.json --out DIR \
//        --base-root V300_SOURCE --base-bin V300_BINARY --candidate-bin BINARY \
//        [--ids A,B] [--repeats 5] [--protocols fixed,timed] [--peer-stop within|after]
//        [--all-trees] [--measure-panel]
//   node --import tsx scripts/panel60-run.mjs score TREES.json --out DIR \
//        --base-root V300_SOURCE --base-bin V300_BINARY --candidate-bin BINARY [--ids A,B]
//        [--open-bin OPENSOLVER]
//   node --import tsx scripts/panel60-run.mjs ladder TREES.json --out DIR (same options)
//
// validate  builds every tree three ways and compares them. No solver runs.
// run       one fresh process per observation; every observation is one
//           NDJSON row in DIR/raw.ndjson, failures included. Rerun to resume.
// score     recomputes each observed policy at its recorded update count and
//           scores it in one evaluator, Riffle's TypeScript replay of the
//           full physical tree. Rows go to DIR/shared.ndjson.
// ladder    fixed-work runs at doubling update counts, for time to 0.1% of pot.
//
// OpenSolver trees are measured by scripts/panel60-open.py on Linux, which
// calls this file for the Riffle side. `score --open-bin` then exports
// OpenSolver's strategy at every decision of every runout and scores it in
// the same evaluator.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = fileURLToPath(import.meta.url);
const REPO = resolve(HERE, '../..');
const FLOPSOLVE = '0.5.0';
const TARGET = 0.001; // 0.1% of the starting pot
const EXPORT_BATCH = 10000; // native limit on inspected paths per solve
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const menusOf = (c) => (c.turn ? [c, c.turn, c.river] : [c, c.river]);
const here = (file) => import(pathToFileURL(resolve(REPO, file)).href);

function options(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) out._.push(argv[i]);
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
    else out[argv[i].slice(2)] = true;
  }
  return out;
}

function load(file, ids) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(data.format, 1);
  let trees = [...data.panel, ...data.reserve];
  if (ids) {
    const want = new Set(ids.split(','));
    trees = trees.filter((t) => want.has(t.id));
    assert.equal(trees.length, want.size, 'unknown tree id');
  }
  return { data, trees, digest: sha(file) };
}

function flopsolveParams(c) {
  const menus = menusOf(c);
  return {
    board: c.board, oop: c.oop, ip: c.ip, pot: c.pot, stack: c.stack,
    betSizes: { oop: menus.map((m) => m.betSizes[0]), ip: menus.map((m) => m.betSizes[1]) },
    raiseSizes: menus.map((m) => m.raiseSizes),
    maxRaises: menus.map((m) => m.maxRaises + 1),
    chipScale: 1, allowAllIn: false, isomorphism: true, maxBytes: 2 ** 31 - 1,
  };
}

// ---------------------------------------------------------------- validate
async function validateTree(tree) {
  const { cardId, cardName } = await here('shared/analyzer.ts');
  const { buildTree, rangeFromText } = await here('research/solver/river.ts');
  const { defineSpot, NodeKind, ActionKind, comboIndex } = await import('poker-flopsolve');
  const c = tree.config;
  const menus = menusOf(c);
  const cards = c.board.split(' ').map(cardId);
  assert.equal(new Set(cards).size, cards.length, 'repeated board card');
  assert.equal(cards.length, tree.street === 'flop' ? 3 : 4);
  assert.equal(menus.length, 6 - cards.length);
  const ranges = [c.oop, c.ip].map((text) => rangeFromText(text, cards));
  // Card removal and weights.
  for (const range of ranges)
    for (const { hand, weight } of range) {
      assert.ok(!hand.some((k) => cards.includes(k)), 'range holds a board card');
      assert.ok(weight > 0 && weight <= 1);
    }
  assert.deepEqual(ranges.map((r) => r.length), tree.shape.hands);
  assert.ok(ranges.every((r) => r.some((h) => h.weight !== 1)), 'range is not weighted');
  const street = (s, base) =>
    buildTree({ ...menus[s], board: cards, pot: c.pot + 2 * base, stack: c.stack - base, ranges }).root;
  // 1. Riffle's own tree against the generator's counts and, for OpenSolver
  //    trees, against the cumulative wager lines (the blind20.py convention).
  const sizes = new Map();
  for (const line of tree.lines ?? [])
    line.forEach((value, i) => {
      if (value > (i ? line[i - 1] : 0)) {
        const key = line.slice(0, i).join(',');
        if (!sizes.has(key)) sizes.set(key, new Set());
        sizes.get(key).add(value);
      }
    });
  const decisions = menus.map(() => 0), choices = menus.map(() => 0);
  let raises = 0, allIns = 0, leaves = 0, largest = 0, sized = 0;
  function walk(node, s, base, history) {
    if (node.kind === 'decision') {
      decisions[s]++;
      if (node.actions.length > 1) choices[s]++;
      largest = Math.max(largest, node.actions.length);
      const facing = node.actions[0] === 'fold';
      assert.deepEqual(node.actions.slice(0, facing ? 2 : 1), facing ? ['fold', 'call'] : ['check']);
      const totals = node.actions.slice(facing ? 2 : 1).map((a) => {
        const amount = Number(a.split(' ').at(-1));
        assert.ok(a.startsWith(facing ? 'raise to ' : 'bet ') && Number.isInteger(amount), 'legal size');
        assert.ok(amount > 0 && amount <= c.stack - base, 'size within the stack');
        if (facing) raises++;
        if (amount === c.stack - base) allIns++;
        return base + amount;
      });
      if (!facing && totals.length > 1) sized++;
      assert.equal(new Set(totals).size, totals.length);
      if (tree.lines) {
        const key = history.join(',');
        assert.deepEqual([...(sizes.get(key) ?? [])].sort((a, b) => a - b), [...totals].sort((a, b) => a - b), 'lines differ at ' + key);
        sizes.delete(key);
      }
      const owed = history.length ? Math.max(base, history.at(-1)) : base;
      node.children.forEach((child, i) => {
        const a = node.actions[i];
        if (a === 'fold') return assert.equal(child.kind, 'fold');
        const value = a === 'check' || a === 'call' ? owed : base + Number(a.split(' ').at(-1));
        walk(child, s, base, [...history, value]);
      });
    } else if (node.kind !== 'fold') {
      const paid = node.amount - c.pot / 2;
      assert.ok(Number.isInteger(paid) && paid >= base && paid <= c.stack);
      assert.equal(paid, history.at(-1));
      if (s < menus.length - 1 && paid < c.stack) walk(street(s + 1, paid), s + 1, paid, history);
      else leaves++;
    }
  }
  walk(street(0, 0), 0, 0, []);
  assert.equal(sizes.size, 0, 'lines contain a size the tree lacks');
  assert.deepEqual(decisions, tree.shape.decisions);
  assert.deepEqual(choices, tree.shape.choices);
  assert.equal(raises, tree.shape.raises);
  assert.equal(allIns, tree.shape.allIns);
  assert.equal(leaves, tree.shape.showdownLines);
  if (tree.lines) assert.equal(tree.lines.length, leaves);
  assert.ok(raises > 0 && sized > 0, 'needs a raise and a choice of sizes');
  // 2. poker-flopsolve's tree, built without solving, node by node.
  const spot = defineSpot(flopsolveParams(c));
  const { players, tree: t, runouts, chipScale } = spot;
  assert.equal(chipScale, 1);
  assert.ok(!runouts.approximate);
  ranges.forEach((range, p) => {
    assert.equal(players[p].combos.length, range.length);
    for (const h of range) assert.equal(players[p].weights[comboIndex(...h.hand)], h.weight);
  });
  const peer = menus.map(() => 0);
  function compare(node, n, s, base) {
    const edge = t.firstEdge[n];
    if (node.kind === 'decision') {
      assert.equal(t.kind[n], NodeKind.Decision);
      assert.equal(t.player[n], node.player);
      const labels = Array.from({ length: t.numEdges[n] }, (_, i) => {
        const k = t.edgeAction[edge + i];
        if (k <= ActionKind.Call) return ['fold', 'check', 'call'][k];
        return (t.edgeAction[edge] === ActionKind.Fold ? 'raise to ' : 'bet ') + (t.edgeTarget[edge + i] - base);
      });
      assert.deepEqual(labels, node.actions);
      peer[s]++;
      node.children.forEach((child, i) => compare(child, t.edgeChild[edge + i], s, base));
    } else if (node.kind === 'fold') {
      assert.equal(t.kind[n], NodeKind.TerminalFold);
      assert.equal(t.payoff[n], node.folder === 0 ? -node.loss : node.loss);
    } else if (s < menus.length - 1) {
      assert.equal(t.kind[n], NodeKind.Chance);
      assert.equal(t.pot[n], 2 * node.amount);
      const paid = node.amount - c.pot / 2;
      compare(paid === c.stack ? node : street(s + 1, paid), t.edgeChild[edge], s + 1, paid);
    } else {
      assert.equal(t.kind[n], NodeKind.TerminalShowdown);
      assert.equal(t.payoff[n], node.amount);
    }
  }
  compare(street(0, 0), 0, 0, 0);
  assert.deepEqual(peer, decisions);
  // 3. Budgets as the plan states them.
  const want = tree.peer === 'opensolver'
    ? { threads: 4, iterations: cards.length === 3 ? 32 : 48, budgetMs: cards.length === 3 ? 3000 : 1000 }
    : { threads: 1, iterations: cards.length === 3 ? 20 : 56, budgetMs: 4000 };
  assert.deepEqual({ threads: tree.threads, iterations: tree.iterations, budgetMs: tree.budgetMs }, want);
  return { id: tree.id, board: c.board, hands: tree.shape.hands, decisions, largestMenu: largest, raises, allIns, lines: tree.lines?.length ?? null, cardNames: cards.map(cardName).join(' ') };
}

async function validate(file) {
  const { data, trees, digest } = load(file);
  const { cardId } = await here('shared/analyzer.ts');
  let failed = 0;
  const seen = new Map();
  const canonical = (cards) => {
    let best = null;
    const perms = [];
    const build = (rest, acc) => (rest.length ? rest.forEach((x, i) => build(rest.filter((_, j) => j !== i), [...acc, x])) : perms.push(acc));
    build([0, 1, 2, 3], []);
    for (const p of perms) {
      const key = cards.map((k) => (k >> 2) * 4 + p[k & 3]).sort((a, b) => a - b).join('.');
      if (best === null || key < best) best = key;
    }
    return best;
  };
  for (const tree of trees) {
    try {
      const key = canonical(tree.config.board.split(' ').map(cardId));
      assert.ok(!seen.has(key), 'suit-equivalent to ' + seen.get(key));
      seen.set(key, tree.id);
      const r = await validateTree(tree);
      console.log(`ok   ${r.id.padEnd(6)} ${r.board.padEnd(11)} hands ${r.hands.join('x')} decisions ${r.decisions.join('/')} largest menu ${r.largestMenu} raises ${r.raises} all-ins ${r.allIns}${r.lines === null ? '' : ' lines ' + r.lines}`);
    } catch (error) {
      failed++;
      console.log(`FAIL ${tree.id.padEnd(6)} ${tree.config.board.padEnd(11)} ${String(error.message).split('\n')[0]}`);
    }
  }
  const count = (peer, street, list) => list.filter((t) => t.peer === peer && t.street === street).length;
  for (const peer of ['opensolver', 'poker-flopsolve'])
    for (const street of ['flop', 'turn']) {
      // The panel and pilot files hold 15 and 5 reserves per group; a development file holds 5 and none.
      assert.equal(count(peer, street, data.panel), data.purpose === 'development' ? 5 : 15);
      assert.equal(count(peer, street, data.reserve), data.purpose === 'development' ? 0 : 5);
    }
  console.log(JSON.stringify({ file: digest, purpose: data.purpose, trees: trees.length, failed }));
  process.exitCode = failed ? 1 : 0;
}

// ----------------------------------------------------------------- observe
// One solve in this process. Called through a fresh child for measurements.
// Timed stop rule for the peer. Its loop is ours, so it must not be made to
// overrun: "within" starts another update only if, at the pace of the slowest
// update so far, it would finish inside the budget (always at least one).
// "after" is the archived rule: stop at the first update that ends past it.
async function flopsolveRun(c, iterations, budgetMs, stop = 'within') {
  const { defineSpot, createRun } = await import('poker-flopsolve');
  const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve')))).version;
  assert.equal(version, FLOPSOLVE);
  const start = performance.now();
  const spot = defineSpot(flopsolveParams(c));
  const run = createRun(spot, { workers: 1, precision: 'f32', algorithm: 'dcfr', iterations: budgetMs ? 1000000 : iterations });
  const setup = performance.now() - start;
  let clock = setup, slowest = 0;
  do {
    run.step(1);
    const now = performance.now() - start;
    slowest = Math.max(slowest, now - clock);
    clock = now;
  } while (budgetMs ? clock + (stop === 'within' ? slowest : 0) < budgetMs : run.completed < iterations);
  assert.equal(run.workers, 1);
  assert.equal(run.engine, 'wasm');
  const snapshot = run.snapshot();
  const exploitability = snapshot.exploitability();
  const [br0, br1] = snapshot.solver.rootValues(1).totals;
  const stats = {
    iterations: run.completed, setup, clock,
    ev: [0, 1].map((p) => c.pot / 2 + snapshot.evChips(p)),
    floorEV: [c.pot / 2 - br1, c.pot / 2 - br0],
    exploitability,
    elapsed: performance.now() - start,
    peakKiB: process.resourceUsage().maxRSS,
  };
  return { run, snapshot, stats };
}

async function riffleRun({ root, binary, config, iterations, budgetMs, threads, inspect }) {
  const { solveWideNative } = await import(pathToFileURL(resolve(root, 'research/solver/native.ts')).href);
  return solveWideNative(
    { ...config, iterations: budgetMs ? 1000000 : iterations, budgetMs: budgetMs ?? 0, inspect: inspect ?? [] },
    { binary, threads: threads ?? 1 },
  );
}

async function observe() {
  const request = JSON.parse(readFileSync(0, 'utf8'));
  if (request.engine === 'peer') {
    const { run, stats } = await flopsolveRun(request.config, request.iterations, request.budgetMs, request.peerStop);
    run.close();
    console.log(JSON.stringify(stats));
  } else {
    const { policies, ...stats } = await riffleRun(request);
    // For the OpenSolver one-update audit: the menu at every inspected
    // decision, and whether play there is still uniform.
    if (request.audit) {
      stats.menus = policies.map((p) => [p.player, p.actions]);
      stats.uniform = policies.every((p) => p.rows.every(([, ...w]) => w.length === p.actions.length && w.every((x) => Math.abs(x - 1 / w.length) <= 1e-6)));
      const { rangeFromText } = await here('research/solver/ranges.ts');
      const { cardId, cardName } = await here('shared/analyzer.ts');
      const board = request.config.board.split(' ').map(cardId);
      stats.ranges = [request.config.oop, request.config.ip].map((text) =>
        Object.fromEntries(rangeFromText(text, board).map(({ hand, weight }) => [hand.map(cardName).sort().join(''), weight])));
    }
    console.log(JSON.stringify(stats));
  }
}

function host() {
  return { cpu: cpus()[0].model, logicalCpus: cpus().length, platform: process.platform, arch: process.arch, node: process.version };
}

/** One observation in a fresh process. Never throws: failures become rows. */
export function measure(request, limitMs) {
  const start = performance.now();
  // The child loads TypeScript the way this process does (tsx, or scripts/ts-plain.mjs).
  const child = spawnSync(process.execPath, [...process.execArgv, HERE, 'observe'], {
    cwd: REPO, input: JSON.stringify(request), encoding: 'utf8', timeout: limitMs, maxBuffer: 1 << 26,
    env: { ...process.env, OMP_NUM_THREADS: String(request.threads ?? 1) },
  });
  const endToEndMs = performance.now() - start;
  // The solver's own message, without Node's stack and object dump.
  const text = (child.stderr ?? '').split('\n').filter((x) => /^[A-Za-z]/.test(x) && !/^Node\.js|^node:/.test(x)).slice(0, 3).join(' | ')
    .replaceAll(REPO, '.').replace(/\/[^ ]*\//g, '').slice(0, 400);
  if (child.error?.code === 'ETIMEDOUT' || child.signal === 'SIGTERM') return { status: 'timeout', endToEndMs, error: text };
  if (child.status !== 0 || child.error) {
    const memory = /out of memory|maxBytes|bad_alloc|Cannot allocate|allocation failed|memory limit/i.test(child.stderr ?? '') || child.signal === 'SIGKILL';
    return { status: memory ? 'oom' : 'crash', endToEndMs, error: text || String(child.error ?? child.signal) };
  }
  try {
    return { status: 'ok', endToEndMs, ...JSON.parse(child.stdout.trim().split('\n').at(-1)) };
  } catch {
    return { status: 'crash', endToEndMs, error: 'unreadable output' };
  }
}

function engines(o) {
  for (const key of ['base-root', 'base-bin', 'candidate-bin']) assert.ok(o[key], 'missing --' + key);
  return {
    'v3.0.0': { engine: 'riffle', root: resolve(o['base-root']), binary: resolve(o['base-bin']) },
    candidate: { engine: 'riffle', root: REPO, binary: resolve(o['candidate-bin']) },
    peer: { engine: 'peer' },
  };
}

function row(tree, name, engine, protocol, extra) {
  return {
    kind: 'observation', tree: tree.id, peer: tree.peer, street: tree.street, protocol, engine: name,
    pot: tree.config.pot, threads: tree.threads, targetIterations: tree.iterations,
    budgetMs: protocol === 'timed' ? tree.budgetMs : 0, ...extra,
  };
}

function finish(tree, protocol, result) {
  const { status, endToEndMs, error, iterations, setup, clock, elapsed, peakKiB, ev, floorEV, exploitability, threads } = result;
  if (status !== 'ok') return { status, endToEndMs, error };
  return {
    status, iterations, setupMs: setup, clockMs: clock, elapsedMs: elapsed, endToEndMs, peakKiB,
    overrun: protocol === 'timed' ? clock / tree.budgetMs - 1 : null,
    workers: threads ?? 1,
    self: { ev, floorEV, exploitability },
  };
}

const ORDERS = [[0, 1, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0], [1, 0, 2], [0, 2, 1]];

async function run(file, o) {
  const { data, trees, digest } = load(file, o.ids);
  if (data.purpose === 'panel') assert.ok(o['measure-panel'], 'This is the frozen panel. Pass --measure-panel to run solvers on it.');
  // poker-flopsolve's trees, all three solvers, one worker. OpenSolver's
  // trees use four workers and are measured by scripts/panel60-open.py on
  // Linux together with both Riffle builds. --all-trees also runs the two
  // Riffle builds on them here; that needs native builds with OpenMP.
  const arm = trees.filter((t) => t.peer === 'poker-flopsolve' || o['all-trees']);
  assert.ok(arm.length, 'no poker-flopsolve trees selected');
  const set = engines(o);
  const hashes = { 'v3.0.0': sha(set['v3.0.0'].binary), candidate: sha(set.candidate.binary), peer: 'poker-flopsolve@' + FLOPSOLVE };
  const repeats = Number(o.repeats ?? 5);
  const peerStop = o['peer-stop'] ?? 'within';
  assert.ok(['within', 'after'].includes(peerStop));
  const protocols = (o.protocols ?? 'fixed,timed').split(',');
  mkdirSync(o.out, { recursive: true });
  const raw = join(o.out, 'raw.ndjson');
  const done = new Set();
  if (existsSync(raw))
    for (const line of readFileSync(raw, 'utf8').split('\n').filter(Boolean)) {
      const r = JSON.parse(line);
      done.add([r.tree, r.protocol, r.repeat, r.engine].join('|'));
    }
  const names = Object.keys(set);
  for (let repeat = 1; repeat <= repeats; repeat++) {
    const sequence = repeat % 2 ? arm.map((_, i) => i) : arm.map((_, i) => arm.length - 1 - i);
    for (const i of sequence) {
      const tree = arm[i];
      const these = (i + repeat) % 2 ? protocols : [...protocols].reverse();
      for (const protocol of these) {
        const order = ORDERS[(i + repeat - 1 + (protocol === 'timed' ? 3 : 0)) % 6].map((k) => names[k])
          .filter((name) => name !== 'peer' || tree.peer === 'poker-flopsolve');
        order.forEach((name, position) => {
          if (done.has([tree.id, protocol, repeat, name].join('|'))) return;
          const budgetMs = protocol === 'timed' ? tree.budgetMs : 0;
          const limitMs = Math.max(120000, 60 * tree.budgetMs);
          const result = measure({ ...set[name], config: tree.config, iterations: tree.iterations, budgetMs, threads: tree.threads, peerStop }, limitMs);
          const out = row(tree, name, set[name], protocol, {
            repeat, order, position, ...finish(tree, protocol, result), ...(name === 'peer' && budgetMs ? { peerStop } : {}),
            binarySha256: hashes[name], treesSha256: digest, purpose: data.purpose, host: host(), at: new Date().toISOString(),
          });
          appendFileSync(raw, JSON.stringify(out) + '\n');
          console.error(`${tree.id} ${protocol} repeat ${repeat} ${name}: ${out.status}` + (out.status === 'ok' ? ` ${out.iterations} updates, clock ${out.clockMs.toFixed(0)} ms` : ' ' + out.error));
        });
      }
    }
  }
}

// ------------------------------------------------------------------- score
// The shared evaluator. `game.replay(profile)` evaluates any complete policy
// on every physical runout: its value and both best responses.
// Exported for scripts/peers2-score.mjs, which scores two more solvers' policies with `score`.
export async function evaluator(tree) {
  const { solveWideFlop, solveWideTurn } = await here('research/solver/wide.ts');
  const { cardName } = await here('shared/analyzer.ts');
  const { audit } = await here('scripts/flop12audit.mjs');
  const c = tree.config;
  const game = (c.turn ? solveWideFlop : solveWideTurn)({ ...c, iterations: 1, backend: 'typescript', suitIsomorphism: false });
  const first = c.board.split(' ').length;
  const key = (s) => s.board.join('.') + '/' + s.line.join('/');
  const path = (s) => {
    let k = first;
    const history = [];
    for (const action of s.line) {
      history.push(action);
      if (action === 'call' || (action === 'check' && history.at(-2) === 'check')) history.push(cardName(s.board[k++]));
    }
    assert.equal(k, s.board.length);
    return history;
  };
  // Every decision that has a choice, in a fixed order.
  const index = new Map();
  const states = [];
  game.replay((s) => {
    const id = key(s);
    if (!index.has(id)) {
      index.set(id, states.length);
      states.push({ path: path(s), hands: s.hands, player: s.player, actions: [...s.actions] });
    }
    return null;
  });
  const orders = new WeakMap();
  const score = (table) => {
    let used = 0;
    const result = game.replay((s) => {
      const mix = table[index.get(key(s))];
      assert.ok(mix && mix.length === s.hands.length * s.actions.length, 'policy is missing a decision');
      used++;
      return mix;
    });
    assert.ok(used >= states.length);
    return result;
  };
  return {
    states,
    /** Any complete policy table, one Float64Array of hands x actions per state, in the order of `states`. */
    score,
    /** Riffle native: export in batches at a fixed update count, then score. */
    async riffle(engine, iterations, expect) {
      const table = new Array(states.length);
      for (let from = 0; from < states.length; from += EXPORT_BATCH) {
        const batch = states.slice(from, from + EXPORT_BATCH);
        const out = await riffleRun({ ...engine, config: c, iterations, threads: tree.threads, inspect: batch.map((x) => x.path) });
        if (expect)
          for (const field of ['ev', 'floorEV', 'exploitability', 'iterations'])
            if (JSON.stringify(out[field]) !== JSON.stringify(expect[field])) return { reproduced: false, field };
        assert.equal(out.policies.length, batch.length);
        batch.forEach((state, i) => {
          const node = out.policies[i];
          assert.equal(node.player, state.player);
          assert.deepEqual(node.actions, state.actions);
          let order = orders.get(state.hands);
          if (!order) orders.set(state.hands, (order = new Map(state.hands.map((h, j) => [h.map(cardName).join(''), j]))));
          const a = state.actions.length;
          const mix = new Float64Array(state.hands.length * a);
          assert.equal(node.rows.length, state.hands.length);
          for (const [combo, ...probs] of node.rows) {
            const j = order.get(combo);
            assert.ok(j !== undefined && probs.length === a);
            mix.set(probs, j * a);
          }
          table[from + i] = mix;
        });
      }
      return { reproduced: true, shared: score(table) };
    },
    /** OpenSolver: solve again to the same update count, export every row, score. */
    async open(binary, iterations, expect) {
      const { table, self, checked } = await openExport(binary, tree, states, cardName, iterations);
      if (expect)
        for (const field of ['ev', 'floorEV', 'exploitability', 'iterations'])
          if (JSON.stringify(self[field]) !== JSON.stringify(expect[field])) return { reproduced: false, field };
      const shared = score(table);
      // The solver's own report must describe the policy that was exported.
      // It prints three decimals in single precision; allow 0.002 chips plus 0.00001 of the pot.
      const delta = Math.max(Math.abs(shared.exploitability - self.exploitability), ...[0, 1].map((p) => Math.abs(shared.ev[p] - self.ev[p])),
        ...[0, 1].map((p) => Math.abs(shared.floorEV[p] - self.floorEV[p])));
      // Not reproduced: no value is taken from this row as it stands. The two numbers are kept so the scorer can apply
      // its recorded fallback (panel60-score.py, rule D15), which takes whichever is better for the peer.
      if (!(delta <= 0.002 + 1e-5 * c.pot))
        return { reproduced: false, field: `exported policy disagrees with the solver's own report by ${delta} chips`,
          unverified: { shared, ownReport: { ev: self.ev, floorEV: self.floorEV, exploitability: self.exploitability }, deltaChips: delta } };
      return { reproduced: true, shared, exportChecks: { ...checked, maxAbsDeltaFromOwnReport: delta } };
    },
    /** poker-flopsolve: rerun to the same update count, read its policy in process. */
    async peer(iterations, expect) {
      const { run, snapshot, stats } = await flopsolveRun(c, iterations, 0);
      const same = !expect || ['ev', 'floorEV', 'exploitability', 'iterations'].every((f) => JSON.stringify(stats[f]) === JSON.stringify(expect[f]));
      const table = new Array(states.length);
      // The audit checks every action label, payoff, weight and private-card
      // remap between the two trees while it reads the peer's strategy.
      audit(c, snapshot, { ...game, versus: (read) => game.versus((s) => (table[index.get(key(s))] = read(s))) }, false, true);
      run.close();
      if (!same) return { reproduced: false, field: 'self-reported values' };
      return { reproduced: true, shared: score(table), selfAgain: stats };
    },
  };
}

// ------------------------------------------------------- OpenSolver export
// A line-oriented session with the solver's text interface.
function openSession(binary) {
  const child = spawn(binary, [], { cwd: dirname(binary), stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: process.env.PATH, LC_ALL: 'C' } });
  let rest = '';
  let segment = [];
  const ready = [];
  let wake = null;
  let ended = false;
  child.stdout.setEncoding('latin1');
  child.stdout.on('data', (chunk) => {
    const parts = (rest + chunk).split('\n');
    rest = parts.pop();
    for (const line of parts) {
      if (line === 'is_ready ok!') {
        ready.push(segment);
        segment = [];
      } else segment.push(line);
    }
    wake?.();
  });
  child.stdout.on('end', () => {
    ended = true;
    wake?.();
  });
  return {
    /** Send commands; each is answered up to its own "is_ready ok!". */
    send(commands) {
      child.stdin.write(commands.map((c) => c + '\nis_ready\n').join(''));
    },
    async next() {
      while (!ready.length) {
        assert.ok(!ended, 'OpenSolver stopped answering');
        await new Promise((r) => (wake = r));
      }
      return ready.shift();
    },
    close() {
      child.stdin.end('exit\n');
    },
  };
}

/**
 * OpenSolver's average strategy at every decision of the shared evaluator's
 * tree, as that evaluator's policy table. Nothing is approximated: each row
 * is the solver's own number for that hand, action and runout. On the way,
 * at every decision of every runout: the actions and their order, the chips
 * both seats have put in after each action, the board, and which hands are
 * live must all equal Riffle's. Every chance node reached must deal exactly
 * the cards not yet on the board.
 */
async function openExport(binary, tree, states, cardName, iterations) {
  const c = tree.config;
  const first = c.board.split(' ');
  const s = openSession(binary);
  const one = async (command) => (s.send([command]), s.next());
  // The lines end at their last bet, as scripts/panel60-open.py sends them.
  const lines = [];
  for (const line of tree.lines) {
    let last = -1;
    line.forEach((v, i) => {
      if (v > (i ? line[i - 1] : 0)) last = i;
    });
    const cut = line.slice(0, last + 1).join(' ');
    if (last >= 0 && !lines.includes(cut)) lines.push(cut);
  }
  const setup = ['set_range OOP ' + c.oop, 'set_range IP ' + c.ip, 'set_board ' + first.join(''), `set_pot 0 0 ${c.pot}`, `set_eff_stack ${c.stack}`,
    ...lines.map((x) => 'add_line ' + x), `set_threads ${tree.threads}`, 'build_tree', 'set_info_freq 1000000'];
  s.send(setup);
  for (const command of setup) {
    const answer = await s.next();
    assert.ok(answer.some((x) => x.endsWith(' ok!')) && !answer.some((x) => /ERROR|failed|too long/i.test(x)), command.slice(0, 40) + ': ' + answer.join(' '));
  }
  const solved = (await one(`go ${iterations} steps\nwait_for_solver`)).concat(await one('calc_results'));
  const value = (name) => Number(solved.findLast((x) => x.startsWith(name + ': ')).split(': ')[1]);
  const self = { ev: [value('EV OOP'), value('EV IP')], floorEV: [c.pot - value("IP's MES"), c.pot - value("OOP's MES")], exploitability: value('Exploitable for'),
    iterations: Number((await one('show_iters')).at(-1)) };
  assert.equal(Number((await one('show_effective_stack')).at(-1)), c.stack);
  const order = new Map((await one('show_hand_order'))[0].trim().split(' ').map((h, i) => [[h.slice(0, 2), h.slice(2)].sort().join(''), i]));
  assert.equal(order.size, 1326);
  const hands = new WeakMap();
  const table = new Array(states.length);
  const seen = new Set();
  let checked = { decisions: 0, chanceNodes: 0, rows: 0 };
  // Where a state sits in OpenSolver's tree, and what each of its actions must lead to.
  const locate = (state) => {
    let id = 'r:0', base = 0, owed = 0, paid = 0, board = [...first];
    const splits = [];
    for (const token of state.path) {
      if (/^[2-9TJQKA][shdc]$/.test(token)) {
        splits.push([id, [...board]]);
        id += ':' + token;
        board.push(token);
        base = paid = owed;
      } else if (token === 'check' || token === 'call') {
        id += ':c';
        paid = owed;
      } else {
        const total = base + Number(token.split(' ').at(-1));
        id += ':b' + total;
        [paid, owed] = [owed, total];
      }
    }
    // Chips in so far: the actor has `paid`, the other seat `owed`.
    const invested = state.player === 0 ? [paid, owed] : [owed, paid];
    const children = state.actions.map((action) => {
      const after = [...invested];
      if (action === 'fold') return [id + ':f', after];
      if (action === 'check' || action === 'call') return (after[state.player] = owed), [id + ':c', after];
      const total = base + Number(action.split(' ').at(-1));
      return (after[state.player] = total), [id + ':b' + total, after];
    });
    return { id, board, splits, children };
  };
  const BATCH = 64;
  for (let from = 0; from < states.length; from += BATCH) {
    const batch = states.slice(from, from + BATCH).map((state, k) => ({ state, at: from + k, ...locate(state) }));
    const asked = [];
    for (const b of batch) {
      for (const [split, board] of b.splits)
        if (!seen.has(split)) {
          seen.add(split);
          asked.push(['split', board]);
          s.send(['show_children ' + split]);
        }
      asked.push(['children', b], ['strategy', b]);
      s.send(['show_children ' + b.id, 'show_strategy ' + b.id]);
    }
    for (const [kind, b] of asked) {
      const answer = await s.next();
      if (kind === 'split') {
        // b is the board before the deal: one child per card not on it.
        const dealt = answer.filter((x, i) => i && /^child \d+:$/.test(answer[i - 1])).map((x) => x.split(':').at(-1));
        assert.equal(dealt.length, 52 - b.length, 'chance node deals the wrong number of cards');
        assert.ok(new Set(dealt).size === dealt.length && dealt.every((x) => /^[2-9TJQKA][shdc]$/.test(x) && !b.includes(x)), 'chance node deals a board card');
        checked.chanceNodes++;
      } else if (kind === 'children') {
        const blocks = [];
        answer.forEach((x, i) => {
          if (/^child \d+:$/.test(x)) blocks.push({ id: answer[i + 1], board: answer[i + 3].trim(), chips: answer[i + 4].trim().split(' ').map(Number) });
        });
        assert.deepEqual(blocks.map((x) => x.id).sort(), b.children.map((x) => x[0]).sort(), 'actions differ at ' + b.id);
        b.rowOf = b.children.map(([id, after]) => {
          const k = blocks.findIndex((x) => x.id === id);
          assert.deepEqual(blocks[k].chips, [...after, c.pot], 'chips differ after ' + id);
          assert.equal(blocks[k].board, b.board.join(' '), 'board differs at ' + id);
          return k;
        });
        checked.decisions++;
      } else {
        const { state } = b;
        assert.equal(answer.length, state.actions.length, 'strategy rows at ' + b.id);
        let where = hands.get(state.hands);
        if (!where) hands.set(state.hands, (where = state.hands.map((h) => order.get(h.map(cardName).sort().join('')))));
        const a = state.actions.length;
        const rows = answer.map((x) => x.trim().split(' '));
        const mix = new Float64Array(state.hands.length * a);
        // Card removal: every hand Riffle holds here has a full distribution, and no other hand has any.
        let live = 0;
        for (let i = 0; i < 1326; i++) if (rows.some((r) => r[i] !== '0')) live++;
        assert.equal(rows[0].length, 1326);
        assert.equal(live, state.hands.length, 'live hands differ at ' + b.id);
        where.forEach((at, j) => {
          let sum = 0;
          for (let i = 0; i < a; i++) sum += mix[j * a + i] = Number(rows[b.rowOf[i]][at]);
          assert.ok(Math.abs(sum - 1) < 1e-5, 'strategy does not sum to one at ' + b.id);
        });
        table[b.at] = mix;
        checked.rows += state.hands.length;
      }
    }
  }
  s.close();
  return { table, self, checked };
}

function rows(file) {
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)) : [];
}

async function scoreAll(file, o) {
  const { trees, digest } = load(file, o.ids);
  const set = engines(o);
  const out = join(o.out, 'shared.ndjson');
  const observed = [...rows(join(o.out, 'raw.ndjson')), ...rows(join(o.out, 'ladder.ndjson'))].filter((r) => r.status === 'ok' && r.treesSha256 === digest);
  const have = new Set(rows(out).map((r) => [r.tree, r.engine, r.iterations].join('|')));
  const evaluatorSha = sha(resolve(REPO, 'research/solver/wide.ts'));
  for (const tree of trees) {
    // Policies are deterministic in the update count, so one score serves
    // every observation of that engine that stopped at the same count.
    const wanted = new Map();
    for (const r of observed.filter((x) => x.tree === tree.id)) {
      // OpenSolver's rows are scored only when its binary is given.
      if (r.engine === 'peer' && tree.peer !== 'poker-flopsolve' && !o['open-bin']) continue;
      const id = [r.tree, r.engine, r.iterations].join('|');
      if (!have.has(id) && !wanted.has(id)) wanted.set(id, r);
    }
    if (!wanted.size) continue;
    const start = performance.now();
    const judge = await evaluator(tree);
    console.error(`${tree.id}: evaluator ready, ${judge.states.length} decisions, ${((performance.now() - start) / 1000).toFixed(1)} s`);
    for (const r of wanted.values()) {
      const t = performance.now();
      let result;
      try {
        const expect = { ...r.self, iterations: r.iterations };
        if (r.engine !== 'peer') result = await judge.riffle(set[r.engine], r.iterations, expect);
        else if (tree.peer === 'poker-flopsolve') result = await judge.peer(r.iterations, expect);
        else result = await judge.open(resolve(o['open-bin']), r.iterations, expect);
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
      console.error(`${tree.id} ${r.engine} at ${r.iterations} updates: ` + (result.reproduced ? `shared ${(100 * result.shared.exploitability / tree.config.pot).toFixed(4)}% of pot, self-reported ${(100 * r.self.exploitability / tree.config.pot).toFixed(4)}%` : 'not reproduced (' + result.field + ')'));
    }
  }
}

// ------------------------------------------------------------------ ladder
async function ladder(file, o) {
  const { data, trees, digest } = load(file, o.ids);
  if (data.purpose === 'panel') assert.ok(o['measure-panel'], 'This is the frozen panel. Pass --measure-panel to run solvers on it.');
  const set = engines(o);
  const cap = Number(o['max-updates'] ?? 1024);
  const hashes = { 'v3.0.0': sha(set['v3.0.0'].binary), candidate: sha(set.candidate.binary), peer: 'poker-flopsolve@' + FLOPSOLVE };
  mkdirSync(o.out, { recursive: true });
  const file2 = join(o.out, 'ladder.ndjson');
  const done = new Set(rows(file2).map((r) => [r.tree, r.engine, r.targetIterations].join('|')));
  for (const tree of trees.filter((t) => t.peer === 'poker-flopsolve' || o['all-trees']))
    for (const name of Object.keys(set).filter((name) => name !== 'peer' || tree.peer === 'poker-flopsolve'))
      for (let updates = 8; updates <= cap; updates *= 2) {
        if (done.has([tree.id, name, updates].join('|'))) continue;
        const result = measure({ ...set[name], config: tree.config, iterations: updates, budgetMs: 0, threads: tree.threads }, 600000);
        const line = { ...row(tree, name, set[name], 'ladder', { ...finish(tree, 'ladder', result) }), targetIterations: updates, binarySha256: hashes[name], treesSha256: digest, purpose: data.purpose, host: host() };
        appendFileSync(file2, JSON.stringify(line) + '\n');
        console.error(`${tree.id} ${name} ${updates} updates: ` + (line.status === 'ok' ? `${(100 * line.self.exploitability / tree.config.pot).toFixed(4)}% of pot (self-reported), clock ${line.clockMs.toFixed(0)} ms` : line.status));
        if (line.status !== 'ok' || line.self.exploitability <= TARGET * tree.config.pot) break;
      }
}

if (process.argv[1] === HERE) {
  const [command, ...rest] = process.argv.slice(2);
  const o = options(rest);
  if (command === 'observe') await observe();
  else if (command === 'validate') await validate(o._[0]);
  else if (command === 'run') await run(o._[0], o);
  else if (command === 'score') await scoreAll(o._[0], o);
  else if (command === 'ladder') await ladder(o._[0], o);
  else {
    console.error('Usage: node --import tsx scripts/panel60-run.mjs validate|run|score|ladder TREES.json [options]');
    process.exitCode = 2;
  }
}
