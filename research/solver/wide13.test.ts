import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardId, cardName } from '../../shared/analyzer.js';
import { solveWideFlop, solveWideTurn, type WideDecision, type WideTurnConfig } from './wide.js';

const check: WideTurnConfig['river'] = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 };
const spot: WideTurnConfig = {
  board: 'Qs 9h 6d 3c',
  pot: 200,
  stack: 500,
  oop: 'JJ:25%,AKs',
  ip: 'QJs:75%,TT',
  betSizes: [[0.25, 0.75], [0.5]],
  raiseSizes: [0.5, 1],
  maxRaises: 2,
  river: check,
  iterations: 1,
};
function close(x: number, y: number) {
  assert.ok(Math.abs(x - y) < 1e-6, x + ' vs ' + y);
}
function checkAllHands(view: WideDecision, expected: number[]) {
  assert.equal(view.actions.length, expected.length);
  assert.ok(view.rows.length > 0);
  for (const row of view.rows) {
    expected.forEach((v, i) => close(v, row.mix[i]));
    close(
      row.mix.reduce((sum, p) => sum + p, 0),
      1,
    );
  }
}

test('Opening mass is independent of the number of sizes, including capped and binary decisions', () => {
  for (const backend of ['wasm', 'typescript'] as const) {
    const game = solveWideTurn({ ...spot, backend });
    assert.equal(game.openingPrior, 'balanced');
    checkAllHands(game, [0.5, 0.25, 0.25]);
    checkAllHands(game.inspect(['check']), [0.5, 0.5]);
    checkAllHands(game.inspect(['bet 50']), [0.35, 0.45, 0.1, 0.1]);
    checkAllHands(game.inspect(['bet 50', 'raise to 200', 'raise to 500']), [0.35, 0.65]);
    const wider = solveWideTurn({ ...spot, backend, betSizes: [[0.25, 0.5, 0.75, 1], [0.5]] });
    checkAllHands(wider, [0.5, 0.125, 0.125, 0.125, 0.125]);
    const legacy = solveWideTurn({ ...spot, backend, openingPrior: 'uniform' });
    checkAllHands(legacy, [1 / 3, 1 / 3, 1 / 3]);
    assert.equal(
      solveWideTurn({ ...spot, backend, averaging: 'accelerated' }).openingPrior,
      'uniform',
    );
    assert.equal(solveWideTurn({ ...spot, ...check, backend }).openingPrior, 'uniform');
    const trained = solveWideTurn({ ...spot, backend, iterations: 4 });
    assert.notDeepEqual(trained.rows, game.rows);
    close(trained.replay().exploitability, trained.exploitability);
  }
  assert.throws(
    () => solveWideTurn({ ...spot, openingPrior: 'other' as 'balanced' }),
    /opening prior/,
  );
});

test('Balanced flop initialization on packed starts stops at the turn', () => {
  const c = { ...spot, board: 'Qs 9h 6d', turn: { ...check, betSizes: spot.betSizes } };
  const normal = solveWideFlop({ ...c, openingPrior: 'uniform' });
  assert.equal(normal.openingPrior, 'uniform');
  checkAllHands(normal, [1 / 3, 1 / 3, 1 / 3]);
  const g = solveWideFlop(c);
  assert.equal(g.openingPrior, 'balanced');
  checkAllHands(g, [0.5, 0.25, 0.25]);
  checkAllHands(g.inspect(['check', 'check', '2d']), [1 / 3, 1 / 3, 1 / 3]);
  const sampled = solveWideFlop({ ...c, samples: 4, averaging: 'refined' });
  assert.equal(sampled.openingPrior, 'uniform');
  checkAllHands(sampled, [1 / 3, 1 / 3, 1 / 3]);
});

test('Compact river policies resolve both suit aliases in physical hand order and reject blocked cards', () => {
  const c = {
    ...spot,
    board: 'Ks 9s 3s',
    ...check,
    turn: check,
    river: { ...check, betSizes: spot.betSizes, raiseSizes: [0.5], maxRaises: 1 },
    iterations: 3,
  };
  const game = solveWideFlop({ ...c, backend: 'wasm' });
  const reference = solveWideFlop({ ...c, backend: 'typescript' });
  assert.ok(game.representatives < 2352 / 2);
  assert.ok(game.policyBytes > 0 && game.policyBytes < game.strategyBytes / 4);
  assert.equal(reference.policyBytes, reference.strategyBytes / 2);
  for (const turn of ['2c', '2h', '2d']) {
    for (const river of ['Jd', 'Jh', 'Jc']) {
      const line = ['check', 'check', turn, 'check', 'check', river];
      for (const view of [line, [...line, 'bet 50']]) {
        const a = game.inspect(view),
          b = reference.inspect(view);
        assert.deepEqual(a.actions, b.actions);
        assert.deepEqual(
          a.rows.map((h) => h.hand),
          b.rows.map((h) => h.hand),
        );
        for (const [i, row] of a.rows.entries()) {
          assert.ok(!row.hand.includes(cardId(river)));
          row.mix.forEach((v, j) => close(v, b.rows[i].mix[j]));
        }
      }
    }
  }
  const replay = game.replay();
  close(game.exploitability, replay.exploitability);
  const versus = game.versus(({ board, line }) => {
    if (board.length !== 5) return null;
    const history = [
      'check',
      'check',
      cardName(board[3]),
      'check',
      'check',
      cardName(board[4]),
      ...line.slice(4),
    ];
    return game.inspect(history).rows.flatMap((row) => row.mix);
  });
  for (const p of [0, 1]) close(versus[p], game.ev[p]);
  assert.throws(() => game.inspect(['check', 'check', '2h', 'check', 'check', '2h']), /Blocked/);
});

