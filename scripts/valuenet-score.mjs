// Value-network test harness (research/solver/valuenet.md).
//
//   node --import ./scripts/ts-plain.mjs scripts/valuenet-score.mjs TREES.json --out DIR \
//        --native NATIVE --valuenet VALUENET [--net NET.txt] [--ids A,B] \
//        [--exact 4,8,16,32,64,128,256] [--limited 25,50,100,200] [--leaves net,equity] \
//        [--oracle LEAF_UPDATES:UPDATES] [--resolve 300] [--graft] [--label TEXT]
//
// For every tree it scores, in Riffle's shared evaluator (the TypeScript
// replay of the full physical tree used by scripts/panel60-run.mjs):
//
//   exact      the native solver on the whole tree, at each update count
//   net        the depth-limited solve of the first street with the network
//              where the next card is dealt, completed with exact solves of
//              the later streets for the ranges its strategy brings there
//   equity     the same with a check-down in place of the network
//   oracle     the same with an exact solve as the leaf (slow reference)
//   resolved   the exact solver's own first-street strategy at its largest
//              update count, completed the same way
//   ARM+exact  with --graft, on turn trees: a depth-limited first-street
//              strategy over the later-street strategies of the largest exact
//              solve. The completion by fresh solves is not safe against a
//              first-street deviation; this is a second upper bound on what
//              the first-street strategy itself gives up.
//
// A turn tree's exact rows are scored in the shared evaluator from a full
// export. A flop tree has too many decisions to export at every update
// count, so its exact rows carry the solver's own report (`scoredBy`).
//
// One NDJSON row per scored profile in DIR/rows.ndjson. Times come from the
// solver processes themselves: `clockMs` is setup plus training, the same
// quantity for both solvers. It excludes the completion, reported beside it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = resolve(fileURLToPath(import.meta.url), '../..');
const here = (file) => import(pathToFileURL(resolve(REPO, file)).href);
const isCard = (x) => /^[2-9TJQKA][shdc]$/.test(x);

function options(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) out._.push(argv[i]);
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
    else out[argv[i].slice(2)] = true;
  }
  return out;
}
const numbers = (text) => String(text).split(/[,:]/).filter(Boolean).map(Number);
const menusOf = (c) => (c.turn ? [c, c.turn, c.river] : [c, c.river]);

/** Every decision with a choice on every physical runout, and a scorer for complete tables. */
async function evaluator(c) {
  const { solveWideFlop, solveWideTurn } = await here('research/solver/wide.ts');
  const { cardName } = await here('shared/analyzer.ts');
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
  const index = new Map();
  const states = [];
  const named = new Map();
  game.replay((s) => {
    const id = key(s);
    if (!index.has(id)) {
      index.set(id, states.length);
      // Many decisions share one hand list: name it once.
      let names = named.get(s.hands);
      if (!names) named.set(s.hands, (names = { list: s.hands.map((h) => h.map(cardName).join('')) }));
      states.push({ path: path(s), names, player: s.player, actions: [...s.actions] });
    }
    return null;
  });
  const score = (table) =>
    game.replay((s) => {
      const mix = table[index.get(key(s))];
      assert.ok(mix && mix.length === s.hands.length * s.actions.length, 'policy is missing a decision');
      return mix;
    });
  return { states, score };
}

/** Copy solver rows (combination name, then one probability per action) into the evaluator's order. */
function fill(table, states, members, policies) {
  assert.equal(policies.length, members.length);
  policies.forEach((node, i) => {
    const state = states[members[i]];
    assert.equal(node.player, state.player);
    assert.deepEqual(node.actions, state.actions);
    const order = (state.names.order ??= new Map(state.names.list.map((name, j) => [name, j])));
    const a = state.actions.length;
    const mix = new Float32Array(order.size * a);
    let seen = 0;
    for (const [combo, ...probs] of node.rows) {
      const j = order.get(combo);
      if (j === undefined) continue;
      assert.equal(probs.length, a);
      mix.set(probs, j * a);
      seen++;
    }
    assert.equal(seen, order.size, 'a hand has no strategy row');
    table[members[i]] = mix;
  });
}

/** Later streets for a table that holds the first street: for each first-street line that deals
 * a card (and, from a flop, for each turn card), solve what follows exactly for the two ranges
 * the first-street strategies bring there. */
