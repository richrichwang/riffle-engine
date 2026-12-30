import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareFreshRiver, solveFreshRiver } from './fresh17.js';
import { solveRiverWasm } from './wasm.js';
import { toSpot } from './lab.js';
import { RiverTimeoutError } from './river.js';

function game() {
  return {
    board: 'Qs 8s 9h Qh As',
    oop: 'AA:0.5,KK,JJ,AKs:0.5,QJs,76s,KJo:0.25',
    ip: 'QQ,99,66,AQs,KQs:0.5,JTs:0.25,54s,KTo:0.5',
    stack: 250,
    pot: 100,
    betSizes: [
      [0.4, 0.75],
      [0.75, 1.5],
    ] as [number[], number[]],
    raiseSizes: [0.5, 1],
    maxRaises: 1,
    iterations: 128,
  };
}

test('Each direct or prepared river request produces its own complete training trajectory', () => {
  const input = game();
  const spot = toSpot(input);
  const prepared = prepareFreshRiver(input);
  input.betSizes[0].length = 0;
  const first = prepared.solve({ iterations: 64, timeBudgetMs: 5000 });
  const untouched = structuredClone(first.opening);
  for (const iterations of [5, 125, 250, 2, 64]) {
    const options = { iterations, minIterations: iterations, timeBudgetMs: 5000 };
    const ref = solveRiverWasm(toSpot(game()), iterations, { averaging: 'tapered' });
    for (const result of [
      prepared.solve(options),
      solveFreshRiver(toSpot(game()), options),
      solveFreshRiver(game(), options),
    ]) {
      const { solution: g } = result;
      assert.deepEqual(g.spot, toSpot(game()));
      assert.equal(g.iterations, iterations);
      assert.equal(g.policyIteration, ref.policyIteration);
      assert.deepEqual(g.ev, ref.ev);
      assert.deepEqual(g.floorEV, ref.floorEV);
      for (const d of g.decisions)
        assert.deepEqual(g.strategy(d), ref.strategy(ref.decisions[d.id]));
      assert.deepEqual(result.opening, g.strategy(g.root));
    }
  }
  assert.deepEqual(first.solution.strategy(first.solution.root), untouched);
  assert.ok(Object.isFrozen(first.solution.decisions) && Object.isFrozen(first.solution.spot));
  assert.equal(spot.betSizes[0].length, 0);
  assert.equal(first.solution.spot.betSizes[0].length, 2);
});

test('A paused request may report a late finish or throw. It cannot silently use a prior solve', (t) => {
  const session = prepareFreshRiver(game());
  const baseline = session.solve({ iterations: 64, timeBudgetMs: 5000 });
  const ticks = [0, 0, 1, 65];
  t.mock.method(performance, 'now', () => ticks.shift() ?? 100);
  assert.throws(
    () => session.solve(),
    (e: Error) => e instanceof RiverTimeoutError && e.iterations === 1,
  );
  const again = session.solve({ iterations: 64 });
  assert.deepEqual(again.opening, baseline.opening);
  assert.deepEqual(again.solution.floorEV, baseline.solution.floorEV);
  ticks.push(0, 0, 1, 2, 3, 62, 63);
  const late = session.solve({ iterations: 2 });
  assert.equal(late.solution.iterations, 2);
  assert.equal(late.overrunMs, 13);
  assert.notDeepEqual(late.opening, baseline.opening);
});

test('Fresh mode rejects impossible limits and malformed boards', () => {
  const bad = { ...game(), board: 'As As 9h Qh Qs' };
  assert.throws(() => prepareFreshRiver(bad));
  for (const options of [
    { iterations: 1 },
    { timeBudgetMs: NaN },
    { minIterations: 1 },
    { iterations: 100, minIterations: 101 },
  ])
    assert.throws(() => solveFreshRiver(game(), options), RangeError);
});

test('Fresh river archives include the entire panel, cold observations and late calls', () => {
  function records(suffix: string) {
    return readFileSync(new URL('fresh17' + suffix + '.ndjson', import.meta.url), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
  }
  const panel = records(''),
    fixed = records('fixed'),
    standalone = records('standalone');
  for (const mode of ['plain', 'loaded']) {
    const rows = panel.filter((x) => x.mode === mode && x.i !== undefined);
    assert.equal(rows.length, 36);
    assert.equal(panel.filter((x) => x.mode === mode && x.cold !== undefined).length, 12);
    for (const x of rows) {
      for (const a of ['worker', 'inclusive', 'fresh']) assert.equal(x[a].calls.length, 3);
      for (const c of x.fresh.calls) {
        assert.ok(c.elapsed > 0);
        if (c.source === 'timeout') continue;
        assert.equal(c.source, 'fresh');
        assert.ok(c.iterations >= 2 && c.iterations <= 512 && c.policy <= c.iterations);
        assert.ok(Math.abs(c.setup + c.train + c.finish - c.elapsed) < 0.0001);
      }
      for (const n of [125, 500]) {
        const group = fixed.filter((g) => g.mode === mode && g.n === n && g.i === x.i);
        assert.equal(group.length, 1);
        assert.equal(group[0].calls.length, 3);
      }
      for (const arm of ['direct', 'prepared']) {
        const trials = standalone.filter((g) => g.mode === mode && g.i === x.i && g.arm === arm);
        assert.equal(trials.length, 3);
        assert.equal(trials.filter((g) => g.prep !== undefined).length, arm === 'prepared' ? 1 : 0);
        for (const g of trials) if (g.source === 'fresh') assert.equal(g.iterations, 256);
      }
    }
  }
});