test('A river blocking the entire opposing range has no stored strategy or stale alias', () => {
  const game = solveWideTurn({
    ...spot,
    ...check,
    board: 'Js 9s 3s 6s',
    oop: 'AKs,KQs',
    ip: 'AsTs',
    river: { ...check, betSizes: spot.betSizes },
    backend: 'wasm',
    iterations: 3,
  });
  assert.ok(game.representatives < 48);
  for (const river of ['As', 'Ts']) {
    const view = game.inspect(['check', 'check', river]);
    checkAllHands(view, [1 / 3, 1 / 3, 1 / 3]);
    assert.ok(view.rows.every(({ hand }) => !hand.includes(cardId(river))));
  }
  close(game.replay().exploitability, game.exploitability);
});

type Measurement = {
  backend: string;
  ev: number[];
  elapsedMs: number;
  iterations: number;
  representatives: number;
  exploitability: number;
};
type Profile = Measurement & {
  openingPrior: string;
  strategyBytes: number;
  policyBytes: number;
  floorEV: number[];
  replay: {
    policies: number;
    versus: number[];
    edge: number;
    judgeEdge?: number;
    edgeByStreet?: number[];
    self?: { exploitability: number };
  };
};
type Trial = {
  name: string;
  board: string;
  pot: number;
  order: string[];
  mode: string;
  budgetMs?: number;
  mismatchPct: number;
  peer: Measurement & { version: string; workers: number };
  v12: Profile;
  v13: Profile;
};
test('Matched solves use the whole tree, both seats and the same opponent for each Riffle version', () => {
  const trials: Trial[] = readFileSync(new URL('wide13.ndjson', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row));
  assert.equal(trials.length, 16);
  assert.equal(new Set(trials.map((t) => t.board)).size, 6);
  for (const name of ['connected', 'draw', 'high', 'dry', 'twoTone', 'low']) {
    const fixed = trials.find((t) => t.name === name && t.mode === 'fixed');
    const timed = trials.find((t) => t.name === name && t.mode === 'timed');
    assert.ok(fixed && timed);
    assert.equal(timed.board, fixed.board);
    assert.deepEqual(timed.order, ['peer', ...fixed.order.slice(1).reverse()]);
    const flop = fixed.board.split(' ').length === 3;
    assert.equal(timed.budgetMs, flop ? 35000 : 12000);
    const repeat = trials.find((t) => t.name === name && t.mode === 'repeat');
    const games = [fixed, timed];
    if (!flop) {
      assert.ok(repeat);
      assert.deepEqual(repeat.order, fixed.order);
      assert.equal(repeat.board, fixed.board);
      assert.equal(repeat.budgetMs, 12000);
      games.push(repeat);
    }
    for (const row of games) {
      assert.equal(row.peer.version, '0.5.0');
      assert.equal(row.peer.workers, 1);
      const models = [row.peer, row.v12, row.v13];
      const times = models.map((m) => m.elapsedMs);
      close(row.mismatchPct, 100 * (Math.max(...times) / Math.min(...times) - 1));
      for (const model of models) {
        assert.equal(model.backend, 'wasm');
        assert.equal(model.representatives, row.peer.representatives);
        assert.ok(model.elapsedMs > 0 && model.iterations > 0);
        if (row === fixed) assert.equal(model.iterations, flop ? 40 : 136);
        assert.ok(Math.abs(model.ev[0] + model.ev[1] - row.pot) < 1e-4);
      }
      assert.equal(row.v12.openingPrior, 'uniform');
      assert.equal(row.v13.openingPrior, 'balanced');
      assert.equal(row.v12.strategyBytes, row.v13.strategyBytes);
      assert.equal(row.v12.strategyBytes, 2 * row.v12.policyBytes);
      if (row.peer.representatives < (flop ? 2352 : 48))
        assert.ok(row.v13.policyBytes < row.v12.policyBytes);
      for (const profile of [row.v12, row.v13]) {
        const { replay: r, floorEV, exploitability } = profile;
        assert.equal(r.policies, flop ? 327232 : 16838);
        close(exploitability, (row.pot - floorEV[0] - floorEV[1]) / 2);
        close(r.edge, (r.versus[0] + r.versus[1] - row.pot) / 2);
        assert.ok(r.edge >= -exploitability - 1e-4 && r.edge <= row.peer.exploitability + 1e-4);
        if (!flop) {
          assert.ok(r.edgeByStreet && r.judgeEdge !== undefined);
          assert.ok(Math.abs(r.judgeEdge - r.edge) < 1e-4);
          assert.ok(Math.abs(r.edgeByStreet[0] + r.edgeByStreet[1] - r.edge) < 1e-4);
        } else if (row === fixed) {
          assert.ok(r.self && Math.abs(r.self.exploitability - exploitability) < 1e-4);
        }
      }
    }
  }
});
