// Requires Python 3 with NumPy and SciPy. Neither is needed to use Riffle.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { spots, riffle, flopsolve, equivalent, audit } from './compare-river.mjs';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { evaluateArena } from '../research/solver/arena.ts';
import { rankHand } from '../shared/analyzer.ts';

const sample = spots[0];
const small = { ...sample, oop: 'AA,QQ,AKs,87s,T9s,76s', ip: 'KK,QQ,JJ,KJs,98s,A7s' };
const cases = [
  sample,
  { ...small, name: 'paired' },
  { ...small, name: 'deep', stack: 500, cap: 2, raises: [0.5, 1], board: 'Qc Js Td 6h 3c' },
  { ...small, name: 'flush', board: 'Ah Jh 8d 4s 2h', stack: 60, bets: [0.25, 0.6], cap: 0 },
  { ...small, name: 'all-in', board: '8s 3h 2h 7s 2s', bets: [0.5, 1, 1.5], stack: 300 },
  { ...small, name: 'straight', board: '5s 6d 7h 8s 9s', stack: 100, cap: 0 },
  { ...small, name: 'trips', board: '6c 6d 6h 2c Qs', stack: 200 },
  { ...small, name: 'wheel', board: 'Ad 2s 3d 4d Js', stack: 90, bets: [0.3, 0.9], cap: 0 },
];
for (const c of cases) {
  const { sol } = riffle(c, 500, solveRiverWasm);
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
      { input: JSON.stringify(game), maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
    ),
  );
  const lp = sol.decisions.map((d) => ref.strategies[d.id]);
  const rival = flopsolve(c, 500, 'f64');
  const peer = equivalent(sol, rival.sol);
  const audited = audit(sol, lp);
  assert.ok(Math.abs(audited.ev - ref.ev) < 1e-7 && Math.abs(audited.gap) < 1e-7);
  const modes = [
    ['predictive', { averaging: 'predictive' }],
    ['stable', { averaging: 'stable' }],
    ['refined', { averaging: 'refined' }],
    ['cubic', { averaging: 'cubic' }],
    ['recent', { averaging: 'recent' }],
    ['budgeted', { averaging: 'adaptive', recencyBudget: c.pot * 0.000025 }],
  ].map(([name, options]) => ({ name, strategy: solveRiverWasm(sol.spot, 500, options).strategy }));
  const arena = evaluateArena(sol, [
    { name: 'lp', strategy: (d) => lp[d.id] },
    { name: 'riffle', strategy: sol.strategy },
    { name: 'peer', strategy: (d) => peer[d.id] },
    ...modes,
  ]);
  const results = arena.profiles.slice(1).map(({ name, floorEV, exploitability }, i) => {
    const lossOOP = ref.ev - floorEV[0],
      lossIP = c.pot - ref.ev - floorEV[1];
    const edgeVsLP = arena.matrix[i + 1][0].edge;
    assert.ok(
      Math.min(lossOOP, lossIP) >= -1e-7 && edgeVsLP < 1e-7 && edgeVsLP >= -exploitability - 1e-7,
    );
    return { name, lossOOP, lossIP, edgeVsLP, exploitability };
  });
  console.log(
    JSON.stringify({
      fixture: c.name,
      board: c.board,
      hands: arena.hands,
      deals: arena.deals,
      iterations: 500,
      value: ref.ev,
      dualityGap: ref.dualityGap,
      lpExploitability: audited.gap,
      results,
    }),
  );
}
