// Evaluate compression of the turn opening decision on known weighted ranges.
// This is a controlled transfer of a feature idea, never a proxy for a MIT player.
import assert from 'node:assert/strict';
import { panel } from '../../scripts/panel.mjs';
import { cardId, cardName } from '../../shared/analyzer.ts';
import { Matchups } from '../../research/solver/river.ts';
import { rangeFromText } from '../../research/solver/ranges.ts';
import { solveWideTurn } from '../../research/solver/wide.ts';

const BINS = 64;
const GROUPS = 16;
const sum = (arr) => arr.reduce((s, x) => s + x, 0);
const indexOfBest = (list, better) => list.reduce((i, x, j) => (better(x, list[i]) ? j : i), 0);

// A specific river need not be equally likely conditional on a weighted opponent.
// Accumulate one unit for every compatible weighted (IP hand, river) pair.
export function features(board, oop, ip) {
  const points = oop.map(() => ({ histogram: new Float64Array(BINS), total: 0, weighted: 0 }));
  const root = new Matchups(
    board,
    [oop, ip].map((r) => r.map((h) => h.hand)),
  );
  const mass = root.compatible(
    0,
    Float64Array.from(ip, (h) => h.weight),
  );
  for (let c = 0; c < 52; c++) {
    if (board.includes(c)) continue;
    const us = oop.map((_, i) => i).filter((i) => !oop[i].hand.includes(c));
    const them = ip.filter((h) => !h.hand.includes(c));
    const m = new Matchups([...board, c], [us.map((i) => oop[i].hand), them.map((h) => h.hand)]);
    const reach = Float64Array.from(them, (h) => h.weight);
    const total = m.compatible(0, reach);
    const winsMinusLosses = m.showdown(0, reach);
    for (const [j, i] of us.entries()) {
      if (!total[j]) continue;
      const share = 0.5 * (1 + winsMinusLosses[j] / total[j]);
      assert.ok(share >= 0 && share <= 1);
      points[i].total += total[j];
      points[i].weighted += total[j] * share;
      points[i].histogram[Math.min(BINS - 1, Math.floor(share * BINS))] += total[j];
    }
  }
  return points.map(({ total, weighted, histogram }, i) => {
    // 52 minus four board cards and four private cards.
    assert.ok(total > 0 && Math.abs(total - 44 * mass[i]) < 1e-7);
    let running = 0;
    const cdf = histogram.map((x) => (running += x) / total);
    assert.ok(Math.abs(cdf.at(-1) - 1) < 1e-9);
    return { mean: [weighted / total], potential: cdf, weight: mass[i] * oop[i].weight };
  });
}

// L1 distance between CDFs on the same grid is proportional to 1D Wasserstein-1.
// Use the identical clustering procedure for scalar equity and the policy control.
export function medoids(features, weights, k) {
  const n = features.length;
  const d = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++)
    for (let j = 0; j < i; j++) {
      let a = 0;
      for (let b = 0; b < features[i].length; b++) a += Math.abs(features[i][b] - features[j][b]);
      d[i][j] = d[j][i] = a;
    }
  const centers = [indexOfBest(weights, (a, b) => a > b)];
  const closest = new Float64Array(n).fill(Infinity);
  while (centers.length < k) {
    const newest = centers.at(-1);
    for (let i = 0; i < n; i++) closest[i] = Math.min(closest[i], d[i][newest]);
    const j = indexOfBest(closest, (a, b) => a > b);
    if (!closest[j]) break;
    centers.push(j);
  }
  for (let step = 0; step <= 12; step++) {
    const groups = centers.map(() => []);
    for (let i = 0; i < n; i++) groups[indexOfBest(centers, (a, b) => d[i][a] < d[i][b])].push(i);
    if (step === 12) return groups;
    let changed = false;
    for (let g = 0; g < groups.length; g++) {
      const ids = groups[g];
      const losses = ids.map((i) => ids.reduce((s, j) => s + weights[j] * d[i][j], 0));
      const best = ids[indexOfBest(losses, (a, b) => a < b)];
      if (best !== centers[g]) changed = true;
      centers[g] = best;
    }
    if (!changed) return groups;
  }
}

