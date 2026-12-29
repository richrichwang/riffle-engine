import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardId, cardName } from '../../shared/analyzer.js';
import { solveFlopConfig, type FlopConfig } from './flop.js';
import type { TurnDecision, TurnRunout } from './turn.js';
import type { Hand } from './river.js';

const menu: FlopConfig['turn'] = { betSizes: [[0.5], []], raiseSizes: [], maxRaises: 0 };
const config: FlopConfig = {
  ...menu,
  turn: menu,
  river: menu,
  pot: 100,
  stack: 250,
  board: 'Jh 8h 5h',
  oop: 'AQs,T9s:50%',
  ip: 'KQs,76s:25%',
  iterations: 5,
};
const checks = ['check', 'check'];
function near(x: number, y: number) {
  assert.ok(Math.abs(x - y) < 1e-8, x + ' vs ' + y);
}
function compareDecisions(a: TurnDecision, b: TurnDecision) {
  assert.deepEqual(a.board, b.board);
  assert.equal(a.player, b.player);
  assert.deepEqual(a.actions, b.actions);
  assert.deepEqual(
    a.rows.map((r) => r.hand),
    b.rows.map((r) => r.hand),
  );
  for (const [i, row] of a.rows.entries()) {
    near(row.mass, b.rows[i].mass);
    row.mix.forEach((x, j) => near(x, b.rows[i].mix[j]));
    row.ev.forEach((x, j) => near(x, b.rows[i].ev[j]));
  }
}
function compareRunouts(a: TurnRunout[], b: TurnRunout[]) {
  assert.deepEqual(
    a.map((r) => r.card),
    b.map((r) => r.card),
  );
  near(
    a.reduce((n, r) => n + r.probability, 0),
    1,
  );
  for (const [i, r] of a.entries()) {
    near(r.pot, b[i].pot);
    near(r.probability, b[i].probability);
    near(r.ev[0], b[i].ev[0]);
    near(r.ev[1], b[i].ev[1]);
  }
}

test('suit reuse preserves every turn, both players and nested permuted river reports', () => {
  const full = solveFlopConfig({ ...config, suitIsomorphism: false });
  const fast = solveFlopConfig(config);
  assert.equal(full.storedDecisionCount, full.decisionCount);
  assert.equal(fast.decisionCount, full.decisionCount);
  assert.ok(fast.storedDecisionCount < full.decisionCount / 3);
  near(full.ev[0], fast.ev[0]);
  near(full.exploitability, fast.exploitability);
  compareDecisions(full.inspect(), fast.inspect());
  for (const line of full.lines) {
    const turns = full.runouts(line);
    compareRunouts(turns, fast.runouts(line));
    for (const { card } of turns) {
      const turn = [...line, cardName(card)];
      compareDecisions(full.inspect(turn), fast.inspect(turn));
      for (const river of ['3c', '3d', '3s', 'Qs', 'Ac']) {
        if (card === cardId(river)) continue;
        const path = [...turn, ...checks, river];
        assert.deepEqual(full.describe(path), fast.describe(path));
        compareDecisions(full.inspect(path), fast.inspect(path));
        const reply = [...path, full.inspect(path).actions[1]];
        compareDecisions(full.inspect(reply), fast.inspect(reply));
      }
    }
  }
  // A fixed hand can break the symmetry both now and after the next card.
  for (const p of [0, 1] as const) {
    const known = (p === 0 ? ['Qc', 'Ac'] : ['Ks', 'Qs']).map(cardId) as Hand;
    for (const line of [checks, [...checks, '2c', ...checks]]) {
      const runs = fast.runouts(line, p, known);
      compareRunouts(full.runouts(line, p, known), runs);
      assert.ok(runs.every((r) => !known.includes(r.card)));
    }
  }
  assert.throws(() => fast.inspect([...checks, '2c', ...checks, '2c']), /blocked/);
});

test('one different combo weight forbids swapping the two unused suits', () => {
  for (const seat of ['oop', 'ip']) {
    const s = solveFlopConfig({
      ...config,
      board: 'Jh 8h 5s',
      [seat]: 'AdQd:50%,AcQc:49%',
      iterations: 1,
    });
    assert.equal(s.storedDecisionCount, s.decisionCount);
  }
  const paired = solveFlopConfig({ ...config, board: 'Jh Jd 5s', iterations: 1 });
  assert.ok(paired.storedDecisionCount < paired.decisionCount);
  const hand = [cardId('Ad'), cardId('Qd')] as Hand;
  const direct = solveFlopConfig({
    ...config,
    board: 'Jh Jd 5s',
    iterations: 1,
    suitIsomorphism: false,
  });
  compareRunouts(direct.runouts(checks, 0, hand), paired.runouts(checks, 0, hand));
});

test('wide ranges, noncanonical hand order and all-in branches keep physical blockers', () => {
  const wide: FlopConfig = {
    ...config,
    stack: 50,
    iterations: 2,
    oop: 'KK+,AKs,QJs,76s',
    ip: 'QJs,98s,TT+,65s:25%',
  };
  const a = solveFlopConfig(wide),
    b = solveFlopConfig({ ...wide, suitIsomorphism: false });
  near(a.ev[0], b.ev[0]);
  near(a.exploitability, b.exploitability);
  const line = ['bet 50', 'call'];
  compareRunouts(a.runouts(line), b.runouts(line));
  const known = [cardId('Qs'), cardId('Js')] as Hand;
  compareRunouts(a.runouts([...line, 'Kc'], 1, known), b.runouts([...line, 'Kc'], 1, known));
});
