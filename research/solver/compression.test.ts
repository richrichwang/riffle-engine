import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cardId,
  cardName,
  compressRivers,
  compressedAction,
  compressedMix,
  runCompression,
  runTurnLab,
  createStudySession,
  type Hand,
  type RiverCase,
} from './index.js';
const json = (name: string) =>
  JSON.parse(readFileSync(new URL(name + '-example.json', import.meta.url), 'utf8'));
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-7, x + ' vs ' + y);
test('full range keeps 99% against the solver and verifies each floor after serialization', () => {
  const r = runCompression(json('compress'));
  const copy = JSON.parse(JSON.stringify(r));
  assert.equal(r.handCount, 85);
  assert.equal(r.ruleCount, 2);
  assert.ok(r.frontier[0].ev < r.targetEV && r.ev >= r.targetEV);
  assert.ok(r.floorEV < r.protectedPlan.targetFloorEV);
  assert.ok(
    r.protectedPlan.ev >= r.targetEV && r.protectedPlan.floorEV >= r.protectedPlan.targetFloorEV,
  );
  assert.ok(r.protectedPlan.ruleCount < r.handCount);
  for (const group of r.rules)
    for (const hand of group.hands) {
      const reversed = hand.slice().reverse() as Hand;
      assert.ok(compressedAction(copy, reversed).length);
      const { actions, mix } = compressedMix(copy, reversed);
      assert.equal(actions.length, mix.length);
      near(
        mix.reduce((s, x) => s + x, 0),
        1,
      );
    }
  assert.throws(() => compressedAction(copy, [cardId('2s'), cardId('3s')]));
  assert.throws(() => compressedMix(copy, copy.rules[0].hands[0], ['unknown']));
});
test('compression handles zero EV, blockers and invalid targets', () => {
  const c = {
    ...json('compress'),
    board: '2s 3d 5d 6d Kd',
    oop: 'AsAc,TsJc',
    ip: 'Ad4d',
    iterations: 3,
    betSizes: [[], []],
  };
  const r = runCompression(c);
  near(r.ev, 0);
  assert.equal(r.retention, null);
  assert.equal(r.ruleCount, 1);
  assert.throws(() => runCompression({ ...c, retain: 0 }));
  assert.throws(() => runCompression({ ...c, retain: 1.5 }));
  assert.throws(() => runCompression({ ...c, seat: 2 }));
});
test('turn compression replays the reported EV and reranks overrides when the split changes', () => {
  const t = runTurnLab(json('turn')),
    c = t.compression;
  const { cases, hand } = t.hands[t.initial];
  near(
    cases.reduce(
      (s, x) =>
        s +
        x.probability *
          x.ev[
            c.overrides.find((o) => o.card === x.card)?.action ??
              (c.matches.includes(x.card) ? c.yes : c.no)
          ],
      0,
    ),
    c.ev,
  );
  assert.equal(c.ruleCount, 4);
  assert.ok(c.ev >= c.solverEV * 0.99);
  assert.deepEqual(c.overrides.map((o) => cardName(o.card)).sort(), ['Tc', 'Td']);
  const exact = compressRivers(t.board, hand, cases, 1);
  assert.ok(exact.ev + 1e-9 >= exact.solverEV);
  assert.ok(exact.ruleCount >= c.ruleCount);
});
test('three distinct optimal plays require at least three clauses', () => {
  const board = 'Th 5h 2c 2s'.split(' ').map(cardId);
  const hand = [cardId('Qh'), cardId('Jh')] as Hand;
  const rows: RiverCase[] = ['Ad', 'Ks', '4c'].map((card, i) => ({
    card: cardId(card),
    probability: 1,
    ev: [0, 1, 2].map((j) => (j === i ? 5 : 0)),
    mix: [0, 1, 2].map((j) => Number(i === j)),
  }));
  const result = compressRivers(board, hand, rows);
  assert.equal(result.ruleCount, 3);
  near(result.ev, 5);
  assert.equal(compressRivers(board, hand, rows, 0.3).ruleCount, 1);
});
test('study paths can be navigated without retraining or reusing a stale tree', () => {
  const c = { ...json('flop'), iterations: 1 },
    study = createStudySession();
  const go = (line: string[], pot = c.pot) => {
    const r = study({ mode: 'flop', config: { ...c, line, pot } });
    if (r.mode !== 'flop') throw new Error('Wrong mode');
    return r;
  };
  const root = go([]);
  assert.equal(root.decision?.player, 0);
  const turn = go(['check', 'check']);
  near(
    turn.runouts.reduce((s, x) => s + x.probability, 0),
    1,
  );
  const river = go(['check', 'check', '2c', 'check', 'check', '3s']);
  assert.equal(river.board.length, 5);
  assert.equal(go([], 80).pot, 80);
  assert.throws(() => go(['check', 'check', 'Jh']));
});