function complete({ c, states, table, ranges, solveWideNative, native, iterations }) {
  const flop = !!c.turn;
  const root = new Map();
  const groups = new Map();
  states.forEach((s, k) => {
    const at = s.path.findIndex(isCard);
    if (at < 0) return root.set(s.path.join('/'), k);
    const line = s.path.slice(0, at);
    const id = line.join('/') + (flop ? '/' + s.path[at] : '');
    if (!groups.has(id)) groups.set(id, { line, card: s.path[at], members: [] });
    groups.get(id).members.push(k);
  });
  const reaches = new Map();
  const reachOf = (line) => {
    const id = line.join('/');
    if (reaches.has(id)) return reaches.get(id);
    const reach = ranges.map((r) => r.map((h) => h.weight));
    for (let i = 0; i < line.length; i++) {
      const k = root.get(line.slice(0, i).join('/'));
      if (k === undefined) continue; // a decision without a choice
      const s = states[k];
      const a = s.actions.indexOf(line[i]);
      assert.ok(a >= 0 && table[k], 'first-street strategy is missing a decision');
      assert.deepEqual(s.names.list, ranges[s.player].map((h) => h.name));
      for (let j = 0; j < s.names.list.length; j++) reach[s.player][j] *= table[k][j * s.actions.length + a];
    }
    reaches.set(id, reach);
    return reach;
  };
  const stats = { solves: 0, clockMs: 0, worstExploitabilityPct: 0, unreached: 0 };
  for (const { line, card, members } of groups.values()) {
    const owed = line.reduce((x, a) => {
      const m = /^(?:bet|raise to) (\d+)$/.exec(a);
      return m ? Number(m[1]) : x;
    }, 0);
    const text = reachOf(line).map((r, p) => {
      const live = ranges[p].map((h, j) => (flop && h.name.includes(card) ? -1 : j)).filter((j) => j >= 0);
      const top = Math.max(...live.map((j) => r[j]));
      if (!(top > 1e-30)) stats.unreached++;
      return live.map((j) => ranges[p][j].name + ':' + Math.max(top > 1e-30 ? r[j] / top : ranges[p][j].weight, 1e-6).toFixed(9)).join(',');
    });
    const below = flop
      ? { board: c.board + ' ' + card, ...c.turn, inspect: members.map((k) => states[k].path.slice(line.length + 1)) }
      : { board: c.board, betSizes: [[], []], raiseSizes: [], maxRaises: 0, inspect: members.map((k) => ['check', 'check', ...states[k].path.slice(line.length)]) };
    const pot = c.pot + 2 * owed;
    const out = solveWideNative({ ...below, oop: text[0], ip: text[1], pot, stack: c.stack - owed, river: c.river, iterations }, { binary: native, threads: 1 });
    fill(table, states, members, out.policies);
    stats.solves++;
    stats.clockMs += out.clock;
    stats.worstExploitabilityPct = Math.max(stats.worstExploitabilityPct, (100 * out.exploitability) / pot);
  }
  return stats;
}

function limitedRun(binary, c, iterations, leaf) {
  const list = (v) => v.join(',');
  const request = [
    c.board, c.oop, c.ip, c.pot, c.stack, iterations, 0,
    ...menusOf(c).flatMap((m) => [list(m.betSizes[0]), list(m.betSizes[1]), list(m.raiseSizes), m.maxRaises]),
    leaf, 1,
  ];
  return JSON.parse(execFileSync(binary, ['solve'], { input: request.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28 }));
}

