import type { Solution, TreeNode } from './river.js';
type Table = Float64Array[];
type Seat = 0 | 1;
// Realization-plan interpolation. One draw chooses an entire strategy.
// Updating the draw probability at every earlier hero move is essential.
export function mixture(g: Solution, base: Table, fresh: Table, p: Seat, weight: number) {
  if (weight === 0) return base;
  if (weight === 1) return fresh;
  const dest = base.slice();
  function visit(d: TreeNode, prob: Float64Array) {
    if (d.kind !== 'decision') return;
    if (d.player !== p) {
      for (const c of d.children) visit(c, prob);
      return;
    }
    const n = d.actions.length;
    const row = (dest[d.id] = base[d.id].map((v, i) => {
      const w = prob[Math.floor(i / n)];
      return Math.min(1, (1 - w) * v + w * fresh[d.id][i]);
    }));
    d.children.forEach((c, j) => {
      if (c.kind === 'decision')
        visit(
          c,
          prob.map((w, k) =>
            row[n * k + j] > 0 ? (w * fresh[d.id][n * k + j]) / row[n * k + j] : 0,
          ),
        );
    });
  }
  visit(g.root, new Float64Array(g.hands[p].length).fill(weight));
  return dest;
}
