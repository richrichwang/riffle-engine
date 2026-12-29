// node --import tsx scripts/native-bench.mjs > research/solver/native-results.ndjson
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism, cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildNative, solveRiverBatchNative } from '../research/solver/native.ts';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { evaluateArena } from '../research/solver/arena.ts';
import { toSpot } from '../research/solver/lab.ts';
import { cardName } from '../shared/analyzer.ts';
import { equivalent, flopsolve, riffle } from './compare-river.mjs';

// Fixed, weighted synthetic ranges. Every runout removes its public cards.
// Represent two widths of a low-action river. No fitted player data.
const templates = [
  {
    name: 'medium',
    oop: '22-TT,JJ:25%,A2s-AJs,AQs:50%,K5s-KQs,Q7s-QJs,J7s-JTs,T7s-T9s,97s,98s,86s,87s,75s,76s,65s,54s,ATo-AQo,KTo-KQo,QTo-QJo,JTo',
    ip: '55+,A2s+,K8s+,Q9s+,J9s+,T9s,98s,87s,76s,65s,ATo+,KTo+,QTo+,JTo',
    pot: 100,
    stack: 350,
    bets: [0.5, 1, 1.5],
    raises: [1],
    cap: 1,
  },
  {
    name: 'wide',
    oop: '22-TT,JJ:50%,QQ:25%,A2s-AJs,AQs:50%,K2s-KQs,Q3s-QJs,J5s-JTs,T6s-T9s,95s-98s,85s-87s,74s-76s,64s,65s,53s,54s,43s,A2o-AJo,AQo:50%,K8o-KQo,Q9o-QJo,J9o-JTo,T8o,T9o,98o,87o:50%',
    ip: '22+,A2s+,K2s+,Q2s+,J3s+,T5s+,95s+,85s+,74s+,64s+,53s+,43s,A2o+,K7o+,Q8o+,J8o+,T8o+,98o,87o:50%,76o:50%',
    pot: 100,
    stack: 650,
    bets: [0.5, 1, 1.5],
    raises: [1],
    cap: 1,
  },
];
const seed = 9624013;
let state = seed;
const games = [];
for (let round = 0; round < 8; round++) {
  const deck = Array.from({ length: 52 }, (_, i) => cardName(i));
  const cards = [];
  for (let i = 0; i < 5; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    cards.push(deck.splice(Math.floor((state / 2 ** 32) * deck.length), 1)[0]);
  }
  for (const template of templates) games.push({ ...template, board: cards.join(' ') });
}

const iterations = 500;
const repeats = process.argv.includes('--quick') ? 1 : 5;
const settings = { averaging: 'adaptive' };
const print = (value) => console.log(JSON.stringify(value));
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const dir = mkdtempSync(join(tmpdir(), 'riffle-bench-'));
try {
  const binary = buildNative(join(dir, 'solver'));
  print({
    type: 'settings',
    templates,
    seed,
    iterations,
    repeats,
    warmups: repeats === 1 ? 0 : 1,
    node: process.version,
    peer: 'poker-flopsolve@0.5.0 f64',
    settings,
    cpu: cpus()[0].model,
    available: availableParallelism(),
    compiler: execFileSync(process.env.CXX || 'c++', ['--version'], { encoding: 'utf8' }).split(
      '\n',
    )[0],
  });
  function batch(threads, steps = iterations, options = settings) {
    const spots = games.map((game) =>
      toSpot({
        ...game,
        betSizes: [game.bets, game.bets],
        raiseSizes: game.raises,
        maxRaises: game.cap,
      }),
    );
    return solveRiverBatchNative(spots, steps, { binary, threads, ...options });
  }
  const run = {
    native1: () => batch(1),
    native4: () => batch(4),
    native1long: () => batch(1, 2000),
    wasm1: () => games.map((game) => riffle(game, iterations, solveRiverWasm).sol),
    peer1: () => games.map((game) => flopsolve(game, iterations, 'f64')),
  };
  const names = Object.keys(run);
  const timings = Object.fromEntries(names.map((name) => [name, []]));
  const last = {};
  for (let round = repeats === 1 ? 0 : -1; round < repeats; round++) {
    for (let i = 0; i < names.length; i++) {
      const name = names[(round + i + names.length) % names.length];
      const start = performance.now();
      last[name] = run[name]();
      const elapsed = performance.now() - start;
      if (round >= 0) timings[name].push(Number(elapsed.toFixed(2)));
    }
  }
  const medianMs = Object.fromEntries(names.map((name) => [name, median(timings[name])]));
  print({ type: 'timings', timings, medianMs, speedup: medianMs.native1 / medianMs.native4 });
  const balanced = batch(1, iterations, { averaging: 'balanced' });
  for (const [i, game] of games.entries()) {
    const wasm = last.wasm1[i];
    for (const result of [last.native1[i], last.native4[i]]) {
      assert.equal(result.iterations, iterations);
      assert.deepEqual(result.ev, wasm.ev);
      assert.deepEqual(result.floorEV, wasm.floorEV);
      assert.equal(result.exploitability, wasm.exploitability);
      for (const d of wasm.decisions) assert.deepEqual(result.strategy(d), wasm.strategy(d));
    }
    const peer = last.peer1[i],
      native = last.native4[i];
    const rows = equivalent(native, peer.sol);
    const deeper = last.native1long[i];
    assert.equal(deeper.iterations, 2000);
    const { deals, hands, profiles, matrix } = evaluateArena(native, [
      { name: 'Native', strategy: native.strategy },
      { name: 'peer', strategy: (d) => rows[d.id] },
      { name: 'native1long', strategy: deeper.strategy },
      { name: 'balanced', strategy: balanced[i].strategy },
    ]);
    assert.equal(peer.sol.iterations, iterations);
    assert.ok(Math.abs(profiles[3].exploitability - balanced[i].exploitability) < 1e-8);
    assert.ok(Math.abs(profiles[2].exploitability - deeper.exploitability) < 1e-8);
    assert.ok(Math.abs(profiles[0].exploitability - native.exploitability) < 1e-8);
    assert.ok(Math.abs(profiles[1].exploitability - peer.gap) < 1e-8);
    assert.ok(Math.abs(profiles[1].selfEV[0] - peer.ev) < 1e-8);
    print({
      type: 'board',
      board: game.board,
      range: game.name,
      hands,
      deals,
      nativeGap: native.exploitability,
      peerGap: peer.gap,
      edge: matrix[0][1].edge,
      native2000Gap: deeper.exploitability,
      edge2000: matrix[2][1].edge,
      balancedGap: balanced[i].exploitability,
      balancedEdge: matrix[3][1].edge,
    });
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
