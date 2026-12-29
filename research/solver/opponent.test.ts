import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cardId } from '../../shared/analyzer.js';
import {
  adaptRiver,
  parseOpponentHistory,
  runOpponentLab,
  type CompletedHand,
  type OpponentConfig,
} from './opponent.js';
import { buildTree, rangeFromText, type Solution, type RiverSpot } from './river.js';

const near = (a: number, b: number, tolerance = 1e-8) =>
  assert.ok(Math.abs(a - b) <= tolerance, a + ' vs ' + b);
const board = '2c 3d 6s 8h Td'.split(' ').map(cardId);

function scenario(hero: 0 | 1): Solution {
  const spot: RiverSpot = {
    board,
    pot: 100,
    stack: 100,
    betSizes: [[1], []],
    raiseSizes: [],
    maxRaises: 0,
    ranges:
      hero === 0
        ? [rangeFromText('JcJh', board), rangeFromText('AcAd,9c9h', board)]
        : [rangeFromText('AcAd,9c9h', board), rangeFromText('JcJh,9c9h,AcAd', board)],
  };
  const { root, decisions } = buildTree(spot);
  const hands: Solution['hands'] = [
    spot.ranges[0].map((h) => h.hand),
    spot.ranges[1].map((h) => h.hand),
  ];
  // Hand-written reference policies, only the action probabilities matter.
  return {
    spot,
    root,
    decisions,
    hands,
    ev: [50, 50],
    exploitability: 0,
    iterations: 1,
    averageExponents: [2, 2],
    strategy(node) {
      if (node.actions.length === 1) return hands[node.player].map(() => [1]);
      if (node.player === hero) return hands[hero].map(() => [1, 0]);
      return [
        [0, 1],
        [1, 0],
      ]; // AA bets/calls, 99 checks/folds.
    },
  };
}
function history(hero: 0 | 1, n = 30): CompletedHand[] {
  return Array.from({ length: n }, (_, k) => ({
    handId: String(k),
    oop: hero ? 'Fox' : 'Me',
    ip: hero ? 'Me' : 'Fox',
    streets: [{ street: 'river', pot: 100, actions: ['bet 100', 'fold'] }],
  }));
}

test('completed hands are replayed with the correct seat and raise fractions', () => {
  const hand: CompletedHand = {
    handId: 'one',
    oop: 'Me',
    ip: 'Fox',
    streets: [
      { street: 'flop', pot: 100, actions: ['bet 50', 'call'] },
      { street: 'turn', pot: 200, actions: ['check', 'check'] },
      { street: 'river', pot: 200, actions: ['check', 'bet 100', 'raise to 300', 'call'] },
    ],
  };
  const rows = parseOpponentHistory(JSON.stringify([hand]));
  assert.equal(rows.length, 8);
  assert.deepEqual(rows.at(-1), {
    handId: 'one',
    player: 'Fox',
    street: 'river',
    position: 'ip',
    action: 'call',
    size: 0,
    facing: 'raise',
    facingSize: 0.5,
  });
  assert.equal(rows[6].size, 0.5);
  assert.deepEqual(parseOpponentHistory(JSON.stringify(rows)), rows);
  const alias = parseOpponentHistory(
    'handId,player,street,position,facing,facingSize,action,size\r\n1,"Fox, ""Blue""",river,ip,bet,1,call,0\r\n',
  );
  assert.equal(alias[0].player, 'Fox, "Blue"');
  assert.throws(() =>
    parseOpponentHistory([
      { ...hand, streets: [{ street: 'river', pot: 100, actions: ['check', 'call'] }] },
    ]),
  );
  assert.throws(() =>
    parseOpponentHistory([
      { ...hand, streets: [{ street: 'river', pot: 100, actions: ['bet 50'] }] },
    ]),
  );
  assert.throws(() => parseOpponentHistory([{ ...rows[0], size: -1 }]));
  assert.throws(() => parseOpponentHistory('bad header'));
});

test('a hidden strong hand still calls more often and the EV floor constrains the response', () => {
  const sol = scenario(0);
  const report = adaptRiver(sol, {
    line: [],
    opponent: 'Fox',
    priorWeight: 10,
    riskBudget: 10,
    history: history(0),
  });
  const fold = report.nodes.find((n) => n.line[0] === 'bet 100')!;
  near(fold.baseline[0], 0.5);
  near(fold.posterior[0], 0.875);
  near(fold.intervals[0][0], 0.8864866068260312);
  near(fold.intervals[0][1], 1);
  assert.equal(fold.samples, 30);
  const [r] = report.rows;
  // AA calls 1/4, 99 folds every time. A blanket 7/8-fold policy for
  // both hands would give bet EV 93.75. The actual conditional EV is 75.
  near(r.actionEV[0], 50);
  near(r.actionEV[1], 75);
  near(r.baselineEV, 50);
  near(r.adaptedEV, 75);
  near(r.gain, 25);
  near(r.costIfWrong!, 50);
  assert.deepEqual(r.adaptedMix, [0, 1]);
  // A perfect adversary calls AA and folds 99, yielding 0 on our bet.
  // Give up 10 starting chips at most, so mix in 20% of the response.
  near(report.safety.baselineFloor, 50);
  near(report.safety.adaptedFloor, 0);
  near(report.safety.guardedFloor, 40, 0.00001);
  near(report.safety.adaptationWeight, 0.2, 0.000001);
  near(r.guardedMix[1], 0.2, 0.000001);
  near(r.guardedEV, 55, 0.00001);
  near(r.guardedCostIfWrong!, 10, 0.00001);
  assert.deepEqual(sol.strategy(sol.root), [[1, 0]]);
});

