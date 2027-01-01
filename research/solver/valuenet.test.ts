import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cardName } from '../../shared/analyzer.js';
import { solveWideNative } from './native.js';
import { solveWideTurn } from './wide.js';

// Depth-limited solving (valuenet.md). These tests need a local C++17
// compiler, like the other native tests.
const directory = mkdtempSync(join(tmpdir(), 'riffle-valuenet-'));
const binary = join(directory, 'valuenet');
const built = spawnSync(
  process.env.CXX || 'c++',
  [
    '-std=c++17',
    '-O2',
    '-ffp-contract=off',
    '-pthread',
    ...(process.platform === 'linux' && !(process.env.CXX || '').includes('clang') ? ['-fopenmp'] : []),
    fileURLToPath(new URL('valuenet.cpp', import.meta.url)),
    '-o',
    binary,
  ],
  { stdio: 'inherit' },
);
test.after(() => rmSync(directory, { recursive: true, force: true }));

const FEATURES = 37;
const river = { betSizes: [[0.5, 1], [0.5, 1]] as [number[], number[]], raiseSizes: [0.75], maxRaises: 1 };
const game = {
  board: 'Jh 8h 5s 7s',
  oop: 'JJ:0.25,88,77,55,AQs:0.5,JTs,98s,T9s,AK,KQ:0.75,QQ,TT,99:0.5,A5s,A4s,AhKh',
  ip: 'QQ+,TT,AJs,KJs,QJs,98s,76s:0.75,AQ,KQ:0.5,99,66,A2s,A3s,Ah4h',
  pot: 200,
  stack: 600,
  betSizes: [[0.5, 1], [0.75]] as [number[], number[]],
  raiseSizes: [1],
  maxRaises: 1,
};
type Game = typeof game & { river: typeof river; turn?: typeof river };

function limited(c: Game, iterations: number, leaf: string) {
  const list = (v: number[]) => v.join(',');
  const menus = c.turn ? [c, c.turn, c.river] : [c, c.river];
  const request = [
    c.board, c.oop, c.ip, c.pot, c.stack, iterations, 0,
    ...menus.flatMap((m) => [list(m.betSizes[0]), list(m.betSizes[1]), list(m.raiseSizes), m.maxRaises]),
    leaf, 1,
  ];
  return JSON.parse(execFileSync(binary, ['solve'], { input: request.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 27 })) as {
    iterations: number;
    ev: [number, number];
    leaves: number;
    leafCalls: number;
    policies: { path: string[]; player: 0 | 1; actions: string[]; rows: [string, ...number[]][] }[];
  };
}

/** A network file with random weights: enough to test the plumbing around a network. */
function randomNet(file: string, seed: number, kind = 'river', menu = '0.5,1/0.5,1/0.75/1') {
  let state = seed;
  const next = () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 0.6;
  const row = (n: number, f: () => number) => Array.from({ length: n }, f).join(' ');
  const sizes = [FEATURES, 8, 1];
  let text = `riffle-valuenet 1\nkind ${kind}\nmenu ${menu}\ninputs ${FEATURES}\nlayers ${sizes.length - 1}\n`;
  text += 'mean ' + row(FEATURES, () => 0.3) + '\nstd ' + row(FEATURES, () => 0.5) + '\n';
  for (let k = 0; k + 1 < sizes.length; k++)
    text += `${sizes[k]} ${sizes[k + 1]}\n${row(sizes[k] * sizes[k + 1], next)}\n${row(sizes[k + 1], next)}\n`;
  writeFileSync(file, text);
}

test('The value-network tool builds and still is the native solver', () => {
  assert.equal(built.status, 0);
  const c = { ...game, river, iterations: 40 };
  const a = solveWideNative(c, { binary });
  assert.ok(a.exploitability >= 0 && a.iterations === 40);
});

test('Board classes ignore suit labels', () => {
  const cls = (board: string) => Number(execFileSync(binary, ['class', board], { encoding: 'utf8' }));
  const base = cls('As Kd 7h 2c');
  assert.ok(base >= 0 && base < 20);
  assert.equal(cls('Ah Ks 7d 2c'), base);
  assert.equal(cls('2s 7c Kh Ad'), base);
  const boards = execFileSync(binary, ['boards', 'validation', '5', '11'], { encoding: 'utf8' }).trim().split('\n');
  assert.equal(boards.length, 5);
  for (const b of boards) assert.equal(cls(b), 0);
  for (const b of execFileSync(binary, ['boards', 'test', '5', '11'], { encoding: 'utf8' }).trim().split('\n'))
    assert.equal(cls(b), 10);
});

