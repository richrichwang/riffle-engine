import assert from 'node:assert/strict';
import { test } from 'node:test';
import { solveWideFlop, solveWideTurn, type WideTurnConfig } from './wide.js';

const menu = {
  betSizes: [[0.5, 1], [0.5]] as [number[], number[]],
  raiseSizes: [0.5],
  maxRaises: 1,
};
const spot: WideTurnConfig = {
  ...menu,
  river: menu,
  board: 'Ah 9h 6h 2h',
  pot: 100,
  stack: 140,
  oop: 'AA,JJ,AKs,QJs:0.5,77',
  ip: 'JJ,TT,AKs,KQs:0.5,88',
  iterations: 4,
};
function close(a: number, b: number, eps = 1e-6) {
  assert.ok(Math.abs(a - b) < eps, a + ' vs ' + b);
}
test('A public suit swap collapses only interchangeable private hands. Every physical blocker still contributes', () => {
  for (const smallSums of [false, true]) {
    const c = { ...spot, smallSums, iterations: 2 };
    const g = solveWideTurn(c);
    const explicit = solveWideTurn({ ...c, suitIsomorphism: false });
    assert.ok(g.trainingBytes < explicit.trainingBytes);
    assert.ok(g.policyBytes < explicit.policyBytes);
    const replay = g.replay();
    for (const p of [0, 1]) {
      close(g.floorEV[p], replay.floorEV[p]);
      close(g.ev[p], replay.ev[p]);
      close(g.ev[p], explicit.ev[p], 1e-4);
    }
    // Every club, spade and diamond is interchangeable on this board.
    const action = g.inspect(['check', 'check', '3h']);
    const classes = new Map<string, number[]>();
    for (const { hand, mix } of action.rows) {
      const key = hand
        .map((c) => (c >> 2) * 2 + Number((c & 3) === 1))
        .sort()
        .join(',');
      if (classes.has(key)) assert.deepEqual(mix, classes.get(key));
      else classes.set(key, mix);
    }
    assert.ok(classes.size < action.rows.length);
  }
});
test('Detaching the workspace preserves a policy, including aliases and the short format', () => {
  const check = { ...menu, betSizes: [[], []] as [number[], number[]], maxRaises: 0 };
  for (const smallSums of [false, true]) {
    const c = { ...spot, ...check, turn: check, board: 'Ah 9h 6h', iterations: 3, smallSums };
    const g = solveWideFlop(c);
    const path = ['check', 'check', '3s', 'check', 'check', '5c'];
    const decision = g.inspect(path);
    const before = g.replay();
    assert.ok(g.workspaceBytes > 0);
    const another = solveWideTurn(spot);
    assert.deepEqual(g.inspect(path), decision);
    g.releaseWorkspace();
    g.releaseWorkspace();
    assert.equal(g.workspaceBytes, 0);
    assert.ok(another.workspaceBytes > 0);
    assert.deepEqual(g.inspect(path), decision);
    assert.deepEqual(g.replay(), before);
    close(g.exploitability, before.exploitability);
  }
});
test('Small accumulators save only average storage. Invalid and sampled requests fail', () => {
  for (const averaging of ['compact', 'packedPredictive', 'predictive'] as const) {
    const big = solveWideTurn({ ...spot, averaging });
    const small = solveWideTurn({ ...spot, averaging, smallSums: true });
    assert.equal(small.trainingBytes - big.trainingBytes, small.policyBytes - big.policyBytes);
    assert.ok(small.trainingBytes < big.trainingBytes);
    assert.deepEqual(big.rows, small.rows);
    close(small.exploitability, small.replay().exploitability);
    close(big.exploitability, small.exploitability, 0.03);
  }
  assert.throws(
    () => solveWideTurn({ ...spot, backend: 'typescript', smallSums: true }),
    /smallSums/,
  );
  assert.throws(() => solveWideTurn({ ...spot, smallSums: 1 as unknown as boolean }), /smallSums/);
  assert.throws(
    () => solveWideFlop({ ...spot, turn: menu, board: 'Ah 9h 6h', samples: 3, smallSums: true }),
    /smallSums/,
  );
});
test('Unequal range weights disable unsafe suit folds', () => {
  const c = { ...spot, oop: 'AcAd,AsAd:0.3,AcAs:0.25,KhJh', iterations: 2 };
  const a = solveWideTurn(c),
    b = solveWideTurn({ ...c, suitIsomorphism: false });
  assert.equal(a.trainingBytes, b.trainingBytes);
  assert.deepEqual(a.rows, b.rows);
  close(a.exploitability, b.exploitability);
});
