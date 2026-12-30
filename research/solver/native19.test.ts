import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cardName } from '../../shared/analyzer.js';
import { buildNative, solveWideNative } from './native.js';
import { solveWideFlop, solveWideTurn, type WideFlopConfig } from './wide.js';

const hasCompiler =
  process.platform !== 'win32' && spawnSync(process.env.CXX || 'c++', ['--version']).status === 0;

type Menu = WideFlopConfig['river'];
const check: Menu = { betSizes: [[], []], raiseSizes: [], maxRaises: 0 };
const bet: Menu = { ...check, betSizes: [[0.5], [0.5]] };
const jam: Menu = { ...check, betSizes: [[1, 2], [1]] };
const raise: Menu = { betSizes: [[0.25, 1], [0.5]], raiseSizes: [0.5], maxRaises: 1 };
const flop = {
  board: 'Js 7c 3h',
  oop: 'AsAd,Ts9s,7d7s:25%,KhQh,6d6c',
  ip: 'KcKd,JcTc,Ah4h,9d8d:50%,AsAd:25%,AsKh',
  pot: 100,
  stack: 150,
  iterations: 1,
  openingPrior: 'uniform' as const,
  ...bet,
  turn: bet,
  river: bet,
};
const { turn: _, ...base } = flop;
const turn = { ...base, board: 'Js 7c 3h 2d' };
const close = (x: number, y: number, eps = 0.0002) =>
  assert.ok(Math.abs(x - y) <= eps, x + ' vs ' + y);

