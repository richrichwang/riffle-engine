import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chooseMenu, runMenuSearch, solveSelectedMenu, type MenuConfig } from './menu.js';
import { evaluateArena } from './arena.js';
import { createStudySession } from './study.js';
import { solveRiver } from './river.js';

const config: MenuConfig = JSON.parse(
  readFileSync(new URL('menu-example.json', import.meta.url), 'utf8'),
);
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, a + ' vs ' + b);
test('the example certifies the smallest opening menu, with a reproducible best-response floor', () => {
  const r = runMenuSearch(config);
  assert.equal(r.rows.length, 16);
  assert.equal(r.minimal, true);
  assert.equal(r.certified, true);
  assert.deepEqual(r.chosen.chips, [25, 100]);
  assert.ok(r.chosen.maxLoss < 0.0383 && r.chosen.minLoss > 0.036);
  assert.ok(r.rows.filter((x) => x.chips.length < 2).every((x) => x.minLoss > 0.4396));
  const copy = JSON.parse(JSON.stringify(r));
  const selected = solveSelectedMenu(copy);
  assert.deepEqual(selected.root.actions, ['check', 'bet 25', 'bet 100']);
  assert.deepEqual(selected.spot.betSizes[1], config.betSizes[1]);
  near(selected.floorEV[0], r.chosen.floor);
  near(r.chosen.ceiling - r.chosen.floor, 2 * r.chosen.exploitability);
  const audit = evaluateArena(selected, [{ name: 'selected', strategy: selected.strategy }]);
  near(audit.profiles[0].floorEV[0], r.chosen.floor);
  const ref = solveRiver(selected.spot, config.iterations, {
    averaging: 'adaptive',
    targetExploitability: config.targetExploitability,
  });
  near(ref.floorEV[0], r.chosen.floor);
  near(ref.floorEV[1], config.pot - r.chosen.ceiling);
  assert.deepEqual(chooseMenu(copy, 0.01).chosen.chips, [25, 100, 200]);
  assert.deepEqual(chooseMenu(r, 0.5).chosen.chips, [100]);
  assert.deepEqual(chooseMenu(r, 2).chosen.chips, []);
  const uncertain = chooseMenu(r, 0.44);
  assert.equal(uncertain.certified, true);
  assert.equal(uncertain.minimal, false);
  assert.equal(uncertain.unresolved, 1);
  assert.throws(() => chooseMenu({ ...r, rows: [r.full] }, 1), /complete/);
  assert.throws(() => chooseMenu({ ...r, rows: r.rows.map(() => r.full) }, 1), /complete/);
});
test('IP menu removes duplicates and stack-capped bets, preserving OOP actions and raises', () => {
  const data: MenuConfig = {
    ...config,
    seat: 1,
    iterations: 50,
    betSizes: [
      [0.25, 0.5],
      [0.33, 0.331, 2, 3, 0.00001],
    ],
    budget: 500,
  };
  const before = structuredClone(data);
  const r = runMenuSearch(data);
  assert.deepEqual(data, before);
  assert.equal(r.rows.length, 4);
  assert.deepEqual(r.full.chips, [33, 200]);
  const result = solveSelectedMenu(r);
  assert.deepEqual(result.root.actions, ['check', 'bet 25', 'bet 50']);
  const after = result.root.children[0];
  assert.equal(after.kind, 'decision');
  assert.deepEqual(after.actions, ['check']);
  assert.equal(result.spot.maxRaises, 1);
  assert.deepEqual(result.spot.raiseSizes, [1]);
  const replay = evaluateArena(result, [{ name: 'IP', strategy: result.strategy }]);
  near(replay.profiles[0].floorEV[1], r.chosen.floor);
});
test('underconverged games return uncertainty instead of certifying even the full strategy', () => {
  const report = createStudySession()({
    mode: 'menu',
    config: { ...config, iterations: 1, budget: 0 },
  });
  assert.equal(report.mode, 'menu');
  assert.ok(report.full.maxLoss > 0);
  assert.equal(report.minimal, false);
  assert.equal(report.certified, false);
  assert.deepEqual(report.chosen, report.full);
  assert.equal(report.rows[0].chips.length, 0);
});
test('invalid menu settings and unknown numeric overrides are rejected', () => {
  assert.throws(() => runMenuSearch({ ...config, budget: NaN }), /budget/);
  assert.throws(() => runMenuSearch({ ...config, budget: -1 }), /budget/);
  assert.throws(
    () => runMenuSearch({ ...config, betSizes: [[0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7], []] }),
    /six/,
  );
  assert.throws(() => runMenuSearch({ ...config, seat: 3 as 0 }), /seat/);
  assert.throws(() => runMenuSearch({ ...config, addWagers: [] } as MenuConfig), /wager/);
});
