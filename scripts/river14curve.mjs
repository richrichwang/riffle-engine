// New boards, alternative menus and budgets on both sides of Lab's restart.
import { mkdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { panel } from './panel.mjs';
import { riffle } from './compare-river.mjs';
import { translate } from './river-lab-table.mjs';
import { solveRiverWasm } from '../research/solver/wasm.ts';
import { evaluateArena } from '../research/solver/arena.ts';
const [root, mode, offset = '0', stride = '1'] = process.argv.slice(2);
const cases = panel(935721061, 3).map((c, i) => ({
  ...c,
  stack: [475, 325, 650][i % 3],
  bets: [0.25, 0.5, 1, 1.25, 2],
  raises: [0.5, 1],
  cap: 3,
}));
const budgets = [125, 250, 256, 300, 375, 500, 750, 1000, 1024, 1250];
mkdirSync(root, { recursive: true });
for (const [i, c] of cases.entries()) {
  if (i % Number(stride) !== Number(offset)) continue;
  if (mode === 'cache') {
    execFileSync('python3', ['scripts/river12lab.py', root, ...budgets.map(String)], {
      input: JSON.stringify({ ...c, iterations: 1250, budgetMs: null }),
      env: {
        ...process.env,
        OPENBLAS_NUM_THREADS: '1',
        OMP_NUM_THREADS: '1',
        MKL_NUM_THREADS: '1',
      },
    });
    console.error('Prepared', i);
    continue;
  }
  for (const t of budgets) {
    const lab = JSON.parse(
      readFileSync(root + '/' + c.board.replaceAll(' ', '') + '-' + t + '.json', 'utf8'),
    );
    assert.deepEqual(lab.case, { ...c, iterations: t, budgetMs: null });
    assert.equal(lab.iterations, t);
    const { sol: g } = riffle(c, t, (s, n) => solveRiverWasm(s, n, { averaging: 'predictive' }));
    const old = solveRiverWasm(g.spot, t, { averaging: 'stable' });
    const rows = translate(g, lab);
    const { profiles, matrix } = evaluateArena(g, [
      { name: 'stable', strategy: old.strategy },
      { name: 'predictive', strategy: g.strategy },
      { name: 'numpy', strategy: (d) => rows[d.id] },
    ]);
    for (const [j, expected] of [old.exploitability, g.exploitability, lab.gap].entries())
      assert.ok(Math.abs(profiles[j].exploitability - expected) < 1e-8);
    assert.ok(Math.abs(profiles[2].selfEV[0] - lab.ev) < 1e-8);
    console.log(
      JSON.stringify({
        i,
        board: c.board,
        name: c.name,
        t,
        policyIteration: g.policyIteration,
        gaps: profiles.map((v) => v.exploitability),
        edges: matrix.map((r) => r[2].edge),
      }),
    );
  }
}
