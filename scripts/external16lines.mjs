// Isolated importer for the specific cumulative add_line fixture in external16edge.mjs.
// Only the betting tree builder changes. The solver and hand evaluator are imported intact.
import assert from 'node:assert/strict';
export * from '../research/solver/river.ts';

const plan = [];
let cursor = 0;
export function buildTree({ pot, stack }) {
  const entry = plan[cursor++];
  assert.ok(entry, 'Unexpected extra street');
  assert.equal(pot, entry.pot);
  assert.equal(stack, entry.stack);
  return entry;
}
export function verify() {
  assert.equal(cursor, plan.length);
  return plan.map(({ street, history, decisions }) => ({
    street,
    history,
    decisions: decisions.length,
    choices: decisions.filter((d) => d.actions.length > 1).length,
  }));
}
export function prepare(pot, stack, lines) {
  assert.equal(plan.length, 0);
  const bets = new Map(),
    used = new Set();
  for (const line of lines) {
    let previous = 0;
    for (let i = 0; i < line.length; i++) {
      const total = line[i];
      assert.ok(Number.isSafeInteger(total) && total >= previous && total <= stack);
      if (total > previous) {
        const id = JSON.stringify(line.slice(0, i));
        if (!bets.has(id)) bets.set(id, new Set());
        bets.get(id).add(total);
      }
      previous = total;
    }
  }
  function street(streetIndex, base, history) {
    const decisions = [];
    const entry = {
      street: streetIndex,
      history,
      pot: pot + 2 * base,
      stack: stack - base,
      decisions,
    };
    plan.push(entry);
    const node = (player) => {
      const n = { kind: 'decision', id: decisions.length, player, children: [], actions: [] };
      decisions.push(n);
      return n;
    };
    const close = (path, total) => {
      if (streetIndex < 2 && total < stack) street(streetIndex + 1, total, path);
      return { kind: 'showdown', amount: pot / 2 + total };
    };
    function play(player, path, paid, owed) {
      const n = node(player);
      if (owed > paid) {
        n.actions.push('fold', 'call');
        n.children.push(
          { kind: 'fold', folder: player, loss: pot / 2 + paid },
          close([...path, owed], owed),
        );
      } else {
        n.actions.push('check');
        n.children.push(
          player === 1 ? close([...path, base], base) : play(1, [...path, base], base, base),
        );
      }
      const id = JSON.stringify(path);
      if (bets.has(id)) {
        used.add(id);
        for (const total of [...bets.get(id)].sort((a, b) => a - b)) {
          assert.ok(total > owed && (total - owed >= owed - paid || total === stack));
          n.actions.push((owed === paid ? 'bet ' : 'raise to ') + (total - base));
          n.children.push(play(1 - player, [...path, total], owed, total));
        }
      }
      return n;
    }
    entry.root = play(0, history, base, base);
  }
  street(0, 0, []);
  assert.equal(used.size, bets.size);
}