test('card removal and past opponent actions change the responding range before decisions', () => {
  const sol = scenario(1);
  const config = { line: ['bet 100'], opponent: 'Fox', priorWeight: 10, history: history(1) };
  const result = adaptRiver(sol, config);
  const [jacks, nines, aces] = result.rows;
  // Strong hands bet with certainty, weak hands now bet 75%. On this
  // line against JJ, 3 out of 7 hands lose at showdown and 4 win.
  near(jacks.lineProbability, 0.875);
  near(jacks.actionEV[1], (300 * 3) / 7 - 100);
  near(jacks.adaptedEV, (300 * 3) / 7 - 100);
  near(nines.actionEV[1], -100);
  near(aces.actionEV[1], 200);
  assert.equal(aces.costIfWrong, null); // no support for this line in the old model
  assert.deepEqual(nines.adaptedMix, [1, 0]);
  const aceReport = adaptRiver(sol, { ...config, hero: 'Ad Ac' });
  assert.equal(aceReport.initial, 2);
  assert.deepEqual(aceReport.nodes, result.nodes);
});

test('duplicate hands, other sizes, seats, streets and aliases cannot inflate evidence', () => {
  const sol = scenario(0);
  const rows = parseOpponentHistory(history(0, 9)).filter((r) => r.player === 'Fox');
  const decoys = rows.flatMap((r) => [
    { ...r, street: 'turn' as const, handId: 'T' + r.handId },
    { ...r, position: 'oop' as const, handId: 'O' + r.handId },
    { ...r, facingSize: 0.5, handId: 'S' + r.handId },
    { ...r, player: 'Other', handId: 'X' + r.handId },
  ]);
  const options = { line: [], opponent: 'Fox', history: [...rows, ...rows, ...decoys] };
  const r = adaptRiver(sol, options);
  assert.equal(r.matchedNodes, 0);
  assert.equal(r.historyCount, 36);
  assert.equal(r.nodes.find((n) => n.line[0] === 'bet 100')!.samples, 9);
  assert.deepEqual(r.rows[0].adaptedMix, r.rows[0].baselineMix);
  near(r.rows[0].gain, 0);
  const balanced = history(0);
  balanced.slice(0, 15).forEach((h) => (h.streets[0].actions[1] = 'call'));
  assert.equal(adaptRiver(sol, { ...options, history: balanced }).matchedNodes, 0);
  assert.throws(() => adaptRiver(sol, { ...options, riskBudget: -1 }));
  assert.throws(() => adaptRiver(sol, { ...options, minSamples: 1.2 }));
  assert.throws(() => adaptRiver(sol, { ...options, priorWeight: 0 }));
  assert.throws(() => adaptRiver(sol, { ...options, line: ['bet 42'] }));
});

test('guarded continuations realize a single strategy lottery at every later decision', () => {
  const cfg = JSON.parse(
    readFileSync(new URL('./opponent-example.json', import.meta.url), 'utf8'),
  ) as OpponentConfig;
  const report = runOpponentLab(cfg);
  const base = runOpponentLab({ ...cfg, history: [] });
  const w = report.safety.adaptationWeight;
  assert.ok(w > 0 && w < 1);
  const hero = report.rows[report.initial];
  assert.ok(hero.gain > 10 && hero.costIfWrong! > 0);
  assert.equal(report.historyCount, 36);
  assert.equal(report.matchedNodes, 1);
  assert.ok(report.safety.guardedFloor >= report.safety.baselineFloor - report.safety.riskBudget);
  assert.ok(report.continuations.length > 1);
  for (const [i, c] of report.continuations.entries()) {
    assert.equal(c.line.length, 2);
    const a = report.actions.indexOf(c.line[0]);
    assert.ok(a >= 0);
    c.rows.forEach((r, k) => {
      const start = report.rows[k];
      const original = base.continuations[i].rows[k];
      r.guardedMix.forEach((p, j) => {
        near(
          start.guardedMix[a] * p,
          (1 - w) * start.baselineMix[a] * original.adaptedMix[j] +
            w * start.adaptedMix[a] * r.adaptedMix[j],
        );
      });
    });
  }
  assert.ok(!JSON.stringify(report).includes('demo-1'));
});

test('fractional blocked weights cannot create a phantom hero row', () => {
  const config: OpponentConfig = {
    board: '2c 3d 6s 8h Td',
    oop: 'JcJh,AcAh',
    ip: 'JcKh:0.1,JhQs:0.2',
    pot: 100,
    stack: 100,
    betSizes: [[1], []],
    raiseSizes: [],
    maxRaises: 0,
    line: [],
    history: [],
    opponent: 'Fox',
    iterations: 20,
  };
  const result = runOpponentLab(config);
  assert.equal(result.rows.length, 1);
  assert.throws(() => runOpponentLab({ ...config, hero: 'Jc Jh' }), /No matching hand/);
});
