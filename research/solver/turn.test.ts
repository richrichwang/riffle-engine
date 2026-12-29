import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardId, cardName } from '../../shared/analyzer.js';
import { solveTurn, type TurnSpot } from './turn.js';
import { type Hand } from './river.js';

const hole = (s: string) => s.split(' ').map(cardId) as Hand;
const combo = (s: string, weight = 1) => ({ hand: hole(s), weight });
const checks: TurnSpot['river'] = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 };
const fixture: TurnSpot = {
  board: '2c 7d 9h Js'.split(' ').map(cardId),
  ranges: [[combo('As Ah')], [combo('Ks Kh', 1), combo('Ks Kd', 3)]],
  pot: 100,
  stack: 100,
  ...checks,
  river: checks,
};
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-8, x + ' vs ' + y);
const checked = ['check', 'check'];

test('weighted runouts remove all blockers and split the pot over 44 rivers per deal', () => {
  const s = solveTurn(fixture, 2);
  // Two remaining kings win for KK. No single card can complete a flush or straight.
  near(s.ev[0], (100 * 42) / 44);
  near(s.ev[1], (100 * 2) / 44);
  near(s.exploitability, 0);
  const runs = s.runouts(checked);
  assert.equal(runs.length, 45);
  assert.ok(!runs.some((r) => r.card === cardId('Ks')));
  near(runs.find((r) => r.card === cardId('Kh'))!.probability, 3 / (4 * 44));
  near(runs.find((r) => r.card === cardId('Kd'))!.probability, 1 / (4 * 44));
  near(
    runs.reduce((a, r) => a + r.probability, 0),
    1,
  );
  const known = s.runouts(checked, 1, hole('Kh Ks'));
  assert.equal(known.length, 44);
  for (const r of known) near(r.probability, 1 / 44);
  for (const r of runs) {
    const decision = s.inspect([...checked, cardName(r.card)]);
    near(decision.rows[0].mass, 4 * r.probability);
    near(decision.rows[0].ev[0], r.ev[0]);
  }
  near(s.inspect().rows[0].ev[0], s.ev[0]);

  // After Qd, the only remaining opposing hands each share a private card.
  // Decimal subtraction leaves a positive residue for 0.1 + 0.2 - 0.1 - 0.2.
  const overlap = solveTurn(
    {
      ...fixture,
      ranges: [fixture.ranges[0], [combo('As Ks', 0.1), combo('Ah Kh', 0.2), combo('Qd Qs')]],
    },
    1,
  );
  assert.deepEqual(overlap.inspect([...checked, 'Qd']).rows, []);
  assert.equal(overlap.runouts(checked).length, 44);
});

test('a called turn jam deals the river without additional betting', () => {
  const s = solveTurn(
    { ...fixture, betSizes: [[1], []], river: { ...checks, betSizes: [[1], [1]] } },
    3,
  );
  const turn = s.inspect(['bet 100']);
  assert.deepEqual(turn.actions, ['fold', 'call']);
  for (const row of turn.rows) {
    near(row.ev[0], 0);
    near(row.ev[1], (300 * 2) / 44 - 100);
  }
  const jam = ['bet 100', 'call'];
  const runs = s.runouts(jam, 1, hole('Ks Kh'));
  for (const r of runs) {
    assert.equal(r.pot, 300);
    near(r.ev[1], cardName(r.card)[0] === 'K' ? 300 : 0);
  }
  assert.throws(() => s.inspect([...jam, '2s']), /decision/);
});

test('inspect traverses wider river menus and matches root EV under the joint policy', () => {
  const s = solveTurn(
    {
      ...fixture,
      betSizes: [[0.5], []],
      river: { betSizes: [[0.25, 0.5, 1], [0.5]], raiseSizes: [1], maxRaises: 1 },
    },
    8,
  );
  const [row] = s.inspect().rows;
  near(row.ev[0] * row.mix[0] + row.ev[1] * row.mix[1], s.ev[0]);
  const after = s.inspect([...checked, 'Qh']);
  assert.deepEqual(after.actions, ['check', 'bet 25', 'bet 50', 'bet 100']);
  const raised = s.inspect([...checked, 'Qh', 'bet 25', 'raise to 100']);
  near(raised.rows[0].ev[0], 0);
  near(raised.rows[0].ev[1], 225);
  for (const line of s.lines)
    near(
      s.runouts(line).reduce((sum, r) => sum + r.probability, 0),
      1,
    );
});

test('target stops at a checkpoint and invalid or excessive turn inputs fail early', () => {
  assert.equal(
    solveTurn(fixture, 50, { targetExploitability: 0.001, checkEvery: 3 }).iterations,
    3,
  );
  assert.throws(() => solveTurn({ ...fixture, board: [0, 0, 1, 2] }, 3), /four distinct/);
  assert.throws(
    () =>
      solveTurn(
        { ...fixture, river: { betSizes: [[1], [1]], raiseSizes: [1, 2], maxRaises: 40 } },
        1,
      ),
    /too large/,
  );
  const s = solveTurn(fixture, 1);
  assert.throws(() => s.inspect([...checked, 'Ks']), /blocked/);
  assert.throws(() => s.runouts(['check']), /turn path/);
  assert.throws(() => s.runouts(checked, 0, hole('Ac Kh')), /range/);
});
