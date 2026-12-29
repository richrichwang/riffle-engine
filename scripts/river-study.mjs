// node --import tsx scripts/river-study.mjs > research/solver/river-study.ndjson
// Requires the reference peer poker-flopsolve@0.5.0.
import assert from 'node:assert/strict';
import { variants, contributions } from './river-study-averages.mjs';
import { cardName } from '../shared/analyzer.ts';
import { evaluateArena } from '../research/solver/arena.ts';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { spots, riffle, flopsolve, equivalent, audit } from './compare-river.mjs';

const seed = 527071;
const rounds = 8;
const holdoutSeed = 311857;
const holdoutRounds = 4;
const budgetBp = 0.25;
const templates = spots.slice(0, 4);
const iterations = [125, 500];
const stress = { ...templates[3], board: '8s 3h 2h 7s 2s' };
function panel(state, count) {
  const games = [];
  for (let j = 0; j < count; j++) {
    for (const c of templates) {
      const deck = Array.from({ length: 52 }, (_, i) => cardName(i));
      const board = [];
      for (let i = 0; i < 5; i++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        board.push(deck.splice(Math.floor((state / 2 ** 32) * deck.length), 1)[0]);
      }
      games.push({ ...c, board: board.join(' ') });
    }
  }
  const unique = new Set([...games, stress].map((g) => g.board.split(' ').sort().join(' ')));
  assert.equal(unique.size, games.length + 1);
  return games;
}

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' vs ' + b);
const print = (x) =>
  console.log(JSON.stringify(x, (_, v) => (typeof v === 'number' ? Number(v.toPrecision(11)) : v)));

function play(c, n) {
  const baseline = riffle(c, n, solveRiverWasm);
  const game = baseline.sol;
  const engines = [baseline, flopsolve(c, n, 'f32'), flopsolve(c, n, 'f64')];
  const names = ['riffle', 'f32', 'f64'];
  const tables = engines.map(({ sol }, i) => {
    assert.equal(sol.iterations, n);
    return i ? equivalent(game, sol) : game.decisions.map((d) => game.strategy(d));
  });
  const { profiles, matrix, deals, hands } = evaluateArena(
    game,
    tables.map((rows, i) => ({
      name: names[i],
      strategy: (d) => rows[d.id],
    })),
  );
  // Check each engine against the common arena. A direct pairwise evaluator
  // also tests a cross-engine profile on the final checkpoint of each tree.
  profiles.forEach((p, i) => {
    near(p.exploitability, engines[i].gap);
    near(p.selfEV[0], engines[i].ev);
  });
  if (n === 500) {
    const mixed = game.decisions.map((d) => tables[d.player === 0 ? 0 : 2][d.id]);
    const replay = audit(game, mixed);
    near(replay.ev, matrix[0][2].ev[0]);
    near(replay.gap, (c.pot - profiles[0].floorEV[0] - profiles[2].floorEV[1]) / 2);
  }
  function vs(i) {
    const { edge, ev } = matrix[0][i];
    const reversed = matrix[i][0];
    near(edge, -reversed.edge);
    ev.forEach((v, p) => near(v + reversed.ev[1 - p], c.pot));
    // A fixed peer cannot earn more than a best response in either seat.
    assert.ok(edge + profiles[0].exploitability >= -1e-8);
    assert.ok(edge - profiles[i].exploitability <= 1e-8);
    return { ev, edge, edgeBp: (1e4 * edge) / c.pot };
  }
  let ablation, attribution;
  if (n === 500) {
    const candidates = variants(game);
    const cap = (c.pot * budgetBp) / 1e4;
    const budget = solveRiverWasm(game.spot, n, { averaging: 'adaptive', recencyBudget: cap });
    const cubic = solveRiverWasm(game.spot, n, { averaging: 'cubic' });
    const recent = solveRiverWasm(game.spot, n, { averaging: 'recent' });
    for (const d of game.decisions) {
      assert.deepEqual(candidates[1].strategy(d), cubic.strategy(d));
      assert.deepEqual(candidates[2].strategy(d), recent.strategy(d));
      const pick = budget.averageExponents[d.player] === 2 ? 0 : 2;
      assert.deepEqual(candidates[pick].strategy(d), budget.strategy(d));
    }
    for (const p of [0, 1]) assert.ok(budget.floorEV[p] >= game.floorEV[p] - cap - 1e-8);
    candidates.push({ name: 'budget', strategy: budget.strategy });
    const { profiles: scores, matrix: pairs } = evaluateArena(game, [
      { name: 'peer64', strategy: (d) => tables[2][d.id] },
      ...candidates,
      { name: 'peer32', strategy: (d) => tables[1][d.id] },
    ]);
    for (const result of [budget, cubic, recent]) {
      const label = result === budget ? 'budget' : result === cubic ? 'reach3' : 'reach5';
      const summary = scores.find((p) => p.name === label);
      near(summary.exploitability, result.exploitability);
      for (const p of [0, 1]) near(summary.floorEV[p], result.floorEV[p]);
    }
    const parts = contributions(game, tables[0], tables[2]);
    near(
      parts.reduce((sum, x) => sum + x.edgeBp, 0),
      vs(2).edgeBp,
    );
    attribution = Object.fromEntries(parts.map((x) => [x.path, x.edgeBp]));

    ablation = Object.fromEntries(
      scores
        .map((p, i) => [
          p.name,
          {
            gapBp: (1e4 * p.exploitability) / c.pot,
            edgeBp: (1e4 * pairs[i][0].edge) / c.pot,
            edge32Bp: (1e4 * pairs[i].at(-1).edge) / c.pot,
          },
        ])
        .slice(1, -1),
    );
    ablation.budget.exponents = budget.averageExponents;
  }
  return {
    ablation,
    attribution,
    board: c.board,
    template: c.name,
    pot: c.pot,
    n,
    deals,
    hands,
    decisions: game.decisions.length,
    gapBp: Object.fromEntries(profiles.map((p, i) => [names[i], (1e4 * p.exploitability) / c.pot])),
    exponents: game.averageExponents,
    vs32: vs(1),
    vs64: vs(2),
  };
}

if (import.meta.main) {
  const games = panel(seed, rounds);
  const holdout = panel(holdoutSeed, holdoutRounds);
  assert.equal(
    new Set([...games, ...holdout].map((x) => x.board.split(' ').sort().join(' '))).size,
    games.length + holdout.length,
  );
  print({
    type: 'settings',
    peer: 'poker-flopsolve@0.5.0',
    seed,
    rounds,
    holdoutSeed,
    holdoutRounds,
    budgetBp,
    iterations,
    templates: templates.map(({ board, ...rest }) => rest),
  });
  for (const c of holdout) print({ type: 'holdout', ...play(c, 500) });
  for (const c of games) for (const n of iterations) print({ type: 'panel', ...play(c, n) });
  for (const n of [125, 250, 500, 750, 1000, 2000]) print({ type: 'stress', ...play(stress, n) });
}
