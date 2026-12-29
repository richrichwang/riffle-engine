// Post hoc diagnostic on two losing boards. Keep these out of panel averages.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateArena } from '../research/solver/arena.ts';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { equivalent, flopsolve, riffle } from './compare-river.mjs';

const [h, ...rows] = readFileSync('research/solver/river12-large-fixed.ndjson', 'utf8')
  .trim()
  .split('\n')
  .map(JSON.parse);
const cases = [
  ['2c 2h 3s 7c 5s', [368, 416, 448, 480, 512, 640, 768, 1000]],
  ['6d Ks 8c 3s Td', [512, 768, 896, 1000, 1024, 1152, 1536, 2048]],
];
for (const [board, steps] of cases) {
  const row = rows.find((r) => r.board === board);
  const c = { ...h.templates.find((t) => t.name === row.name), board };
  for (const iterations of steps) {
    const [a, b] = ['accelerated', 'refined'].map(
      (averaging) => riffle(c, iterations, (s, n) => solveRiverWasm(s, n, { averaging })).sol,
    );
    const p = flopsolve(c, iterations, 'f32').sol;
    const peer = equivalent(a, p);
    const { matrix, profiles } = evaluateArena(a, [
      { name: 'accelerated', strategy: a.strategy },
      { name: 'refined', strategy: b.strategy },
      { name: 'f32', strategy: (d) => peer[d.id] },
    ]);
    if (iterations === 1000)
      for (const i of [0, 1]) {
        assert.ok(Math.abs(matrix[i][2].edge - row.scores[i].edges[2]) < 1e-8);
        assert.ok(Math.abs(profiles[i].exploitability - row.scores[i].gap) < 1e-8);
      }
    console.log(
      JSON.stringify({
        board,
        iterations,
        policyIteration: b.policyIteration,
        scores: profiles.map(({ name, exploitability }, i) => ({
          name,
          gap: exploitability,
          vsF32: matrix[i][2].edge,
        })),
      }),
    );
  }
}