async function main() {
  const o = options(process.argv.slice(2));
  for (const key of ['out', 'native', 'valuenet']) assert.ok(o[key], 'missing --' + key);
  const data = JSON.parse(readFileSync(o._[0], 'utf8'));
  const want = o.ids ? new Set(o.ids.split(',')) : null;
  const trees = (data.trees ?? data.panel).filter((t) => !want || want.has(t.id));
  assert.ok(trees.length, 'no tree selected');
  const exactRungs = numbers(o.exact ?? '4,8,16,32,64,128,256');
  const limitedRungs = numbers(o.limited ?? '25,50,100,200');
  const leaves = (o.leaves ?? (o.net ? 'net,equity' : 'equity')).split(',').filter(Boolean);
  const resolveIterations = Number(o.resolve ?? 300);
  const graft = !!o.graft;
  const native = resolve(o.native), valuenet = resolve(o.valuenet);
  const net = o.net ? resolve(o.net) : null;
  mkdirSync(o.out, { recursive: true });
  const file = join(o.out, 'rows.ndjson');
  const { solveWideNative } = await here('research/solver/native.ts');
  const { rangeFromText } = await here('research/solver/ranges.ts');
  const { cardId, cardName } = await here('shared/analyzer.ts');
  for (const tree of trees) {
    const c = tree.config;
    const flop = !!c.turn;
    const { states, score } = await evaluator(c);
    const board = c.board.split(' ').map(cardId);
    const ranges = [c.oop, c.ip].map((text) => rangeFromText(text, board).map(({ hand, weight }) => ({ name: hand.map(cardName).join(''), weight })));
    const firstStates = states.map((s, k) => (s.path.some(isCard) ? -1 : k)).filter((k) => k >= 0);
    const emit = (arm, iterations, run, scored, extra = {}) => {
      const row = {
        tree: tree.id, street: flop ? 'flop' : 'turn', arm, label: o.label ?? null, iterations, pot: c.pot, stack: c.stack,
        hands: ranges.map((r) => r.length), decisions: states.length, firstStreetDecisions: firstStates.length,
        setupMs: run?.setup ?? null, clockMs: run?.clock ?? null, peakKiB: run?.peakKiB ?? null,
        exploitabilityPct: (100 * scored.exploitability) / c.pot, ev: scored.ev, floorEV: scored.floorEV,
        ...extra, at: new Date().toISOString(),
      };
      appendFileSync(file, JSON.stringify(row) + '\n');
      console.error(`${tree.id} ${arm} ${iterations}: ${row.exploitabilityPct.toFixed(4)}% of pot` + (run ? `, clock ${run.clock.toFixed(1)} ms, peak ${run.peakKiB} KiB` : ''));
    };
    const completion = (table) => complete({ c, states, table, ranges, solveWideNative, native, iterations: resolveIterations });
    // The exact solver on the whole tree.
    let last = null;
    for (const iterations of exactRungs) {
      const members = flop ? firstStates : states.map((_, k) => k);
      const out = solveWideNative({ ...c, iterations, budgetMs: 0, inspect: members.map((k) => states[k].path) }, { binary: native, threads: 1 });
      const table = new Array(states.length);
      fill(table, states, members, out.policies);
      const self = { exploitability: out.exploitability, ev: out.ev, floorEV: out.floorEV };
      emit('exact', iterations, out, flop ? self : score(table), { scoredBy: flop ? 'solver' : 'shared', selfExploitabilityPct: (100 * out.exploitability) / c.pot });
      last = { iterations, table };
    }
    // Its first-street strategy with the later streets solved again: what the completion costs.
    if (last) {
      const table = new Array(states.length);
      for (const k of firstStates) table[k] = last.table[k];
      const stats = completion(table);
      emit('resolved', last.iterations, null, score(table), { scoredBy: 'shared', completion: stats });
    }
    // Depth-limited solves.
    const arms = leaves.map((leaf) => [leaf, leaf === 'net' ? 'net ' + net : 'equity']);
    // --oracle LEAF:UPDATES, for example 80:100: an exact solve of 80 updates at every leaf
    // visit, for 100 updates of the first street.
    const [oracleLeaf, oracleUpdates] = o.oracle ? numbers(o.oracle) : [];
    if (o.oracle) arms.push(['oracle', `exact ${oracleLeaf} best`]);
    for (const [arm, leaf] of arms) {
      assert.ok(arm !== 'net' || net, 'missing --net');
      for (const iterations of arm === 'oracle' ? [oracleUpdates] : limitedRungs) {
        const out = limitedRun(valuenet, c, iterations, leaf);
        const table = new Array(states.length);
        const byPath = new Map(out.policies.map((p) => [p.path.join('/'), p]));
        const policies = firstStates.map((k) => byPath.get(states[k].path.join('/')));
        assert.ok(policies.every(Boolean), 'depth-limited solve is missing a decision');
        fill(table, states, firstStates, policies);
        const stats = completion(table);
        emit(arm, iterations, out, score(table), { scoredBy: 'shared', completion: stats, leafCalls: out.leafCalls, limitedEv: out.ev });
        // The same first-street strategy over the exact solve's own later streets.
        if (graft && last && !flop) {
          const grafted = last.table.slice();
          for (const k of firstStates) grafted[k] = table[k];
          emit(arm + '+exact', iterations, out, score(grafted), { scoredBy: 'shared', laterStreets: 'exact ' + last.iterations });
        }
      }
    }
  }
}

await main();