test(
  'Native full-tree flop and turn correctness',
  { skip: hasCompiler ? false : 'Optional C++17 build unavailable' },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'riffle-wide-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const binary = buildNative(join(dir, 'solve'));
    const run = (input: Parameters<typeof solveWideNative>[0]) =>
      solveWideNative(input, { binary });

    // A single uniform update fixes the entire exported strategy independently
    // of any subsequent differences in prediction or discount schedules.
    function compare(input: typeof flop | typeof turn, inspect: string[][]) {
      const options = { backend: 'typescript' as const, suitIsomorphism: false };
      const ref =
        'turn' in input
          ? solveWideFlop({ ...input, ...options })
          : solveWideTurn({ ...input, ...options });
      const result = run({ ...input, inspect, isomorphism: false });
      assert.equal(result.iterations, 1);
      assert.deepEqual(result.boards, 'turn' in input ? [1, 49, 2352] : [0, 1, 48]);
      for (const p of [0, 1]) {
        close(result.ev[p], ref.ev[p]);
        close(result.floorEV[p], ref.floorEV[p]);
      }
      close(result.exploitability, ref.exploitability);
      assert.equal(result.policies.length, inspect.length);
      for (const [i, line] of inspect.entries()) {
        const policy = result.policies[i];
        const expected = ref.inspect(line);
        assert.equal(policy.player, expected.player);
        assert.deepEqual(policy.actions, expected.actions);
        assert.equal(policy.rows.length, expected.rows.length);
        for (const [j, { hand, mix }] of expected.rows.entries()) {
          const [name, ...probs] = policy.rows[j];
          assert.equal(name, hand.map(cardName).join(''));
          assert.equal(probs.length, mix.length);
          probs.forEach((x, k) => close(x, mix[k], 1e-6));
        }
      }
      return result;
    }

    await t.test('weighted asymmetric ranges, live-card removal and street-local raises', () => {
      compare({ ...flop, turn: check, river: raise }, [
        [],
        ['check'],
        ['bet 50'],
        ['bet 50', 'call', '7d'],
        ['bet 50', 'call', '7d', 'check', 'check', 'As', 'bet 50'],
        ['check', 'check', '2d', 'check', 'check', 'Kd', 'check'],
      ]);
      compare({ ...turn, ...raise }, [
        [],
        ['bet 25'],
        ['bet 25', 'raise to 100'],
        ['bet 25', 'call', 'As'],
        ['bet 25', 'call', 'As', 'bet 75'],
      ]);
    });

    await t.test('all-ins price the remaining cards, including a short all-in raise', () => {
      compare({ ...flop, ...jam, stack: 75 }, [[], ['bet 75'], ['check', 'bet 75']]);
      compare({ ...turn, ...raise, stack: 45 }, [[], ['bet 25'], ['bet 25', 'raise to 45']]);
    });

    await t.test('forced checks use full-runout equity and have zero best-response gap', () => {
      const a = compare({ ...flop, ...check, turn: check, river: check }, [
        [],
        ['check', 'check', 'As', 'check', 'check', 'Kd'],
      ]);
      const b = compare({ ...turn, ...check, river: check }, [[], ['check', 'check', 'Kc']]);
      for (const result of [a, b]) {
        close(result.exploitability, 0);
        assert.deepEqual(result.policies[0].actions, ['check']);
      }
    });

    await t.test('suit representatives restore physical combos on swapped turns and rivers', () => {
      const line = (a: string, b: string) => ['check', 'check', a, 'check', 'check', b];
      const game = {
        // Forced early checks leave every hand live at the second river
        // update. An overbet induces distinct policies across hole cards.
        ...flop,
        ...check,
        turn: check,
        river: { ...check, betSizes: [[1.5], []] } as Menu,
        board: 'Js 7s 3s',
        oop: 'AA,KQs,77,65s',
        ip: 'JJ,AQs,99,87s',
        iterations: 2,
        inspect: [
          [],
          ['check', 'check', '2c'],
          line('2h', '9d'),
          line('2c', '9c'),
          line('Ac', 'Ad'),
          line('Kc', 'Ad'),
          [...line('2c', '9d'), 'bet 150'],
        ],
      };
      const full = run({ ...game, isomorphism: false });
      const grouped = run({ ...game, isomorphism: true });
      assert.deepEqual(full.boards, [1, 49, 2352]);
      assert.deepEqual(grouped.boards, [1, 23, 675]);
      for (const p of [0, 1]) {
        close(grouped.ev[p], full.ev[p]);
        close(grouped.floorEV[p], full.floorEV[p]);
      }
      close(grouped.exploitability, full.exploitability);
      assert.equal(grouped.policies.length, game.inspect.length);
      let learned = false;
      for (const [i, policy] of grouped.policies.entries()) {
        const ref = full.policies[i];
        assert.equal(policy.player, ref.player);
        assert.deepEqual(policy.actions, ref.actions);
        assert.equal(policy.rows.length, ref.rows.length);
        if (i >= 2) {
          const first = policy.rows.map((row) => row[1]);
          if (Math.max(...first) - Math.min(...first) > 0.25) learned = true;
        }
        for (const [j, [combo, ...probs]] of policy.rows.entries()) {
          const [name, ...expected] = ref.rows[j];
          assert.equal(combo, name);
          assert.equal(probs.length, policy.actions.length);
          close(
            probs.reduce((a, b) => a + b, 0),
            1,
            1e-6,
          );
          probs.forEach((x, k) => close(x, expected[k], 0.0002));
        }
      }
      assert.ok(learned, 'the swapped runout checks must exercise nonuniform strategies');
    });

    await t.test(
      'suit-dependent weights prevent grouping otherwise equivalent public cards',
      () => {
        const game = {
          ...turn,
          board: 'Js 7s 3s 2s',
          oop: 'AA,AhAd:25%,AhAc:50%',
          ip: 'JJ,AQs,99,87s',
        };
        const a = run({ ...game, isomorphism: true });
        const b = run({ ...game, isomorphism: false });
        assert.deepEqual(a.boards, [0, 1, 48]);
        assert.deepEqual(a.ev, b.ev);
        assert.deepEqual(a.floorEV, b.floorEV);
        assert.deepEqual(a.policies, b.policies);
      },
    );

    await t.test('cumulative wager lines reproduce the per-street game and chip labels', () => {
      const { board, oop, ip, pot, stack, openingPrior } = turn;
      const input = {
        board,
        oop,
        ip,
        pot,
        stack,
        openingPrior,
        iterations: 3,
        prediction: 0.2,
        positivePower: 1.4,
        averagePower: 5,
        retentionRamp: 32,
        inspect: [[], ['bet 50'], ['check', 'check', 'As'], ['bet 50', 'call', 'As']],
      };
      const a = run({ ...input, ...bet, river: bet });
      const b = run({
        ...input,
        lines: [
          [0, 0, 50],
          [0, 0, 0, 50],
          [50, 50, 150],
          [50, 50, 50, 150],
          [0, 50, 50, 150],
          [0, 50, 50, 50, 150],
        ],
      });
      assert.deepEqual(a.decisions, b.decisions);
      assert.deepEqual(a.ev, b.ev);
      assert.deepEqual(a.floorEV, b.floorEV);
      assert.deepEqual(a.policies, b.policies);
      assert.deepEqual(b.policies[3].actions, ['check', 'bet 100']);
      for (const lines of [[], [[50, 25]], [[50, 75]], [[151]], [[0, 0, 0, 0, 0]]])
        assert.throws(() => run({ ...input, lines }));
    });

    await t.test(
      'compact sums reconstruct river actions for both players and ordered deals',
      () => {
        const line = (a: string, b: string) => ['check', 'check', a, 'check', 'check', b];
        const game = {
          ...flop,
          iterations: 3,
          isomorphism: false,
          stack: 300,
          river: raise,
          inspect: [
            [],
            line('9h', '2s'),
            line('2s', '9h'),
            [...line('9h', '2s'), 'bet 25', 'raise to 100'],
            ['bet 50', 'call', '2s', 'bet 100', 'call', '9h'],
          ],
        };
        const compact = run(game);
        const full = run({ ...game, storage: 'float32' });
        assert.equal(compact.storage, 'compact');
        assert.equal(full.storage, 'float32');
        assert.equal(compact.sharedRunouts, 1176);
        assert.ok(compact.strategyBytes < full.strategyBytes);
        assert.ok(compact.trackedBytes < full.trackedBytes);
        assert.ok(compact.trackedBytes >= compact.strategyBytes);
        for (const p of [0, 1]) {
          // This is a format test. Use a common encoded forecast so
          // the comparison isolates the reconstructed action. The merged
          // policy can diverge from float32 as early as iteration three.
          const explicit = [45.6896653657, 54.3103346343, -31.987924609, -23.7436599997];
          close(compact.ev[p], explicit[p], 0.001);
          close(compact.floorEV[p], explicit[p + 2], 0.001);
          close(compact.floorEV[p], full.floorEV[p], 0.02);
        }
        for (const [i, policy] of compact.policies.entries()) {
          assert.deepEqual(policy.actions, full.policies[i].actions);
          for (const [j, [combo, ...mix]] of policy.rows.entries()) {
            assert.equal(combo, full.policies[i].rows[j][0]);
            assert.ok(mix.every((x) => Number.isFinite(x) && x >= 0 && x <= 1));
            close(
              mix.reduce((a, b) => a + b, 0),
              1,
              1e-6,
            );
          }
        }
      },
    );

    await t.test(
      'workers preserve full-traversal results across repeated turns and river batches',
      () => {
        if (process.platform !== 'linux' || (process.env.CXX || '').includes('clang')) return;
        const menu = { ...raise, raiseSizes: [0.5, 1, 1.25, 2, 5] };
        const game = { ...turn, ...menu, iterations: 9, inspect: [[], ['check', 'check', 'As']] };
        assert.equal(run(game).exploitability, run({ ...game, retentionRamp: 12 }).exploitability);
        for (const input of [game, { ...flop, iterations: 4 }]) {
          const one = run(input);
          const four = solveWideNative(input, { binary, threads: 4 });
          assert.equal(four.threads, 4);
          assert.deepEqual(four.policies, one.policies);
          assert.deepEqual(four.ev, one.ev);
          assert.deepEqual(four.floorEV, one.floorEV);
          assert.equal(four.strategyBytes, one.strategyBytes);
        }
      },
    );

    await t.test(
      'overlapping combos keep their blocker corrections when one range is permuted',
      () => {
        const spot = {
          ...turn,
          ...raise,
          iterations: 1,
          oop: 'AA,QQ,77,KJs,AKo',
          ip: '99,AA,AKo,QQ,76s',
        };
        const a = run(spot);
        const b = run({ ...spot, ip: 'QQ,AKo,AA,99,76s' });
        assert.deepEqual(a.hands, b.hands);
        for (const p of [0, 1]) {
          close(a.ev[p], b.ev[p]);
          close(a.floorEV[p], b.floorEV[p]);
        }
      },
    );

    await t.test(
      'parallel first updates preserve weighted opening priors, reversed runouts and all-ins',
      () => {
        if (process.platform !== 'linux' || (process.env.CXX || '').includes('clang')) return;
        const game = {
          ...flop,
          ...jam,
          stack: 160,
          board: 'Js 7s 3s',
          oop: 'AA,KQs,77,65s',
          ip: 'JJ,AQs,99,87s',
          turn: jam,
          river: raise,
          inspect: [
            [],
            ['check', 'check', '2c', 'check', 'check', '9h'],
            ['check', 'check', '9h', 'check', 'check', '2c'],
          ],
        };
        for (const openingPrior of ['balanced', 'uniform'] as const) {
          for (const storage of ['compact', 'float32'] as const) {
            const input = { ...game, openingPrior, storage };
            const a = run(input);
            const b = solveWideNative(input, { binary, threads: 4 });
            assert.ok(a.sharedRunouts > 0);
            for (const k of [
              'ev',
              'floorEV',
              'policies',
              'decisions',
              'strategyBytes',
              'sharedRunouts',
            ] as const)
              assert.deepEqual(a[k], b[k]);
          }
        }
      },
    );

    await t.test(
      'damped forecast is optional, begins on update 65 and works in either layout',
      () => {
        for (const storage of ['compact', 'float32'] as const) {
          const input = { ...turn, ...raise, storage, iterations: 64, prediction: 0.25 };
          const first = run(input);
          const damped = run({ ...input, predictionSchedule: 'damped' });
          assert.deepEqual(damped.policies, first.policies);
          assert.deepEqual(damped.floorEV, first.floorEV);
          const fixed = run({ ...input, iterations: 150, predictionSchedule: 'fixed' });
          const late = run({ ...input, iterations: 150, predictionSchedule: 'damped' });
          assert.notDeepEqual(late.policies, fixed.policies);
          close(late.ev[0] + late.ev[1], input.pot);
          close((input.pot - late.floorEV[0] - late.floorEV[1]) / 2, late.exploitability);
        }
        assert.throws(
          () => run({ ...turn, predictionSchedule: 'bad' as 'fixed' }),
          /Invalid prediction schedule/,
        );
      },
    );

    await t.test('invalid deals, controls and impossible inspection paths fail closed', () => {
      for (const bad of [
        { board: 'Js Js 3h 2d' },
        { board: 'Js 7c 3h 2d Kd' },
        { oop: 'AsAd', ip: 'AsKh' },
        { oop: 'AsAd:110%' },
        { stack: 0 },
        { iterations: 0 },
        { inspect: [['check', 'check', 'Js']] },
        { inspect: [['check', 'check']] },
        { inspect: [['bet 75']] },
        { inspect: [['bet 50', 'fold']] },
        { inspect: [['check,check,As']] },
        { oop: 'KK\nAA' },
        { prediction: NaN },
      ])
        assert.throws(() => run({ ...turn, ...bad }));
      assert.throws(
        () => run({ ...turn, storage: 'unknown' as 'compact' }),
        /Invalid storage mode/,
      );
      for (const threads of [0, 1.5, 257, NaN])
        assert.throws(() => solveWideNative(turn, { binary, threads }), /threads/);
    });
  },
);
