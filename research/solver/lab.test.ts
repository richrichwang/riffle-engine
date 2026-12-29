import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cardName,
  runLab,
  atShare,
  scorePolicy,
  robustPolicy,
  regions,
  toSpot,
  buildTree,
  rangeFromText,
  solveRiver,
  handMasses,
  actionFrequencies,
  type LabConfig,
} from './index.js';

const input: LabConfig = JSON.parse(
  readFileSync(new URL('./example.json', import.meta.url), 'utf8'),
);

test('portable example reproduces queens, the switch point and the price of the hedge', () => {
  const report = runLab(input);
  const p = report.probes[report.initial];
  assert.equal(p.hand.map(cardName).join(' '), 'Qs Qh');
  assert.ok(report.exploitability <= input.targetExploitability!);
  assert.ok(report.iterations < input.iterations);
  assert.equal(atShare(p, p.share).best, 'fold');
  assert.equal(atShare(p, 0.4).best, 'call');
  assert.ok(Math.abs(regions(p)[0].to - 1 / 3) < 0.0001);
  const base = scorePolicy(p, p.strategy, input.interval),
    hedge = robustPolicy(p, input.interval);
  assert.ok(Math.abs(base.worstLoss - 35) < 0.02);
  assert.ok(Math.abs(hedge.worstLoss - 14.5833) < 0.02);
  assert.ok(hedge.baselineLoss > base.baselineLoss);
  assert.deepEqual(JSON.parse(JSON.stringify(report)), report);
});

test('the lab rejects malformed ranges, unsupported reads and missing hands', () => {
  for (const token of ['KKs', 'AKextra', 'XX', 'JQo', 'TT++'])
    assert.throws(() => rangeFromText(token, []), /Invalid range/);
  const config = { ...input, iterations: 1 };
  assert.throws(() => runLab({ ...config, group: '22' }), /No selected hands/);
  assert.throws(() => runLab({ ...config, group: config.oop }), /both inside and outside/);
  assert.throws(() => runLab({ ...config, hero: 'Ks Ad' }), /hero hand/);
  assert.throws(() => runLab({ ...config, interval: [1, 0] }), /interval/);
});

test('a small raise size becomes the minimum legal raise or a short all-in', () => {
  const inputSpot = { ...toSpot(input), raiseSizes: [0.01, 0.05] };
  for (const stack of [160, 300]) {
    const bet = buildTree({ ...inputSpot, stack }).root.children[2];
    assert.equal(bet.kind, 'decision');
    assert.deepEqual(bet.actions, ['fold', 'call', 'raise to ' + Math.min(200, stack)]);
  }
});

test('action frequencies condition on blockers and earlier choices by both players', () => {
  const spot = toSpot(input);
  spot.ranges = [rangeFromText('AA', spot.board).slice(0, 2), rangeFromText('AK', spot.board)];
  const s = solveRiver(spot, 1);
  const bet = s.root.children[2];
  assert.equal(bet.kind, 'decision');
  const raise = bet.children[2];
  assert.equal(raise.kind, 'decision');
  s.strategy = (node) => {
    if (node === s.root)
      return [
        [0.5, 0, 0.5],
        [0, 0, 1],
      ];
    if (node === bet)
      return s.hands[1].map((h) => (h.map(cardName).includes('Ad') ? [0, 0, 1] : [0, 0.5, 0.5]));
    if (node === raise)
      return [
        [1, 0],
        [0, 1],
      ];
    throw new Error('unexpected node');
  };
  // AsAh leaves three AK combos with Ad and three without. AsAd leaves six without.
  assert.deepEqual([...handMasses(s, raise)], [2.25, 3]);
  assert.equal(actionFrequencies(s, raise).call, 3 / 5.25);
});
