import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareRiverDeadline } from './clock16-worker.js';
import { solveRiverAuto } from './backend.js';
import { toSpot } from './lab.js';
import type { RiverResult } from './river.js';

function game() {
  return toSpot({
    board: 'Qs 8s 9h Qh As',
    oop: 'AA:0.5,KK,JJ,AKs:0.5,QJs,76s,KJo:0.25',
    ip: 'QQ,99,66,AQs,KQs:0.5,JTs:0.25,54s,KTo:0.5',
    pot: 100,
    stack: 250,
    betSizes: [
      [0.4, 0.75, 1.5],
      [0.4, 0.75, 1.5],
    ],
    raiseSizes: [0.5, 1],
    maxRaises: 1,
    iterations: 125,
  });
}
function match(a: RiverResult, b: RiverResult) {
  assert.deepEqual(a.spot, b.spot);
  assert.deepEqual(a.hands, b.hands);
  assert.deepEqual(a.floorEV, b.floorEV);
  assert.deepEqual(a.ev, b.ev);
  assert.deepEqual(a.averageExponents, b.averageExponents);
  assert.equal(a.exploitability, b.exploitability);
  assert.equal(a.iterations, b.iterations);
  assert.equal(a.policyIteration, b.policyIteration);
  assert.equal(a.decisions.length, b.decisions.length);
  for (const d of a.decisions) assert.deepEqual(a.strategy(d), b.strategy(b.decisions[d.id]));
}

test('Immediate service never credits future work, skips overlaps and keeps only improvements', async () => {
  const initial = solveRiverAuto(game(), 125, { averaging: 'tapered' });
  const improved = solveRiverAuto(game(), 500, { averaging: 'tapered' });
  const original = game();
  const runner = await prepareRiverDeadline(original);
  try {
    original.ranges[0].length = 0;
    const first = runner.serve(30000, 500);
    assert.equal(first.refresh, 'started');
    assert.equal(first.source, 'baseline');
    match(first.solution, initial);
    const busy = runner.serve(30000, 500);
    assert.equal(busy.refresh, 'busy');
    assert.equal((await busy.refreshDone).iterations, 0);
    match(busy.solution, initial);
    assert.ok(Object.isFrozen(first.solution.spot.board));
    assert.ok(Object.isFrozen(first.solution.hands[0]));
    assert.ok(Object.isFrozen(first.solution.ev));
    assert.ok(Object.isFrozen(first.opening[0]));
    assert.deepEqual(first.opening, initial.strategy(initial.root));
    assert.throws(() => {
      first.solution.ev[0] = -999;
    }, TypeError);
    first.solution.strategy(first.solution.root)[0].length = 0;
    const own = runner.best();
    own.spot.board.length = 0;
    own.ev[0] = -999;
    own.hands[0].length = 0;
    match(first.solution, initial);
    const receipt = await first.refreshDone;
    assert.equal(receipt.source, 'worker');
    assert.equal(receipt.accepted, true);
    assert.equal(receipt.iterations, 500);
    assert.equal(receipt.exploitability, improved.exploitability);
    match(runner.best(), improved);
    const second = runner.serve(30000, 2);
    assert.equal(second.source, 'cached');
    match(second.solution, improved);
    assert.equal((await second.refreshDone).accepted, false);
    const skipped = runner.serve(0.001);
    assert.equal(skipped.refresh, 'skipped');
    assert.equal((await skipped.refreshDone).iterations, 0);
    match(skipped.solution, improved);
    match((await runner.solve(0.001)).solution, initial);
    match(runner.best(), improved);
    const solved = await runner.solve(30000, 500);
    assert.equal(solved.source, 'worker');
    match(solved.solution, improved);
    for (const n of [0, NaN, Infinity, -1, 2 ** 31]) {
      assert.throws(() => runner.serve(n), /timeBudgetMs/);
      await assert.rejects(runner.solve(n), /timeBudgetMs/);
    }
    assert.throws(() => runner.serve(50, 1), /iterations/);
    const unready = runner.serve(30000);
    await runner.close();
    const closed = await unready.refreshDone;
    assert.equal(closed.source, 'error');
    assert.match(closed.error!, /closed/);
    assert.throws(() => runner.serve(50), /closed/);
    await assert.rejects(runner.solve(50), /closed/);
    match(runner.best(), improved);
  } finally {
    await runner.close();
  }
});

