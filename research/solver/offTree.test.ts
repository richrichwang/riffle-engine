import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSizingAudit, type SizingConfig } from './offTree.js';
import { toSpot } from './lab.js';
import { buildTree, solveRiver, type DecisionNode, type Solution } from './river.js';
import { solveRiverWasm } from './wasm.js';

const sample: SizingConfig = {
  board: 'Ks 7h 7d 4c 2s',
  oop: 'AA:25%,AKs,QQ,T9s',
  ip: 'KK,AKs,QQ:60%,98s',
  pot: 100,
  stack: 200,
  betSizes: [
    [0.5, 1],
    [0.5, 1],
  ],
  raiseSizes: [0.25, 1],
  maxRaises: 2,
  iterations: 60,
  line: ['check'],
  total: 73,
};
const spot = toSpot(sample);
const close = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-9, x + ' vs ' + y);
function follow(root: DecisionNode, ...steps: string[]) {
  let node = root;
  for (const label of steps) {
    const next = node.children[node.actions.indexOf(label)];
    assert.equal(next.kind, 'decision');
    node = next;
  }
  return node;
}

test('appends wagers locally in path order, keeps existing actions and ids, and deduplicates', () => {
  const base = buildTree(spot);
  const first = { line: ['check'], total: 73 };
  const second = { line: ['check', 'bet 73'], total: 169 };
  const { root, decisions } = buildTree({ ...spot, addWagers: [first, second, first] });
  assert.deepEqual(root.actions, base.root.actions);
  assert.deepEqual(follow(root, 'bet 50'), follow(base.root, 'bet 50'));
  assert.deepEqual(follow(root, 'check').actions, ['check', 'bet 50', 'bet 100', 'bet 73']);
  const node = follow(root, 'check', 'bet 73', 'raise to 169');
  assert.equal(node.id, decisions[node.id].id);
  assert.deepEqual(node.children.slice(0, 2), [
    { kind: 'fold', folder: 1, loss: 123 },
    { kind: 'showdown', amount: 219 },
  ]);
  assert.deepEqual(node.actions, ['fold', 'call', 'raise to 200']);
  assert.deepEqual(follow(node, 'raise to 200').actions, ['fold', 'call']);
});

test('rejects malformed paths, overbets beyond stack, illegal short raises and re-raises', () => {
  const add = (line: string[], total: number) =>
    buildTree({ ...spot, addWagers: [{ line, total }] });
  for (const value of [0, -1, 200.01, 201, NaN, 33.1])
    assert.throws(() => add([], value), /positive integer/);
  for (const line of [['check', 'check'], ['bet 30'], ['bet 50', 'fold'], ['bet 50', 'call']])
    assert.throws(() => add(line, 100), /Invalid wager line/);
  assert.throws(() => add(['bet 50'], 99), /full raise/);
  assert.throws(() => add(['bet 50', 'raise to 100'], 149), /full raise/);
  assert.throws(() => add(['bet 50', 'raise to 100', 'raise to 175'], 200), /Raise cap/);
  assert.throws(() => add(['bet 100', 'raise to 200'], 200), /full raise/);
  assert.doesNotThrow(() => add(['bet 50', 'raise to 100'], 150));
  const short = buildTree({
    ...spot,
    stack: 165,
    raiseSizes: [],
    addWagers: [{ line: ['bet 100'], total: 165 }],
  });
  assert.deepEqual(follow(short.root, 'bet 100', 'raise to 165').actions, ['fold', 'call']);
  assert.throws(() => runSizingAudit({ ...sample, betSizes: [[], []] }), /needs a wager/);
});

test('in-menu action has no translation cost, ties pick smaller totals and all-ins cap raises', () => {
  const same = runSizingAudit({ ...sample, total: 50 });
  assert.equal(same.delta, 0);
  assert.deepEqual(same.base, same.exact);
  assert.equal(runSizingAudit({ ...sample, total: 75 }).nearest, 'bet 50');
  const capped = runSizingAudit({ ...sample, total: 200 });
  assert.deepEqual(capped.actions, ['fold', 'call']);
  assert.deepEqual(capped.responseMap, ['fold', 'call', 'call']);
  for (const row of capped.rows) if (row.mapped) close(row.mapped[0] + row.mapped[1], 1);
});

test('expanded bet and raise audit agree between SIMD and TypeScript on weighted overlapping ranges', () => {
  for (const c of [sample, { ...sample, line: ['bet 50'], total: 132 }]) {
    const result = runSizingAudit(c, solveRiver);
    assert.deepEqual(runSizingAudit(c, solveRiverWasm), result);
    assert.ok(result.rows.length > 1);
    close(result.coverage, 1);
    close(
      result.rows.reduce((s, r) => s + r.weight * r.delta!, 0),
      result.delta!,
    );
  }
});

test('blockers and prior commitments price a call against the observed raise', () => {
  // OOP with AsAd blocks AsAc, so only the losing IP combo remains.
  // With QhQd, IP is 3:1 in favor of AA. At one iteration IP has uniform
  // strategy across combos even on a newly inserted branch.
  const c = {
    ...sample,
    oop: 'AsAd,QhQd',
    ip: 'AsAc,JsJd:0.3333333333333333',
    line: ['bet 50'],
    total: 130,
    iterations: 1,
  };
  const result = runSizingAudit(c, (s, t) => {
    const r = solveRiver(s, t);
    return {
      ...r,
      strategy: (n) => r.hands[n.player].map(() => n.actions.map(() => 1 / n.actions.length)),
    };
  });
  assert.equal(result.observed, 'raise to 130');
  assert.equal(result.nearest, 'raise to 100');
  assert.equal(result.player, 0);
  const aces = result.rows.find((r) => r.hand.includes('As'))!;
  const queens = result.rows.find((r) => r.hand.includes('Qh'))!;
  close(aces.weight, 0.2);
  close(aces.actionEV[1], 100 + 50 + 130);
  close(queens.actionEV[1], 0.25 * 280 - 0.75 * 80);
  close(result.exact.reach, 1 / 3 / 5);
  // Raising to 200 wins 280 on a fold or 350 on a call with aces.
  close(aces.actionEV[2], 0.5 * (280 + 350));
});

test('unreached prices produce no fabricated gains or policies', () => {
  function silent(skip: string) {
    return runSizingAudit(sample, (s, t): Solution => {
      const r = solveRiver(s, t);
      return {
        ...r,
        strategy: (n) =>
          n.actions.includes(skip)
            ? r.hands[n.player].map(() => n.actions.map((x) => (x === 'check' ? 1 : 0)))
            : r.strategy(n),
      };
    });
  }
  const neither = silent('bet 50');
  assert.deepEqual(neither.rows, []);
  assert.equal(neither.delta, null);
  const noBase = runSizingAudit(sample, (s, t) => {
    const r = solveRiver(s, t);
    return {
      ...r,
      strategy: (n) =>
        !s.addWagers && n.actions.includes('bet 50')
          ? r.hands[n.player].map(() => n.actions.map((x) => (x === 'check' ? 1 : 0)))
          : r.strategy(n),
    };
  });
  assert.ok(
    noBase.rows.length > 0 && noBase.rows.every((r) => r.mapped === null && r.delta === null),
  );
  assert.equal(noBase.coverage, 0);
  assert.equal(noBase.mappedEV, null);
});
