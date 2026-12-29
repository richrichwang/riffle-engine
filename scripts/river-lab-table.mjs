import assert from 'node:assert/strict';
import { cardName } from '../shared/analyzer.ts';
// Match action labels, terminal payoffs, ranges and private-card order before replay.
export function translate(g, res) {
  const order = g.spot.ranges.map((range, p) => {
    assert.equal(Object.keys(res.hands[p]).length, range.length);
    return range.map(({ hand, weight }) => {
      const [j, w] = res.hands[p][hand.map(cardName).sort().join('')];
      assert.equal(weight, w);
      return j;
    });
  });
  const rows = [];
  function walk(d, node) {
    if (d.kind !== 'decision') {
      assert.deepEqual(d, node);
      return;
    }
    assert.equal(d.player, node.player);
    assert.deepEqual(d.actions, node.actions);
    rows[d.id] = order[d.player].map((j) => node.rows[j]);
    d.children.forEach((child, i) => walk(child, node.children[i]));
  }
  walk(g.root, res.tree);
  return rows;
}
