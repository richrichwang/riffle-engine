import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solveWideFlop, type WideFlopConfig } from './wide.js';

const near = (a: number, b: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(a - b) <= tolerance, a + ' vs ' + b);

test('A full wide solve weights the observed policy by t⁴ and retains a cubic control', () => {
  // With only forced checks after the flop and a uniform first response,
  // betting 50 wins 50 immediately half the time and doubles the showdown
  // stake otherwise. It beats checking by 25 regardless of hand equity.
  // Thus first-pass check probability is 1/2 and second-pass is exactly 0.
  const later: WideFlopConfig['turn'] = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 };
  const game: WideFlopConfig = {
    board: 'Js 7c 3h',
    oop: 'AsAd',
    ip: 'KcKh',
    pot: 100,
    stack: 350,
    iterations: 2,
    betSizes: [[0.5], []],
    raiseSizes: [],
    maxRaises: 0,
    turn: later,
    river: later,
  };
  for (const backend of ['wasm', 'typescript'] as const) {
    const normal = solveWideFlop({ ...game, backend });
    const cubic = solveWideFlop({ ...game, backend, averaging: 'cubic' });
    assert.equal(normal.averaging, 'accelerated');
    assert.equal(cubic.averaging, 'cubic');
    assert.equal(normal.negativeRetention, 0.5);
    assert.equal(cubic.negativeRetention, 0.2);
    assert.deepEqual(normal.actions, ['check', 'bet 50']);
    near(normal.rows[0].mix[0], 0.5 / (1 + 2 ** 4));
    near(cubic.rows[0].mix[0], 0.5 / (1 + 2 ** 3));
  }
});

type Engine = {
  elapsedMs: number;
  ev: number[];
  exploitability: number;
  negativeRetention: number;
  averaging: string;
};
type Report = {
  pot: number;
  runouts: number;
  policies: number;
  mismatchPct: number;
  withinTwoPercent: boolean;
  withinFivePercent: boolean;
  legacy: Engine;
  current: Engine;
  peer: Engine;
  legacyVsPeer?: Comparison;
  currentVsPeer?: Comparison;
  cubicVsPeer?: Comparison;
  acceleratedVsPeer?: Comparison;
};
type Comparison = {
  edge: number;
  judgeEdge: number;
  versus: number[];
  edgeByStreet: number[];
  subsetEdges: number[];
};

test('The recorded clock spreads, both seats and all six street orders reconcile independently', () => {
  for (const [name, count] of [
    ['flop11.ndjson', 6],
    ['flop11-pilot.ndjson', 4],
    ['flop11-control.ndjson', 1],
  ] as const) {
    const rows = readFileSync(new URL(name, import.meta.url), 'utf8')
      .trim()
      .split('\n');
    assert.equal(rows.length, count);
    for (const line of rows) {
      const row: Report = JSON.parse(line);
      assert.equal(row.runouts, 2352);
      assert.equal(row.policies, 56842);
      if (row.currentVsPeer) {
        const durations = [row.current, row.peer, row.legacy].map((s) => s.elapsedMs);
        const spread = 100 * (Math.max(...durations) / Math.min(...durations) - 1);
        near(row.mismatchPct, spread);
        assert.equal(row.withinFivePercent, spread <= 5);
        if (name === 'flop11.ndjson') assert.equal(row.withinTwoPercent, spread <= 2);
        assert.equal(row.current.averaging, 'accelerated');
        assert.equal(row.current.negativeRetention, name === 'flop11.ndjson' ? 0.5 : 0.2);
      }
      const pairs = row.currentVsPeer
        ? [row.legacyVsPeer, row.currentVsPeer]
        : [row.cubicVsPeer, row.acceleratedVsPeer];
      for (const pair of pairs) {
        assert.ok(pair);
        const { edge, judgeEdge, versus, edgeByStreet, subsetEdges } = pair;
        near((versus[0] + versus[1] - row.pot) / 2, edge, 1e-10);
        near(judgeEdge, edge, 1e-4);
        near(subsetEdges[7], judgeEdge);
        near(subsetEdges[0], 0);
        const totals = [0, 0, 0];
        for (const order of [
          [0, 1, 2],
          [0, 2, 1],
          [1, 0, 2],
          [1, 2, 0],
          [2, 0, 1],
          [2, 1, 0],
        ]) {
          let mask = 0;
          for (const street of order) {
            const next = mask | (1 << street);
            totals[street] += subsetEdges[next] - subsetEdges[mask];
            mask = next;
          }
        }
        for (let i = 0; i < 3; i++) near(totals[i] / 6, edgeByStreet[i], 1e-10);
      }
    }
  }
});

test('Sensitivity keeps the Riffle policy fixed and grants the peer 5% more iterations rounded up', () => {
  const records = (file: string) =>
    readFileSync(new URL(file, import.meta.url), 'utf8')
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x));
  const timed = records('flop11.ndjson');
  const checked = records('flop11-sensitivity.ndjson');
  assert.equal(checked.length, timed.length);
  for (const [i, row] of checked.entries()) {
    const ref = timed[i];
    assert.equal(row.board, ref.board);
    assert.equal(row.iterations, ref.current.iterations);
    assert.equal(row.peerIterations, ref.peer.iterations + Math.ceil(ref.peer.iterations / 20));
    near(row.exploitability, ref.current.exploitability);
    near(row.originalEdge, ref.currentVsPeer.edge);
    near((row.versus[0] + row.versus[1] - row.pot) / 2, row.edge);
    assert.ok(row.edge >= -row.exploitability - 1e-4 && row.edge <= row.peerGap + 1e-4);
  }
});
