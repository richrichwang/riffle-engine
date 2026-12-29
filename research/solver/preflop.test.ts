import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { combosOf } from '../../shared/analyzer.js';
import { compressPreflop, preflopEquity, solvePreflop, type PreflopChart } from './preflop.js';

function close(expected: number, actual: number, eps = 1e-10) {
  assert.ok(Math.abs(expected - actual) < eps, expected + ' ≠ ' + actual);
}

test('preflop all-in equity matches exhaustive TS board counts', () => {
  // Regenerate independently with scripts/preflop-check.mjs.
  for (const [a, b, eq] of [
    ['AA', 'KK', 0.8194605046767396],
    ['AKs', 'AJo', 0.7514800720744291],
    ['76s', 'T9s', 0.3635203649585588],
    ['ATo', 'KQo', 0.5985547104953326],
  ] as const) {
    close(preflopEquity(a, b), eq);
    close(preflopEquity(b, a), 1 - eq);
    close(preflopEquity(a, a), 0.5);
  }
  assert.throws(() => preflopEquity('ka', '22'), /class/);
});

test('all hands and action frequencies use the button / big blind convention', () => {
  const v = solvePreflop({ stackBB: 10 });
  assert.equal(v.hands.length, 169);
  assert.equal(new Set(v.hands.map((h) => h.hand)).size, 169);
  assert.equal(
    v.hands.reduce((n, h) => n + h.combos, 0),
    1326,
  );
  for (const h of v.hands) for (const p of [h.jam, h.call]) assert.ok(0 <= p && p <= 1);
  assert.equal(v.hands.find((h) => h.hand === 'AA')?.jam, 1);
  assert.equal(v.hands.find((h) => h.hand === '72o')?.call, 0);
  close(v.ev[0], -v.ev[1]);
  close(v.jamFrequency, 0.5828, 1e-4);
  close(v.callFrequency!, 0.36637, 1e-4);
  close(v.exploitability, -(v.floorEV[0] + v.floorEV[1]) / 2);
  assert.ok(v.exploitability < 1e-6);
});

test('all withheld half-integer LP values fall inside independently evaluated seat bounds', () => {
  const lines = readFileSync(new URL('./preflop-lp.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n');
  assert.equal(lines.length, 18);
  for (const line of lines) {
    const { stackBB, lpEV } = JSON.parse(line);
    const v = solvePreflop({ stackBB, method: 'neural' });
    assert.equal(v.iterations, 0);
    assert.ok(v.floorEV[0] <= lpEV + 1e-8 && -v.floorEV[1] >= lpEV - 1e-8);
    assert.ok(v.exploitability < 0.0001);
    if ([2.5, 9.5, 19.5].includes(stackBB)) {
      const cfr = solvePreflop({ stackBB });
      assert.ok(cfr.floorEV[0] <= lpEV + 1e-8 && -cfr.floorEV[1] >= lpEV - 1e-8);
      assert.ok(cfr.exploitability < 0.000005);
    }
  }
});

function expand(c: PreflopChart) {
  const values = new Map<string, number>();
  for (const rule of c.rules)
    for (const hand of rule.hands) {
      assert.ok(!values.has(hand));
      values.set(hand, rule.probability);
    }
  return (hand: string) => values.get(hand) ?? 0;
}

test('compressed preflop EV audit by direct payoffs, both best responses and actual chart execution', () => {
  const v = solvePreflop({ stackBB: 10 }),
    c = compressPreflop({ stackBB: 10, maxLossBB: 0.005 });
  const jam = expand(c.jam),
    call = expand(c.call);
  for (const [chart, n] of [
    [c.jam, 14],
    [c.call, 8],
  ] as const) {
    assert.ok(chart.pure && chart.minimumProven);
    assert.equal(chart.rules.length, n);
    assert.equal(chart.lowerBound, n);
    assert.ok(chart.fixedLossBB <= 0.005 && chart.floorLossBB <= 0.005);
  }
  const sbJam = new Float64Array(169),
    sbFold = sbJam.slice(),
    bbCall = sbJam.slice(),
    bbFold = sbJam.slice();
  let fixed0 = 0,
    fixed1 = 0,
    paired = 0,
    mass = 0;
  const all = v.hands.map((h) => combosOf(h.hand));
  for (const [i, h] of v.hands.entries())
    for (const [j, k] of v.hands.entries()) {
      let count = 0;
      for (const [a, b] of all[i])
        for (const [x, y] of all[j]) if (a !== x && a !== y && b !== x && b !== y) count++;
      mass += count;
      const w = count / (1326 * 1225);
      const allin = 10 * (2 * preflopEquity(h.hand, k.hand) - 1);
      const value = (p: number, q: number) => w * (p * (q * allin + (1 - q)) - (1 - p) * 0.5);
      const p = jam(h.hand),
        q = call(k.hand);
      paired += value(p, q);
      fixed0 += value(p, k.call);
      fixed1 -= value(h.jam, q);
      sbJam[i] += value(1, q);
      sbFold[i] += value(0, q);
      bbCall[j] -= value(p, 1);
      bbFold[j] -= value(p, 0);
    }
  assert.equal(mass, 1326 * 1225);
  close(c.pairedEV[0], paired);
  close(c.jam.fixedEV, fixed0);
  close(c.call.fixedEV, fixed1);
  close(c.jam.floorEV, -bbCall.reduce((s, x, i) => s + Math.max(x, bbFold[i]), 0));
  close(c.call.floorEV, -sbJam.reduce((s, x, i) => s + Math.max(x, sbFold[i]), 0));
});

test('zero loss keeps the exact original mix when no pure candidate passed', () => {
  const c = compressPreflop({ stackBB: 10, maxLossBB: 0 });
  assert.equal(c.jam.pure, false);
  close(c.pairedEV[0], c.baselineEV[0]);
  close(c.jam.floorEV, c.baselineFloorEV[0]);
  close(c.call.floorEV, c.baselineFloorEV[1]);
});

test('invalid stacks, neural extrapolation, budgets and iteration counts fail closed', () => {
  for (const stackBB of [NaN, 0, 1, Infinity, 1001])
    assert.throws(() => solvePreflop({ stackBB }), /stackBB/);
  assert.throws(() => solvePreflop({ stackBB: 21, method: 'neural' }), /2–20/);
  assert.throws(() => solvePreflop({ stackBB: 3, iterations: 0 }), /iterations/);
  assert.throws(() => compressPreflop({ stackBB: 8, maxLossBB: -1 }), /maxLossBB/);
});
