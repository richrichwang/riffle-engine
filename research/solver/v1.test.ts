import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cardId,
  solveRiver,
  solveRiverWasm,
  solveRiverEnsemble,
  solveConfig,
  runPlaybook,
  lookupPlaybook,
  auditPlaybook,
  createTracker,
  runTracker,
  toSpot,
  distillPlaybook,
  type Hand,
} from './index.js';

const demo = JSON.parse(readFileSync(new URL('compress-example.json', import.meta.url), 'utf8'));
const history = JSON.parse(readFileSync(new URL('track-example.json', import.meta.url), 'utf8'));
const exact = JSON.parse(readFileSync(new URL('minimum.json', import.meta.url), 'utf8'));
test('Minimum mixed river fixture verifies after export, with 4 groups excluded by HiGHS', () => {
  const s = solveConfig({ ...demo, averaging: 'adaptive' });
  const report = auditPlaybook(s, exact.book);
  assert.ok(report.pass);
  assert.equal(exact.book.rules.length, 5);
  assert.equal(exact.lowerBound, 5);
  assert.ok(Math.abs(report.floorEV - exact.certificate.floorEV) < 1e-7);
});
test('Portable policy can be played from JSON with reversed cards, audited in either seat and tamper checked', () => {
  const sol = solveConfig({ ...demo, averaging: 'adaptive' });
  for (const seat of [0, 1] as const) {
    const result = runPlaybook({ ...demo, seat });
    const book = JSON.parse(JSON.stringify(result.book));
    assert.ok(result.bytes < result.originalBytes / 10);
    assert.ok(result.ruleCount <= result.previousGroups);
    assert.equal(result.bytes, JSON.stringify(book).length);
    assert.deepEqual(auditPlaybook(sol, book), result.certificate);
    const hand = book.rules[0].hands[0].match(/../g).map(cardId).reverse() as Hand;
    const { mix, group } = lookupPlaybook(book, hand, book.decisions[0].line);
    assert.equal(group, 0);
    assert.ok(Math.abs(mix.reduce((a, b) => a + b) - 1) < 1e-10);
    assert.throws(() => lookupPlaybook(book, hand, ['fake bet']));
    assert.throws(() => auditPlaybook(sol, { ...book, board: [] }));
    assert.throws(() => auditPlaybook(sol, { ...book, denominator: -1 }));
    assert.throws(() => auditPlaybook(sol, { ...book, rules: book.rules.slice(1) }));
    assert.throws(() => auditPlaybook(sol, { ...book, rules: [...book.rules, book.rules[0]] }));
    book.rules[0].rows[0][0] = -1;
    assert.throws(() => auditPlaybook(sol, book));
  }
});
test('Both retention tests charge all deviations at the 100% setting, including weighted blockers', () => {
  const small = {
    ...demo,
    oop: 'AhAs,QcQd:0.5,Ts8h,3s3h',
    ip: 'KcTc,AsTh,9h9c:0.25',
    iterations: 50,
  };
  const game = solveConfig(small);
  for (const seat of [0, 1] as const) {
    const result = distillPlaybook(game, { seat, retain: 1 });
    assert.ok(result.certificate.pass);
    assert.ok(result.certificate.floorEV + 1e-8 >= game.floorEV[seat]);
  }
});
test('Rolling completed-hand window survives export, ignores retained duplicates and switches direction after a shift', () => {
  const game = solveConfig({ ...history, averaging: 'adaptive' });
  const tracker = createTracker(game, history);
  tracker.append(history.batches[0]);
  const state = JSON.parse(JSON.stringify(tracker.snapshot()));
  assert.equal(tracker.append(history.batches[0]).accepted, 0);
  assert.throws(() => tracker.append([history.batches[1][0], {}] as any));
  assert.deepEqual(tracker.snapshot(), state);
  assert.throws(() => createTracker(game, { ...history, opponent: 'other' }, state));
  const restart = createTracker(game, history, state);
  assert.deepEqual(restart.report(), tracker.report());
  restart.append(history.batches[1]);
  const run = runTracker(history);
  assert.deepEqual(restart.report(), run.report);
  assert.equal(run.snapshot.records.length, 20);
  for (const [j, c] of run.checkpoints.entries()) {
    const node = c.nodes.find((x) => x.samples === 20)!;
    assert.ok(node.active);
    assert.equal(node.counts[0], j === 0 ? 19 : 1);
    assert.ok(c.safety.guardedFloor >= c.safety.baselineFloor - c.safety.riskBudget - 1e-8);
  }
});
test('Balanced parity and ensemble seat choices use the actual total budget on a regression board', () => {
  const spot = toSpot({
    ...demo,
    board: '7d 2h Qd 3c 3d',
    oop: '22+,A5s+,KJs+,QTs+,ATo+',
    ip: '44+,ATs+,KTs+,JTs,AJo+',
  });
  const a = solveRiver(spot, 151, { averaging: 'balanced' });
  const b = solveRiverWasm(spot, 151, { averaging: 'balanced' });
  assert.deepEqual(a.ev, b.ev);
  for (const d of a.decisions) assert.deepEqual(a.strategy(d), b.strategy(d));
  const g = solveRiverEnsemble(spot, 303);
  assert.equal(g.components[0].iterations + g.components[1].iterations, 303);
  for (const p of [0, 1])
    assert.ok(Math.abs(g.floorEV[p] - Math.max(...g.components.map((c) => c.floorEV[p]))) < 1e-8);
  assert.throws(() => solveRiverEnsemble(spot, 1));
});