test('Failed preparation rejects and never publishes an invalid baseline', async () => {
  await assert.rejects(prepareRiverDeadline({ ...game(), board: [] }), /board/);
});

function records(file: string) {
  return readFileSync(new URL(file + '.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s));
}
test('Paired clocks retain all games, isolated stalls, cached reads and late replies', () => {
  const source = records('small15');
  const rows = records('deadline16');
  for (const mode of ['stall', 'plain', 'loaded']) {
    const header = rows.shift();
    assert.equal(header.mode, mode);
    assert.equal(header.budget, 50);
    for (const i of mode === 'stall' ? [42] : Array.from({ length: 36 }, (_, k) => 8 + k)) {
      const row = rows.shift();
      assert.equal(row.i, i);
      assert.deepEqual(
        Object.keys(row).slice(1),
        i % 2 ? ['preview', 'release'] : ['release', 'preview'],
      );
      const base = source
        .find((r) => r.i === i)
        .budgets.find((x: { iterations: number }) => x.iterations === 125).scores[2].exploitability;
      for (const arm of ['preview', 'release']) {
        const entry = row[arm];
        assert.ok(Math.abs(entry.baselineGap - base) < 1e-8);
        assert.ok(entry.setupMs >= entry.baselineMs);
        assert.equal(entry.calls.length, 3);
        let gap = entry.baselineGap;
        if (mode === 'stall') assert.equal(entry.calls[0].source, 'deadline');
        for (const c of entry.calls) {
          assert.ok(c.gap <= entry.baselineGap && c.elapsed > 0);
          assert.ok(['worker', 'deadline', 'safer-baseline', 'busy'].includes(c.source));
          if (c.source !== 'worker') assert.equal(c.iterations, 125);
          if (arm === 'release') {
            assert.ok(c.readMs >= 0);
            assert.equal(c.priorGap, gap);
            gap = Math.min(gap, c.gap);
          }
        }
      }
    }
  }
  assert.equal(rows.length, 0);
});

test('Service records can only use a prior accepted strategy. Background receipts are accounted separately', () => {
  const rows = records('deadline16serve');
  for (const [mode, steps] of [
    ['stall', 125],
    ['plain', 125],
    ['plain', 2048],
    ['loaded', 2048],
    ['loaded', 125],
  ] as const) {
    const header = rows.shift();
    assert.equal(header.mode, mode);
    assert.equal(header.steps, steps);
    assert.equal(header.refreshBudget, 50);
    for (const i of mode === 'stall' ? [42] : Array.from({ length: 36 }, (_, k) => 8 + k)) {
      const row = rows.shift();
      assert.equal(row.i, i);
      assert.ok(row.setupMs >= row.baselineMs);
      assert.equal(row.calls.length, 3);
      let gap = row.baselineGap,
        iterations: number = steps;
      for (const call of row.calls) {
        const [
          source,
          elapsed,
          priorSteps,
          priorGap,
          refresh,
          outcome,
          refreshMs,
          newSteps,
          newGap,
          accepted,
        ] = call;
        assert.equal(call.length, header.fields.length);
        assert.equal(priorSteps, iterations);
        assert.equal(priorGap, gap);
        assert.equal(source, gap === row.baselineGap ? 'baseline' : 'cached');
        assert.ok(elapsed > 0 && refreshMs > 0);
        assert.ok(['started', 'busy', 'skipped'].includes(refresh));
        if (refresh !== 'started') assert.equal(newSteps, 0);
        if (outcome === 'deadline' || outcome === 'busy') assert.equal(newGap, null);
        assert.equal(accepted, newGap !== null && newGap < gap);
        if (accepted) {
          assert.ok(newSteps >= 2);
          gap = newGap;
          iterations = newSteps;
        }
      }
    }
  }
  assert.equal(rows.length, 0);
});