test('With no river betting the check-down leaf is exact: the depth-limited turn solve is an equilibrium of the whole tree', () => {
  const c: Game = { ...game, river: { betSizes: [[], []], raiseSizes: [], maxRaises: 0 } };
  const out = limited(c, 2000, 'equity');
  assert.ok(Math.abs(out.ev[0] + out.ev[1] - c.pot) < 1e-3 * c.pot);
  // Score its strategy in the shared evaluator: the TypeScript replay of the full physical tree.
  const reference = solveWideTurn({ ...c, iterations: 1, backend: 'typescript', suitIsomorphism: false });
  const byPath = new Map(out.policies.map((p) => [p.path.join('/'), p]));
  let used = 0;
  const shared = reference.replay((s) => {
    const node = byPath.get(s.line.join('/'));
    assert.ok(node && node.player === s.player);
    assert.deepEqual(node.actions, [...s.actions]);
    const order = new Map(node.rows.map(([name], j) => [name, j]));
    const mix = new Float64Array(s.hands.length * s.actions.length);
    s.hands.forEach((h, i) => {
      const row = node.rows[order.get(h.map(cardName).join(''))!];
      mix.set(row.slice(1) as number[], i * s.actions.length);
    });
    used++;
    return mix;
  });
  assert.ok(used > 0);
  console.log(`check-down leaf: exploitability ${shared.exploitability} of pot ${c.pot}`);
  assert.ok(shared.exploitability < 0.002 * c.pot, `exploitability ${shared.exploitability}`);
  // And the exact solver finds the same game value.
  const exact = solveWideNative({ ...c, iterations: 2000 }, { binary });
  assert.ok(exact.exploitability < 0.002 * c.pot);
  assert.ok(Math.abs(exact.ev[0] - shared.ev[0]) < 0.004 * c.pot, `${exact.ev[0]} against ${shared.ev[0]}`);
});

test('From a flop with no later betting the check-down over both cards to come gives the exact game value', () => {
  const none = { betSizes: [[], []] as [number[], number[]], raiseSizes: [] as number[], maxRaises: 0 };
  const c: Game = {
    ...game, board: 'Jh 8h 5s', oop: 'JJ,88,77:0.5,AQs,JTs,T9s,AK,KQ:0.75', ip: 'QQ+,TT,AJs,KJs,98s,76s:0.5,AQ',
    betSizes: [[1], [0.75]], raiseSizes: [], maxRaises: 0, turn: none, river: none,
  };
  const out = limited(c, 400, 'equity');
  assert.ok(out.leaves > 0 && out.leafCalls === 0);
  assert.ok(Math.abs(out.ev[0] + out.ev[1] - c.pot) < 1e-3 * c.pot);
  const exact = solveWideNative({ ...c, iterations: 400 }, { binary });
  console.log(`flop check-down ev ${out.ev[0]}, exact ev ${exact.ev[0]} (exploitability ${exact.exploitability}), pot ${c.pot}`);
  assert.ok(exact.exploitability < 0.002 * c.pot);
  assert.ok(Math.abs(out.ev[0] - exact.ev[0]) < 0.004 * c.pot, `${out.ev[0]} against ${exact.ev[0]}`);
});

