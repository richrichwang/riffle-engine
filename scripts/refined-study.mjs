// Recompute the 2 x 2 x 2 schedule experiment from the frozen v1.1 games.
// This is a diagnostic panel. No opponent policy enters a training traversal.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { panel } from './panel.mjs';
import { explainChange } from './river12delta.mjs';
import { riffle, flopsolve, equivalent } from './compare-river.mjs';
import { riverSchedule } from '../research/solver/river.ts';
import { runRiverSchedule } from '../research/solver/wasm.ts';
import { evaluateArena } from '../research/solver/arena.ts';

const published = readFileSync(
  new URL('../research/solver/river12-old-fixed.ndjson', import.meta.url),
  'utf8',
)
  .trim()
  .split('\n')
  .slice(1)
  .map(JSON.parse);
const selected = new Set(['9s 6c 3h 8d 4d', '6d 6c Qs 8d Kd', 'Ks 7c 3c Ah 4c']);
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-8, x + ' != ' + y);
const configs = [];
for (const alpha of [1.5, 1.4])
  for (const retention of [0.5, 0.25])
    for (const exponent of [4, 5]) {
      const base = riverSchedule({ averaging: retention === 0.25 ? 'refined' : 'accelerated' });
      configs.push({ ...base, alpha, exponent, safeguard: false });
    }
for (const [i, c] of panel(9011267, 8).entries()) {
  assert.equal(published[i].board, c.board);
  const counts = selected.has(c.board)
    ? [125, 250, 500, 750, 1000, 1250, 1500, 2000, 2500, 3000]
    : [1000];
  for (const iterations of counts) {
    const policies = (iterations === 1000 ? configs : [configs[0], configs[7]]).map((schedule) => {
      const { sol } = riffle(c, iterations, (spot, n) => runRiverSchedule(spot, n, {}, schedule));
      return { schedule, sol };
    });
    const peer = flopsolve(c, iterations, 'f32');
    const table = equivalent(policies[0].sol, peer.sol);
    const scores = policies.map(({ schedule, sol }, j) => {
      const { profiles, matrix } = evaluateArena(sol, [
        { name: 'riffle', strategy: sol.strategy },
        { name: 'peer', strategy: (d) => table[d.id] },
      ]);
      const gap = profiles[0].exploitability,
        edge = matrix[0][1].edge;
      near(gap, sol.exploitability);
      assert.ok(Math.abs(profiles[1].exploitability - peer.gap) < 1e-5);
      if (iterations === 1000 && (j === 0 || j === 7)) {
        const ref = published[i].scores[Number(j === 7)];
        near(edge, ref.edges[2]);
        near(gap, ref.gap);
      }
      return {
        alpha: schedule.alpha,
        negativeRetention: schedule.refined ? 0.25 : 0.5,
        gamma: schedule.exponent,
        edge,
        gap,
      };
    });
    let guarded;
    if (iterations > 1024) {
      const before = policies.at(-1).sol;
      const sol = runRiverSchedule(
        before.spot,
        iterations,
        {},
        riverSchedule({ averaging: 'refined' }),
      );
      const { profiles, matrix } = evaluateArena(sol, [
        { name: 'refined', strategy: sol.strategy },
        { name: 'peer', strategy: (d) => table[d.id] },
      ]);
      near(profiles[0].exploitability, sol.exploitability);
      assert.ok(sol.exploitability <= before.exploitability);
      const edge = matrix[0][1].edge;
      const rows = (g) => g.decisions.map((d) => g.strategy(d));
      const change =
        sol.policyIteration === iterations
          ? undefined
          : explainChange(sol, rows(before), rows(sol), table, edge - scores.at(-1).edge);
      guarded = { source: sol.policyIteration, gap: sol.exploitability, edge, change };
    }
    console.log(
      JSON.stringify({
        board: c.board,
        name: c.name,
        iterations,
        peerGap: peer.gap,
        scores,
        guarded,
      }),
    );
  }
}