export function experiment(c, averaging = 'refined') {
  const config = {
    board: c.board.split(' ').slice(0, 4).join(' '),
    oop: c.oop,
    ip: c.ip,
    pot: 100,
    stack: 200,
    betSizes: [
      [0.4, 1],
      [0.4, 1],
    ],
    raiseSizes: [0.75],
    maxRaises: 1,
    river: {
      betSizes: [
        [0.5, 1],
        [0.5, 1],
      ],
      raiseSizes: [],
      maxRaises: 0,
    },
    averaging,
    suitIsomorphism: true,
    openingPrior: 'balanced',
    iterations: 100,
    backend: 'wasm',
  };
  const game = solveWideTurn(config);
  assert.equal(game.samples, 48);
  assert.equal(game.backend, 'wasm');
  assert.equal(game.averaging, averaging);
  assert.equal(game.openingPrior, 'balanced');
  assert.equal(game.runoutsEvaluated, 48);
  const board = config.board.split(' ').map(cardId);
  const [oop, ip] = [config.oop, config.ip].map((x) => rangeFromText(x, board));
  assert.deepEqual(
    game.rows.map((h) => h.hand),
    oop.map((h) => h.hand),
  );
  assert.equal(game.player, 0);
  const points = features(board, oop, ip);
  const weights = points.map((p) => p.weight);
  const source = game.replay();
  assert.ok(Math.abs(source.floorEV[0] - game.floorEV[0]) < 1e-5);
  const results = {};
  for (const name of ['mean', 'potential', 'policy']) {
    const vec = name === 'policy' ? game.rows.map((h) => h.mix) : points.map((p) => p[name]);
    const groups = medoids(vec, weights, GROUPS);
    const rows = Array(oop.length);
    for (const ids of groups) {
      const total = sum(ids.map((i) => weights[i]));
      const mix = game.actions.map(
        (_, a) => sum(ids.map((i) => weights[i] * game.rows[i].mix[a])) / total,
      );
      for (const i of ids) rows[i] = mix;
    }
    const flat = rows.flat();
    const changed = game.replay((s) =>
      !s.line.length && s.board.length === 4 && s.player === 0 ? flat : null,
    );
    assert.ok(Math.abs(changed.floorEV[1] - source.floorEV[1]) < 1e-8);
    const tv =
      sum(
        weights.map((w, i) => w * sum(rows[i].map((x, a) => Math.abs(x - game.rows[i].mix[a])))),
      ) /
      (2 * sum(weights));
    results[name] = {
      groups: groups.length,
      evCost: source.ev[0] - changed.ev[0],
      floorCost: source.floorEV[0] - changed.floorEV[0],
      tv,
    };
  }
  const describe = (i) => ({
    cards: oop[i].hand.map(cardName),
    equity: points[i].mean[0],
    mix: game.rows[i].mix,
  });
  let example;
  for (let i = 0; i < oop.length; i++)
    for (let j = 0; j < i; j++) {
      if (Math.abs(points[i].mean[0] - points[j].mean[0]) > 0.002) continue;
      const w1 =
        sum(points[i].potential.map((x, b) => Math.abs(x - points[j].potential[b]))) / BINS;
      if (!example || example.w1 < w1) example = { a: describe(j), b: describe(i), w1 };
    }
  return {
    schedule: {
      averaging,
      backend: game.backend,
      openingPrior: game.openingPrior,
      negativeRetention: game.negativeRetention,
      retentionRamp: game.retentionRamp,
      positivePower: game.positivePower,
      prediction: game.prediction,
      averagePower: game.averagePower,
      runoutsEvaluated: game.runoutsEvaluated,
    },
    board: config.board,
    name: c.name,
    hands: game.hands,
    iterations: game.iterations,
    actions: game.actions,
    ev: source.ev[0],
    floor: source.floorEV[0],
    results,
    example,
  };
}

if (process.argv[1]?.endsWith('/potential.mjs')) {
  const pilot = process.argv.includes('--pilot');
  const games = panel(pilot ? 376111 : 7580971, pilot ? 1 : 6);
  const mode = process.argv.includes('--predictive') ? 'predictive' : 'refined';
  for (const c of games) console.log(JSON.stringify(experiment(c, mode)));
}
