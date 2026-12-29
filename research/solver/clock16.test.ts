import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { solveConfig, engineRequest } from './headless.js';
import { toSpot } from './lab.js';
import { solveRiverAuto } from './backend.js';
import { solveRiverWasm } from './wasm.js';
import { solveRiver, RiverTimeoutError, type RiverResult } from './river.js';

const data = (file: string) =>
  readFileSync(new URL(file + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

const config = {
  board: 'Qs 8s 9h Qh As',
  oop: 'AA:0.5,KK,JJ,AKs:0.5,QJs,76s,KJo:0.25',
  ip: 'QQ,99,66,AQs,KQs:0.5,JTs:0.25,54s,KTo:0.5',
  stack: 250,
  pot: 100,
  betSizes: [
    [0.4, 0.75, 1.5],
    [0.4, 0.75, 1.5],
  ] as [number[], number[]],
  raiseSizes: [0.5, 1],
  maxRaises: 1,
  iterations: 1_000_000,
};
const spot = toSpot(config);

function equalPolicy(a: RiverResult, b: RiverResult) {
  assert.equal(a.iterations, b.iterations);
  assert.deepEqual(a.ev, b.ev);
  assert.deepEqual(a.floorEV, b.floorEV);
  assert.equal(a.exploitability, b.exploitability);
  for (const d of a.decisions) assert.deepEqual(a.strategy(d), b.strategy(b.decisions[d.id]));
}

test('An expired setup or first update cannot silently emit the initial policy', (t) => {
  const fallback = solveConfig({ ...config, iterations: 125 });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  function getTimed() {
    try {
      return solveConfig({
        ...config,
        timeBudgetMs: 50,
        get board() {
          now += 97.549;
          return config.board;
        },
      });
    } catch (e) {
      if (!(e instanceof RiverTimeoutError)) throw e;
      assert.equal(e.stage, 'setup');
      assert.equal(e.iterations, 0);
      assert.equal(e.minIterations, 2);
      assert.equal(e.setupMs, 97.549);
      return fallback;
    }
  }
  assert.equal(getTimed(), fallback);
  equalPolicy(fallback, solveRiver(spot, 125, { averaging: 'tapered' }));
  assert.throws(
    () =>
      solveRiverWasm(spot, 1000, {
        timeBudgetMs: 50,
        stopAfterIteration() {
          now += 101.697;
          return false;
        },
      }),
    (e: Error) =>
      e instanceof RiverTimeoutError &&
      e.stage === 'training' &&
      e.iterations === 1 &&
      e.elapsedMs >= 101,
  );
  // Opting in to a one-step diagnostic reproduces the old adverse strategy.
  const first = solveConfig({
    ...config,
    timeBudgetMs: 50,
    minIterations: 1,
    get board() {
      now += 100;
      return config.board;
    },
  });
  assert.ok(first.timingMs?.firstUpdateOnly);
  assert.equal(first.timingMs.stop, 'setup');
  assert.ok(Math.abs(first.timingMs.overrun - 50) < 1e-8);
  assert.ok(Math.abs(first.exploitability - 62.734835804240376) < 1e-9);
});

test('All river backends stop after a full pass, reserve scoring time and expose overruns', (t) => {
  const opts = Object.freeze({ timeBudgetMs: 50, averaging: 'tapered' as const });
  const ref = solveRiver(spot, 3, { averaging: 'tapered' });
  let ticks: number[] = [];
  t.mock.method(performance, 'now', () => ticks.shift()!);
  for (const solve of [solveRiverWasm, solveRiver, solveRiverAuto]) {
    // Parsing/setup, three updates, then an unexpectedly expensive final score.
    ticks = [0, 1, 2, 14, 40, 52];
    const s = solve(spot, 100, opts);
    equalPolicy(s, ref);
    assert.deepEqual(s.timingMs, {
      budget: 50,
      setup: 1,
      training: 39,
      scoring: 12,
      total: 52,
      firstUpdate: 2,
      longestUpdate: 26,
      overrun: 2,
      firstUpdateOnly: false,
      stop: 'deadline',
    });
    assert.equal(ticks.length, 0);
  }
  ticks = [0, 1, 2, 3, 44];
  assert.throws(() => solveConfig({ ...config, ...opts, minIterations: 64 }), RiverTimeoutError);
  ticks = [0, 1, 2, 3, 4];
  const cli = engineRequest('solve', { ...config, ...opts, iterations: 2 });
  assert.ok(
    'timingMs' in cli &&
      cli.timingMs &&
      'stop' in cli.timingMs &&
      cli.timingMs.stop === 'iterations',
  );
});

test('River budgets validate inputs and preserve explicit stop decisions', () => {
  for (const invalid of [NaN, Infinity, 0, -1]) {
    assert.throws(() => solveConfig({ ...config, timeBudgetMs: invalid }), /timeBudgetMs/);
  }
  for (const bad of [
    { minIterations: 1 },
    { timeBudgetMs: 10, minIterations: 1.5 },
    { timeBudgetMs: 50, minIterations: 0 },
    { timeBudgetMs: 500, minIterations: 3, iterations: 2 },
  ])
    assert.throws(() => solveConfig({ ...config, ...bad }), /minIterations/);
  for (const bad of [{ ensemble: true }, { portfolio: true }])
    assert.throws(() => solveConfig({ ...config, ...bad, timeBudgetMs: 1 }), /iteration budget/);
  const target = solveConfig({
    ...config,
    timeBudgetMs: 10_000,
    checkEvery: 3,
    targetExploitability: 1e6,
  });
  assert.equal(target.iterations, 3);
  assert.equal(target.timingMs?.stop, 'target');
  const callback = solveRiverWasm(spot, 25, {
    timeBudgetMs: 10_000,
    stopAfterIteration: (t) => t === 2,
  });
  assert.equal(callback.timingMs?.stop, 'callback');
  assert.equal(solveRiverAuto(spot, 2).timingMs, undefined);
});

test('Scratch reuse is isolated across different trees, schedules, re-entry and exceptions', () => {
  const other = toSpot({
    ...config,
    board: 'As Kc Qs 2h 3c',
    oop: 'JJ,AKo,54s',
    ip: '88,KTs,JT,74s',
    maxRaises: 0,
  });
  const saved = solveRiverWasm(spot, 17, { averaging: 'tapered' });
  const nested = solveRiverWasm(other, 11, {
    averaging: 'adaptive',
    stopAfterIteration(t) {
      if (t === 3)
        equalPolicy(
          solveRiverWasm(spot, 9, { averaging: 'stable' }),
          solveRiver(spot, 9, { averaging: 'stable' }),
        );
      return false;
    },
  });
  equalPolicy(nested, solveRiver(other, 11, { averaging: 'adaptive' }));
  assert.throws(
    () =>
      solveRiverWasm(spot, 4, {
        stopAfterIteration() {
          throw Error('interrupted');
        },
      }),
    /interrupted/,
  );
  for (const averaging of [
    'predictive',
    'cubic',
    'stable',
    'adaptive',
    'standard',
    'tapered',
  ] as const)
    equalPolicy(solveRiverWasm(other, 9, { averaging }), solveRiver(other, 9, { averaging }));
  equalPolicy(saved, solveRiver(spot, 17, { averaging: 'tapered' }));
});

test('Clock records keep cold trials, deadline misses, callback replays and rotation', () => {
  for (const file of ['clock16', 'clock16-pilot']) {
    const [header, ...rows] = data(file);
    assert.equal(header.budget, 50);
    assert.equal(rows.length, 228);
    assert.equal(rows.filter((x) => x.cold).length, 12);
    for (const row of rows) {
      const k = row.cold ? row.r : row.r + row.i;
      assert.deepEqual(
        Object.keys(row.scores),
        header.names.map((_: string, j: number) => header.names[(j + k) % 3]),
      );
      for (const name of header.names) {
        const score = row.scores[name];
        assert.equal(score.length, header.fields.length);
        const [n, first, train, total, cpu, longest, setup, scoring, gap] = score;
        assert.ok(total >= train && cpu >= 0);
        if (gap === null) {
          assert.equal(name, 'inclusive');
          assert.ok(n < 2);
          continue;
        }
        assert.ok(n >= 1 && train >= first && longest >= 0 && gap >= -1e-8);
        assert.ok(Math.abs(train + scoring - total) < 0.002);
        if (name === 'inclusive') {
          assert.ok(setup <= first);
          if (file === 'clock16') assert.ok(n >= 2);
        } else assert.ok(train >= 50);
      }
    }
    for (let i = 8; i < 44; i++)
      assert.deepEqual(
        rows.filter((x) => !x.cold && x.i === i).map((x) => x.r),
        [0, 1, 2, 3, 4, 5],
      );
  }
  const [h, ...rows] = data('clock16-peer');
  assert.equal(h.ms, 50);
  assert.equal(rows.length, 144);
  for (const row of rows)
    for (const x of row.scores) {
      assert.ok(x.error < 1e-5);
      if (row.round) assert.ok(x.clockMs >= 50);
      else assert.equal(x.iterations, 500);
    }
});

test('The prepared worker identifies fallback sources and keeps the exact same game under a forced pause', () => {
  const [injected, ...panel] = data('clock16-worker');
  assert.equal(injected.i, 42);
  assert.equal(injected.stall, true);
  assert.equal(injected.scores[0].source, 'deadline');
  assert.equal(panel.length, 36);
  const inputs = data('small15');
  for (const r of [injected, ...panel]) {
    assert.ok(r.setupMs >= r.baselineMs);
    const old = inputs
      .find((x) => x.i === r.i)
      .budgets.find((b: { iterations: number }) => b.iterations === 125);
    assert.ok(Math.abs(old.scores[2].exploitability - r.baselineGap) < 1e-8);
    assert.equal(r.scores.length, 3);
    for (const s of r.scores) {
      assert.ok(['worker', 'busy', 'deadline', 'safer-baseline'].includes(s.source));
      assert.ok(s.gap <= r.baselineGap && s.elapsed > 0);
      if (s.source !== 'worker') {
        assert.equal(s.gap, r.baselineGap);
        assert.equal(s.iterations, 125);
      }
    }
  }
});
