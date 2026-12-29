import assert from 'node:assert/strict';
import { panel } from './panel.mjs';
import { riffle } from './compare-river.mjs';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { distillPlaybook, playbookPolicy } from '../research/solver/playbook.ts';
import { compressStrategy } from '../research/solver/compression.ts';
import { evaluateArena } from '../research/solver/arena.ts';
for (const c of panel()) {
  const { sol } = riffle(c, 500, solveRiverWasm);
  const plans = [0, 1].map((seat) => {
    const old = compressStrategy(sol, { seat, retain: 0.99 });
    const result = distillPlaybook(sol, { seat, retain: 0.99 }, old);
    const { trace, book, ...stats } = result;
    assert.ok(stats.certificate.pass);
    return {
      policy: playbookPolicy(sol, JSON.parse(JSON.stringify(book))),
      stats: {
        ...stats,
        denominator: book.denominator,
        previousFloor: old.protectedPlan.floorEV,
        pureGroups: old.ruleCount,
        pureFloor: old.floorEV,
        trials: trace.length,
      },
    };
  });
  const profiles = [
    { name: 'Full', strategy: sol.strategy },
    { name: 'Compressed', strategy: (d) => plans[d.player].policy.strategy(d) },
  ];
  const replay = evaluateArena(sol, profiles);
  for (const [seat, { stats }] of plans.entries())
    assert.ok(Math.abs(stats.certificate.floorEV - replay.profiles[1].floorEV[seat]) < 1e-7);
  console.log(
    JSON.stringify({
      board: c.board,
      seats: plans.map((p) => p.stats),
      edge: replay.matrix[1][0].edge,
      exploitability: replay.profiles[1].exploitability,
    }),
  );
}
