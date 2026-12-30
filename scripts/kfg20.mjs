import { solveWideNative } from '../research/solver/native.ts';
import { execFileSync } from 'node:child_process';
import { cpus } from 'node:os';
import assert from 'node:assert/strict';

const [binary, peer] = process.argv.slice(2);
const commit = '2319e0d5f1bd6f5976faf4d1041ff0b49605e192';
const menu = {
  betSizes: [
    [0.5, 64],
    [0.5, 64],
  ],
  raiseSizes: [64],
  maxRaises: 1,
};
for (const street of ['turn', 'flop']) {
  const turn = street === 'turn';
  const config = {
    board: turn ? '9s 8h 3s 2d' : '9s 8h 3s',
    pot: 100,
    stack: 100,
    oop: 'AA,KK,QQ,AKs,AKo,AQs,A5s',
    ip: 'QQ,JJ,TT,99,AKo,AQs,AQo,AJs,ATs,KQs,KJs,KTs,QJs,JTs,T9s',
    ...menu,
    turn: turn ? undefined : menu,
    river: menu,
  };
  for (const mode of ['uniform', 'fixed', 'timed']) {
    const uniform = mode === 'uniform';
    const budgetMs = mode === 'timed' ? (turn ? 250 : 3000) : 0;
    const iterations = budgetMs ? 1000000 : 50;
    function remote(order = 'aligned') {
      return JSON.parse(
        execFileSync(peer, [street, String(uniform ? 0 : iterations), String(budgetMs), order], {
          env: { ...process.env, OMP_NUM_THREADS: '1' },
          encoding: 'utf8',
        }),
      );
    }
    function local() {
      const { policies, ...r } = solveWideNative(
        {
          ...config,
          iterations: uniform ? 1 : iterations,
          budgetMs,
          openingPrior: uniform ? 'uniform' : undefined,
          inspect: [],
        },
        { binary },
      );
      return r;
    }
    for (let trial = 0; trial < (uniform ? 1 : 2); trial++) {
      const nativeFirst = (trial === 0) === turn;
      const row = {
        commit,
        street,
        config,
        mode,
        budgetMs,
        trial,
        nativeFirst,
        cpu: cpus()[0].model,
      };
      if (uniform) row.original = remote('original');
      if (nativeFirst) row.native = local();
      row.peer = remote();
      if (!nativeFirst) row.native = local();
      const { peer: p, native: n } = row;
      assert.equal(n.threads, 1);
      assert.equal(p.missingTwins, 0);
      assert.deepEqual(n.hands, p.hands);
      assert.equal(
        n.boards.reduce((s, b, i) => s + b * n.decisions[i], 0),
        p.decisionNodes,
      );
      if (uniform) {
        for (const metric of ['ev', 'floorEV'])
          for (const seat of [0, 1]) assert.ok(Math.abs(n[metric][seat] - p[metric][seat]) < 1e-3);
        assert.ok(Math.abs(n.exploitability - p.exploitability) < 1e-3);
      } else if (budgetMs) {
        for (const x of [n, p]) assert.ok(x.clock >= budgetMs && x.iterations > 0);
      } else {
        for (const x of [n, p]) assert.equal(x.iterations, iterations);
      }
      for (const x of [n, p])
        assert.ok(Math.abs(100 - x.floorEV[0] - x.floorEV[1] - 2 * x.exploitability) < 1e-5);
      console.log(JSON.stringify(row));
    }
  }
}
