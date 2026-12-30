// Replay fixed endpoints. A timed solve simply records the last whole step.
// The reruns measure the same strategy, without replaying the host schedule.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { solveWideNative } from '../research/solver/native.ts';

const [binary, study] = process.argv.slice(2);
const sha256 = createHash('sha256').update(readFileSync(binary)).digest('hex');
const games = ['blind', 'dedicated', 'menu'].flatMap((name) => {
  const load = (ext) =>
    readFileSync(new URL('../research/solver/' + name + '20' + ext, import.meta.url), 'utf8');
  const refs = load('.ndjson')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s));
  return JSON.parse(load('-games.json')).map((g) => {
    const ref = refs.find(
      (r) => r.mode === 'fixed' && String(r.id) === String(g.id) && (r.threads || 1) === 1,
    );
    assert.ok(ref);
    return {
      id: name === 'menu' ? 'm' + g.id : g.id,
      spot: g.config || g,
      iterations: g.iterations,
      ref: ref.native || ref.riffle,
      peer: ref.peer || ref.open,
      clocks: refs.filter((r) => r.mode === 'timed' && String(r.id) === String(g.id)),
    };
  });
});
assert.equal(games.length, 18);

function run(g, arm, options, iterations = g.iterations) {
  const {
    selected,
    ev,
    floorEV,
    exploitability,
    peakKiB,
    clock,
    elapsed,
    storage,
    iterations: steps,
  } = solveWideNative(
    { ...g.spot, ...options, budgetMs: 0, iterations, inspect: [] },
    { binary: resolve(binary) },
  );
  assert.equal(steps, iterations);
  assert.ok(Math.abs((g.spot.pot - floorEV[0] - floorEV[1]) / 2 - exploitability) < 0.0001);
  assert.ok(Math.abs(g.spot.pot - ev[0] - ev[1]) < 0.0001);
  if (study === 'verify') {
    const ref = published.find((r) => r.id === g.id && r.arm === arm);
    assert.ok(ref && ref.iterations === iterations);
    for (const p of [0, 1])
      assert.ok(Math.abs(ref.floorEV[p] - floorEV[p]) < 0.001, g.id + ' ' + arm);
  }
  if (arm === 'base') assert.ok(Math.abs(g.ref.exploitability - exploitability) < 0.001);
  console.log(
    JSON.stringify({
      id: g.id,
      arm,
      iterations,
      selected,
      storage,
      floorEV,
      exploitability,
      ev,
      peakKiB,
      clock,
      elapsed,
      sha256,
    }),
  );
  return { floorEV };
}

const published =
  study === 'verify'
    ? readFileSync(process.argv[4] || 'research/solver/accuracy21.ndjson', 'utf8')
        .trim()
        .split('\n')
        .map((x) => JSON.parse(x))
    : [];
if (study === 'verify' || study === 'guardLate') {
  for (const game of games)
    for (const row of game.clocks) {
      const workers = row.threads || 1;
      const n = (row.riffle || row.native).iterations;
      if (study === 'verify' && (!process.argv[5] || workers === Number(process.argv[5])))
        run(game, 'half' + workers, { predictionSchedule: 'damped' }, n);
      if (study === 'guardLate' && n >= 512) run(game, 'guardHalf' + workers, {}, n);
    }
} else if (study === 'confirm') {
  const source = readFileSync(process.argv[4], 'utf8')
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x));
  for (const row of source) {
    if (!row.selected || row.selected.every((n) => n === row.iterations)) continue;
    const g = games.find((g) => g.id === row.id);
    for (const n of new Set(row.selected)) {
      const fresh = run(g, 'verify' + row.arm, {}, n);
      for (const p of [0, 1])
        if (n === row.selected[p]) assert.ok(Math.abs(fresh.floorEV[p] - row.floorEV[p]) < 0.0001);
    }
  }
} else if (study === 'fixed') {
  for (const [i, g] of games.entries()) {
    const arms = [
      ['base', {}],
      ['full', { storage: 'float32' }],
    ];
    if (i % 2) arms.reverse();
    for (const [arm, options] of arms) run(g, arm, options);
  }
} else if (study === 'time') {
  for (const g of games)
    for (const r of g.clocks) {
      const ref = r.riffle || r.native;
      const peer = r.open || r.peer;
      if (ref.exploitability <= peer.exploitability) continue;
      const t = ref.iterations;
      for (const n of [
        ...new Set([
          peer.iterations,
          t - 32,
          t - 16,
          t - 4,
          t - 1,
          t,
          t + 1,
          t + 4,
          t + 16,
          t + 32,
        ]),
      ].sort((a, b) => a - b)) {
        run(g, 'trace', {}, n);
      }
      run(g, 'traceFull', { storage: 'float32' }, t);
      run(g, 'tracePlain', { prediction: 0 }, t);
      run(g, 'traceCubic', { averagePower: 3 }, t);
    }
} else if (['decay', 'half', 'guard'].includes(study)) {
  for (const game of games) {
    for (const row of game.clocks) {
      if ((row.threads || 1) !== 1 && row.riffle.exploitability <= row.open.exploitability)
        continue;
      run(game, study + (row.threads || 1), {}, (row.riffle || row.native).iterations);
    }
  }
} else if (study === 'taper') {
  for (const game of games) run(game, 'taper', {});
} else if (study === 'long') {
  for (const game of games) {
    for (const row of game.clocks) {
      if (row.threads === 4 && row.riffle.exploitability <= row.open.exploitability)
        run(game, 'half4', {}, row.riffle.iterations);
    }
  }
} else if (study === 'schedule') {
  for (const [i, g] of games.entries()) {
    const arms = [
      ['plain', { prediction: 0 }],
      ['cubic', { averagePower: 3 }],
      ['sharp', { averagePower: 8 }],
    ];
    if (i % 2) arms.reverse();
    for (const [arm, options] of arms) run(g, arm, options);
    run(g, 'double', {}, 2 * g.iterations);
  }
} else throw Error('See accuracy21.md for the available study names.');