test('Network leaves are zero-sum whatever the network says', () => {
  const file = join(directory, 'random.txt');
  for (const seed of [1, 2]) {
    randomNet(file, seed);
    const out = limited({ ...game, river }, 20, 'net ' + file);
    assert.ok(out.leaves > 0 && out.leafCalls === 21 * out.leaves);
    assert.ok(Math.abs(out.ev[0] + out.ev[1] - game.pot) < 2e-4 * game.pot, `values sum to ${out.ev[0] + out.ev[1]}`);
  }
  // From a flop the network is asked once per turn card, and the average is still zero-sum.
  const flopGame: Game = {
    ...game, board: 'Jh 8h 5s', oop: 'JJ,88,77:0.5,AQs,JTs,T9s,AK,KQ:0.75', ip: 'QQ+,TT,AJs,KJs,98s,76s:0.5,AQ',
    betSizes: [[0.5], [0.5]], raiseSizes: [], maxRaises: 0, turn: river, river,
  };
  randomNet(file, 3, 'turn', '0.5,1/0.5,1/0.75/1;0.5,1/0.5,1/0.75/1');
  const flop = limited(flopGame, 4, 'net ' + file);
  assert.ok(flop.leaves > 0 && flop.leafCalls === 5 * flop.leaves);
  assert.ok(Math.abs(flop.ev[0] + flop.ev[1] - game.pot) < 2e-4 * game.pot, `flop values sum to ${flop.ev[0] + flop.ev[1]}`);
  randomNet(file, 1);
  // A network trained for another river menu is refused.
  assert.throws(() => limited({ ...game, river: { ...river, raiseSizes: [1] } }, 2, 'net ' + file));
});

test('An exact river solve at the leaf gives the reference depth-limited solve', () => {
  const c: Game = { ...game, betSizes: [[1], [0.75]], raiseSizes: [], maxRaises: 0, river };
  const exact = solveWideNative({ ...c, iterations: 1500 }, { binary });
  const out = limited(c, 80, 'exact 40 best');
  console.log(`oracle ev ${out.ev[0]}, exact ev ${exact.ev[0]} (exploitability ${exact.exploitability}), pot ${c.pot}`);
  assert.ok(out.leafCalls === 81 * out.leaves);
  // Inside the depth-limited game the value is close to the exact game value.
  assert.ok(Math.abs(out.ev[0] - exact.ev[0]) < 0.02 * c.pot, `${out.ev[0]} against ${exact.ev[0]}`);
});

test('Training situations are reproducible and their labels are consistent', () => {
  const raw = join(directory, 'a.raw'), again = join(directory, 'b.raw'), rows = join(directory, 'a.f32');
  for (const file of [raw, again]) execFileSync(binary, ['gen', 'kind=river', 'split=validation', 'seed=5', 'count=2', 'threads=2', 'iterations=150', 'hands=30-60', 'out=' + file], { stdio: ['ignore', 'pipe', 'pipe'] });
  const a = readFileSync(raw), b = readFileSync(again);
  assert.equal(a.length, b.length);
  const summary = JSON.parse(execFileSync(binary, ['features', raw, rows], { encoding: 'utf8' }));
  assert.equal(summary.samples, 2);
  assert.equal(summary.columns, 9 + FEATURES);
  const data = new Float32Array(new Uint8Array(readFileSync(rows)).buffer);
  assert.equal(data.length, summary.rows * summary.columns);
  // Per situation, averaged over the two ranges: best-response values come
  // to the label's exploitability, a small positive number, and self-play
  // values to zero.
  const sums = new Map<number, { best: number; value: number; pairs: number; gap: number }>();
  for (let r = 0; r < summary.rows; r++) {
    const row = data.subarray(r * summary.columns, (r + 1) * summary.columns);
    assert.ok(row.every(Number.isFinite));
    const s = sums.get(row[0]) ?? { best: 0, value: 0, pairs: 0, gap: row[8] };
    const weight = row[3] * row[4];
    s.best += weight * row[6];
    s.value += weight * row[7];
    s.pairs += weight;
    sums.set(row[0], s);
    // The histogram of river outcomes and the two range summaries each sum to one.
    for (const from of [9, 22, 32]) {
      let total = 0;
      for (let k = 0; k < 10; k++) total += row[from + k];
      assert.ok(Math.abs(total - 1) < 1e-3);
    }
  }
  assert.equal(sums.size, 2);
  for (const s of sums.values()) {
    assert.ok(s.gap >= 0 && s.gap < 0.01, `label exploitability ${s.gap} of the pot`);
    assert.ok(Math.abs(s.value / s.pairs) < 1e-3, `self-play values sum to ${s.value / s.pairs}`);
    assert.ok(Math.abs(s.best / s.pairs - s.gap) < 1e-3, `${s.best / s.pairs} against ${s.gap}`);
  }
});
