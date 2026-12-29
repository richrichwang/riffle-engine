// Reproduce the 1.4 LP panel and run three new weighted range templates.
// Run from the repo root with Node 24, Python 3, NumPy, and SciPy.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { panel } from './panel.mjs';
import { spots, riffle, audit } from './compare-river.mjs';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { evaluateArena } from '../research/solver/arena.ts';
import { rankHand } from '../shared/analyzer.ts';

const seed = 769112057;
const iterations = [125, 500, 1000];
const prior = readFileSync(new URL('../research/solver/river14-lp.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s));
const sample = spots[0];
const small = { ...sample, oop: 'AA,QQ,AKs,87s,T9s,76s', ip: 'KK,QQ,JJ,KJs,98s,A7s' };
const old = [
  sample,
  small,
  { ...small, stack: 500, cap: 2, raises: [0.5, 1] },
  { ...small, stack: 60, bets: [0.25, 0.6], cap: 0 },
  { ...small, bets: [0.5, 1, 1.5], stack: 300 },
  { ...small, stack: 100, cap: 0 },
  small,
  { ...small, stack: 90, bets: [0.3, 0.9], cap: 0 },
].map((c, i) => ({ ...c, name: prior[i].fixture, board: prior[i].board }));
const templates = [
  {
    name: 'shallow',
    pot: 100,
    stack: 85,
    bets: [0.2, 0.5, 0.8],
    raises: [1],
    cap: 1,
    oop: 'QQ,88,77,AQs,KTs:0.5,98s,65s,AJo:0.25',
    ip: 'AA:0.25,TT,99,KQs:0.75,87s,76s,ATo:0.5',
  },
  {
    name: 'medium',
    pot: 100,
    stack: 250,
    bets: [0.4, 0.75, 1.5],
    raises: [0.5, 1],
    cap: 1,
    oop: 'AA:0.5,KK,JJ,AKs:0.5,QJs,76s,KJo:0.25',
    ip: 'QQ,99,66,AQs,KQs:0.5,JTs:0.25,54s,KTo:0.5',
  },
  {
    name: 'deep',
    pot: 100,
    stack: 650,
    bets: [0.33, 1.25],
    raises: [0.5, 1.5],
    cap: 2,
    oop: 'AA,KK:0.25,99,AKs,QJs:0.5,98s,54s',
    ip: 'QQ,JJ:0.75,88,ATs:0.5,KQs,T9s,87s',
  },
];
const fresh = panel(seed, 12).map(({ board }, i) => ({ ...templates[i % 3], board }));
for (const [i, c] of [...old, ...fresh].entries()) {
  const { sol } = riffle(c, 1, solveRiverWasm);
  const cells = sol.decisions.reduce(
    (n, d) => n + ((sol.hands[d.player].length + 1) & ~1) * d.actions.length,
    0,
  );
  assert.ok(cells <= 4096);
  const game = {
    root: sol.root,
    pot: c.pot,
    ranges: sol.spot.ranges.map((r) =>
      r.map(({ weight, hand }) => ({ weight, hand, rank: rankHand([...hand, ...sol.spot.board]) })),
    ),
  };
  const ref = JSON.parse(
    execFileSync(
      process.env.PYTHON || 'python3',
      [fileURLToPath(new URL('river-lp.py', import.meta.url))],
      {
        input: JSON.stringify(game),
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        env: {
          ...process.env,
          OPENBLAS_NUM_THREADS: '1',
          OMP_NUM_THREADS: '1',
          MKL_NUM_THREADS: '1',
        },
      },
    ),
  );
  const lp = sol.decisions.map((d) => ref.strategies[d.id]);
  const replay = audit(sol, lp);
  assert.ok(
    Math.abs(replay.ev - ref.ev) < 1e-7 && Math.abs(replay.gap) < 1e-7 && ref.dualityGap < 1e-7,
  );
  const isReplay = i < old.length;
  const budgets = [];
  let deals;
  for (const t of iterations) {
    const profiles = ['stable', 'predictive', 'tapered'].map((averaging) => ({
      name: averaging,
      ...solveRiverWasm(sol.spot, t, { averaging }),
    }));
    const arena = evaluateArena(sol, [{ name: 'lp', strategy: (d) => lp[d.id] }, ...profiles]);
    deals = arena.deals;
    const scores = arena.profiles.slice(1).map(({ name, floorEV, exploitability }, j) => {
      const lossOOP = ref.ev - floorEV[0],
        lossIP = c.pot - ref.ev - floorEV[1];
      const p = profiles[j];
      assert.equal(p.iterations, t);
      assert.ok(Math.min(lossOOP, lossIP) >= -1e-7);
      assert.ok(Math.abs(p.exploitability - exploitability) < 1e-9);
      for (const seat of [0, 1]) assert.ok(Math.abs(p.floorEV[seat] - floorEV[seat]) < 1e-9);
      if (isReplay && t === 500 && j < 2) {
        const prev = prior[i].results.find((s) => s.name === name);
        assert.equal(exploitability, prev.exploitability);
        assert.equal(arena.deals, prior[i].deals);
      }
      return {
        name,
        exploitability,
        lossOOP,
        lossIP,
        powers: p.averageExponents,
        policyIteration: p.policyIteration,
      };
    });
    assert.ok(scores[2].exploitability <= scores[1].exploitability + 1e-9);
    budgets.push({ iterations: t, scores, edgeVsPredictive: arena.matrix[3][2].edge });
  }
  console.log(
    JSON.stringify({
      i,
      seed: isReplay ? null : seed,
      spot: c,
      cells,
      hands: sol.hands.map((h) => h.length),
      deals,
      value: ref.ev,
      dualityGap: ref.dualityGap,
      lpExploitability: replay.gap,
      budgets,
    }),
  );
}
