// Ways a certificate could be made to mislead, and proof that each is closed.
// Several cases are the tampering attempts of the independent review that the
// earlier certificate accepted.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { solveRiver, type RiverSpot } from './river.js';
import {
  certify,
  decodeRow,
  evaluate,
  fullBook,
  gameFile,
  limits,
  prepare,
  rowSumWindow,
  solutionTables,
  type CertificateFiles,
  type Tables,
} from './certify.js';
import { certifyPlain, plainLimits, plainVerdict } from './certifyPlain.js';
import { agreementLimit, certifyBoth, combine } from './certifyBoth.js';
import { generatePanel, panelSpot, rng } from './riverPanel.js';
import { smallestPlaybook } from './smallest.js';
import type { Playbook } from './playbook.js';

const root = mkdtempSync(join(tmpdir(), 'riffle-strict-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
const names = ['game', 'full0', 'full1', 'book0', 'book1'] as const;
type Name = (typeof names)[number];
const filesIn = (dir: string): CertificateFiles => ({
  game: join(dir, 'game.json'),
  full: [join(dir, 'full0.json'), join(dir, 'full1.json')],
  book: [join(dir, 'book0.json'), join(dir, 'book1.json')],
});

// One solved game and one honest export, written once.
function shrink(spot: RiverSpot, seed: number, keep: number): RiverSpot {
  const random = rng(seed);
  const ranges = spot.ranges.map((range) => {
    const list = range.slice();
    while (list.length > keep) list.splice(Math.floor(random() * list.length), 1);
    return list;
  }) as RiverSpot['ranges'];
  return { ...spot, ranges };
}
const spot = shrink(panelSpot(generatePanel('unit', 5151, 2).games[0]), 300, 60);
const game = prepare(spot);
const source = join(root, 'source');
mkdirSync(source);
{
  const sol = solveRiver(spot, 20_000, { averaging: 'adaptive', targetExploitability: 0.0004 * spot.pot });
  const tables = solutionTables(game, sol.strategy);
  const files = filesIn(source);
  writeFileSync(files.game, JSON.stringify(gameFile(spot)));
  for (const p of [0, 1] as const) {
    writeFileSync(files.full[p], JSON.stringify(fullBook(game, p, tables)));
    writeFileSync(files.book[p], JSON.stringify(smallestPlaybook(game, tables, p, { deadlineMs: 10_000 }).book));
  }
}
const honest = certifyBoth(filesIn(source));

let serial = 0;
/** Copy the honest files, apply one edit, and return the paths. */
function edited(edit: (io: { read: (n: Name) => string; write: (n: Name, text: string) => void }) => void) {
  const dir = join(root, 'case' + serial++);
  mkdirSync(dir);
  for (const n of names) cpSync(join(source, n + '.json'), join(dir, n + '.json'));
  edit({
    read: (n) => readFileSync(join(dir, n + '.json'), 'utf8'),
    write: (n, text) => writeFileSync(join(dir, n + '.json'), text),
  });
  return filesIn(dir);
}
/** Both evaluators, and so the pair, must refuse the files outright: no
 * certificate, and therefore no size ratio, comes back. */
function refused(tag: string, files: CertificateFiles) {
  assert.throws(() => certify(files), Error, tag + ': first evaluator');
  assert.throws(() => certifyPlain(files), Error, tag + ': second evaluator');
  assert.throws(() => certifyBoth(files), Error, tag + ': pair');
}
const json = (text: string) => JSON.parse(text);
const policies: Name[] = ['full0', 'full1', 'book0', 'book1'];

test('the honest export certifies under both evaluators', () => {
  assert.ok(honest.certified, honest.failed.join('; '));
  assert.ok(honest.first.verified && honest.second.verified);
  assert.ok(honest.ratio > 2);
  assert.equal(honest.second.ratio, honest.first.ratio);
  assert.equal(honest.first.format, 'riffle-certificate-2');
});

test('item 1: a file that is not the compact JSON of its own parse is refused', () => {
  // The review's four baseline edits. Each used to certify with a larger ratio.
  refused(
    'baseline pretty-printed',
    edited(({ read, write }) => {
      for (const n of ['full0', 'full1'] as const) write(n, JSON.stringify(json(read(n)), null, 8));
    }),
  );
  refused(
    'baseline extra top-level field',
    edited(({ read, write }) => {
      for (const n of ['full0', 'full1'] as const) write(n, JSON.stringify({ ...json(read(n)), comment: 'x'.repeat(100_000) }));
    }),
  );
  refused(
    'baseline trailing zeros',
    edited(({ read, write }) => {
      for (const n of ['full0', 'full1'] as const) {
        const padded = read(n).replace(/(\d\.\d+)(?=[,\]])/g, '$1' + '0'.repeat(40));
        assert.notEqual(padded, read(n));
        assert.deepEqual(json(padded), json(read(n)));
        write(n, padded);
      }
    }),
  );
  refused(
    'baseline extra field in each rule',
    edited(({ read, write }) => {
      for (const n of ['full0', 'full1'] as const) {
        const o = json(read(n));
        for (const r of o.rules) r.note = 'padding padding padding';
        write(n, JSON.stringify(o));
      }
    }),
  );
  // The review's repeated key: JSON.parse keeps the last "rules", another
  // reader may keep the first, which always takes the first action.
  refused(
    'playbook with two "rules" keys',
    edited(({ read, write }) => {
      const o = json(read('book0')) as Playbook;
      const first = [
        { hands: o.rules.flatMap((r) => r.hands), rows: o.decisions.map((d) => d.actions.map((_, a) => Number(a === 0))) },
      ];
      const text = read('book0').replace('"rules":', '"rules":' + JSON.stringify(first) + ',"rules":');
      assert.deepEqual(json(text), o);
      write('book0', text);
    }),
  );
  // The same holes in every other file and at every level.
  for (const n of policies) {
    refused(n + ' pretty-printed', edited(({ read, write }) => write(n, JSON.stringify(json(read(n)), null, 1))));
    refused(n + ' trailing newline', edited(({ read, write }) => write(n, read(n) + '\n')));
    refused(n + ' byte-order mark', edited(({ read, write }) => write(n, '\ufeff' + read(n))));
    refused(n + ' extra top-level key', edited(({ read, write }) => write(n, JSON.stringify({ ...json(read(n)), note: 1 }))));
    refused(
      n + ' extra key in a decision',
      edited(({ read, write }) => {
        const o = json(read(n));
        o.decisions[0].note = 1;
        write(n, JSON.stringify(o));
      }),
    );
    refused(
      n + ' extra key in a rule',
      edited(({ read, write }) => {
        const o = json(read(n));
        o.rules[0].note = 1;
        write(n, JSON.stringify(o));
      }),
    );
    refused(
      n + ' missing key',
      edited(({ read, write }) => {
        const { stack, ...rest } = json(read(n));
        write(n, JSON.stringify(rest));
      }),
    );
    refused(n + ' repeated "pot" key', edited(({ read, write }) => write(n, read(n).replace('"pot":', '"pot":1,"pot":'))));
    refused(
      n + ' number padded with .0',
      edited(({ read, write }) => {
        const padded = read(n).replace(/"pot":(\d+)/, '"pot":$1.0');
        assert.notEqual(padded, read(n));
        assert.deepEqual(json(padded), json(read(n)));
        write(n, padded);
      }),
    );
    refused(n + ' number with an exponent', edited(({ read, write }) => write(n, read(n).replace('"seat":0', '"seat":0e0').replace('"seat":1', '"seat":1e0'))));
    refused(n + ' escaped letter', edited(({ read, write }) => write(n, read(n).replace('"format"', '"f\\u006frmat"'))));
  }
  refused('game pretty-printed', edited(({ read, write }) => write('game', JSON.stringify(json(read('game')), null, 2))));
  refused('game extra key', edited(({ read, write }) => write('game', JSON.stringify({ ...json(read('game')), note: 1 }))));
  refused('game repeated key', edited(({ read, write }) => write('game', read('game').replace('"pot":', '"pot":1,"pot":'))));
});

test('item 1: canonical rewrites that keep the bytes honest still certify at the same ratio', () => {
  // Key order and rule order are free: neither changes a byte count or a value.
  const files = edited(({ read, write }) => {
    for (const n of policies) {
      const o = json(read(n));
      const reordered = Object.fromEntries(Object.entries(o).reverse()) as Playbook;
      reordered.rules = reordered.rules.slice().reverse();
      write(n, JSON.stringify(reordered));
    }
  });
  const c = certifyBoth(files);
  assert.ok(c.certified);
  assert.equal(c.first.bytes, honest.first.bytes);
  assert.equal(c.first.fullBytes, honest.first.fullBytes);
  assert.equal(c.ratio, honest.ratio);
});

test('item 2: decodeRow is the one rule for a stored row', () => {
  assert.equal(rowSumWindow, 1e-12);
  // Integer rows: exact sum, probability = weight / denominator.
  assert.deepEqual(decodeRow([3, 7, 0], 10), [0.3, 0.7, 0]);
  assert.throws(() => decodeRow([3, 6, 0], 10));
  assert.throws(() => decodeRow([3, 8, 0], 10));
  assert.throws(() => decodeRow([3.5, 6.5], 10));
  assert.throws(() => decodeRow([11, -1], 10));
  // Unrounded rows that sum to exactly one are played as written.
  assert.deepEqual(decodeRow([0.25, 0.75], 0), [0.25, 0.75]);
  assert.deepEqual(decodeRow([1, 0, 0], 0), [1, 0, 0]);
  // 0.7 + 0.2 + 0.1 is 0.9999999999999999 in double precision. The reader
  // divides by that sum; nothing is left over and nothing is assumed.
  const stored = [0.7, 0.2, 0.1];
  const sum = 0.7 + 0.2 + 0.1;
  assert.equal(sum, 0.9999999999999999);
  assert.deepEqual(decodeRow(stored, 0), stored.map((v) => v / sum));
  // Outside the window, or not a weight at all: refused.
  assert.deepEqual(decodeRow([0.5, 0.5 + 5e-13], 0), [0.5 / (1 + 5e-13), (0.5 + 5e-13) / (1 + 5e-13)]);
  assert.throws(() => decodeRow([0.5, 0.5 + 2e-12], 0));
  assert.throws(() => decodeRow([0.5, 0.5 - 2e-12], 0));
  assert.throws(() => decodeRow([1.0000000000005, 0], 0));
  assert.throws(() => decodeRow([-1e-13, 1], 0));
  assert.throws(() => decodeRow([NaN, 1], 0));
  assert.throws(() => decodeRow([0.5, 0.5], -1));
  assert.throws(() => decodeRow([0.5, 0.5], 0.5));
});

test('item 2: both evaluators score exactly what decodeRow plays', () => {
  // The review's edit: rows rewritten as decimals and scaled by (1 + eps).
  const scaled = (eps: number) =>
    edited(({ read, write }) => {
      for (const n of ['book0', 'book1'] as const) {
        const o = json(read(n)) as Playbook;
        const den = o.denominator || 1;
        o.denominator = 0;
        for (const r of o.rules) r.rows = r.rows.map((row) => row.map((v) => (v / den) * (1 + eps)));
        write(n, JSON.stringify(o));
      }
    });
  const exact = certifyBoth(scaled(0));
  assert.ok(exact.certified);
  const filesDown = scaled(-9e-13);
  const down = certifyBoth(filesDown);
  assert.ok(down.certified);
  // Rebuild the policy by hand with decodeRow and score it: the certificate's
  // numbers are these numbers, bit for bit.
  const tablesOf = (file: string): Tables => {
    const book = json(readFileSync(file, 'utf8')) as Playbook;
    const p = book.seat;
    const label = new Map(gameFile(spot).ranges[p].map(([name], i) => [name, i]));
    const tables: Tables = [];
    game.own[p].forEach((d, k) => {
      const A = d.actions.length;
      const t = new Float64Array(game.hands[p].length * A);
      for (let i = 0; i < game.hands[p].length; i++) t[i * A] = 1;
      for (const rule of book.rules) {
        const row = decodeRow(rule.rows[k], book.denominator);
        for (const name of rule.hands) t.set(row, label.get(name)! * A);
      }
      tables[d.id] = t;
    });
    return tables;
  };
  for (const p of [0, 1] as const) {
    const q = p === 0 ? 1 : 0;
    const mine = evaluate(game, p, tablesOf(filesDown.book[p]), tablesOf(filesDown.full[q]));
    assert.equal(down.first.seats[p].value, mine.value);
    assert.equal(down.first.seats[p].floor, mine.floor);
    // The scaled rows are the same policy once decoded. Scored as written they
    // moved the floor by up to 1.4e-13 of pot in the review.
    assert.ok(Math.abs(down.first.seats[p].floor - exact.first.seats[p].floor) <= 1e-14 * spot.pot);
    assert.ok(Math.abs(down.second.seats[p].floor - exact.second.seats[p].floor) <= 1e-14 * spot.pot);
    assert.ok(Math.abs(down.first.seats[p].value - exact.first.seats[p].value) <= 1e-14 * spot.pot);
  }
  refused('rows summing to 1 + 2e-12', scaled(2e-12));
  refused('rows summing to 1 - 2e-12', scaled(-2e-12));
  // A mixed row that sums above the window with every weight below one.
  refused(
    'mixed row over the window',
    edited(({ read, write }) => {
      const o = json(read('book0')) as Playbook;
      const den = o.denominator || 1;
      o.denominator = 0;
      for (const r of o.rules) r.rows = r.rows.map((row) => row.map((v) => v / den));
      const row = o.rules.flatMap((r) => r.rows).find((r) => r.filter((v) => v > 0 && v < 1).length >= 2);
      assert.ok(row, 'the export has a mixed row');
      row![row!.findIndex((v) => v > 0 && v < 1)] += 3e-12;
      write('book0', JSON.stringify(o));
    }),
  );
  // An integer row that misses its denominator by one.
  refused(
    'integer row off by one',
    edited(({ read, write }) => {
      const o = json(read('book0')) as Playbook;
      if (!o.denominator) {
        o.denominator = 1000;
        for (const r of o.rules) r.rows = r.rows.map((row) => row.map((v) => Math.round(v * 1000)));
      }
      o.rules[0].rows[0][0] += 1;
      write('book0', JSON.stringify(o));
    }),
  );
});

test('item 3: the second evaluator applies every limit to its own numbers', () => {
  assert.deepEqual(plainLimits, limits);
  const seat = (baseValue: number, baseFloor: number, value: number, floor: number, n = 0) => ({ seat: n, baseValue, baseFloor, value, floor });
  const pot = 125;
  const at = (s0: ReturnType<typeof seat>) => plainVerdict(pot, [s0, seat(85, 84.95, 85, 84.95, 1)]);
  // Same boundary values as the first evaluator's test. Exact in binary.
  assert.ok(at(seat(40, 40, 39.6, 39.9)).verified);
  assert.ok(!at(seat(40, 40, 39.599999, 39.95)).seats[0].valueOK);
  assert.ok(at(seat(40, 40, 40, 39.875)).seats[0].absoluteOK);
  assert.ok(!at(seat(40, 40, 40, 39.87499999999999)).seats[0].absoluteOK);
  assert.ok(!at(seat(40, 40, 40, 39.87499999999999)).verified);
  // The relative floor rule binds first when the baseline is small.
  const small = plainVerdict(100, [seat(5, 5, 5, 4.94), seat(95, 94.98, 95, 94.98, 1)]);
  assert.ok(small.seats[0].absoluteOK && !small.seats[0].floorOK && !small.verified);
  // Zero baselines allow no loss.
  assert.ok(!plainVerdict(pot, [seat(0, 0, -1e-12, 0), seat(125, 124.95, 125, 124.95, 1)]).seats[0].valueOK);
  assert.ok(!plainVerdict(pot, [seat(0, 0, 0, -1e-12), seat(125, 124.95, 125, 124.95, 1)]).seats[0].floorOK);
  // Solved: exploitability of the full pair at most 0.0005 x pot = 0.0625 chips.
  assert.ok(plainVerdict(pot, [seat(40, 39.9375, 40, 39.9375), seat(85, 84.9375, 85, 84.9375, 1)]).solvedOK);
  assert.ok(!plainVerdict(pot, [seat(40, 39.9375, 40, 39.9375), seat(85, 84.937, 85, 84.937, 1)]).solvedOK);
  // Pair: exploitability may rise by at most 0.001 x pot = 0.125 chips.
  const pair = (drop1: number) => plainVerdict(pot, [seat(40, 40, 40, 39.875), seat(85, 85, 85, 85 - drop1, 1)]);
  assert.ok(pair(0.125).pairOK && pair(0.125).verified);
  assert.ok(!pair(0.1251).pairOK && !pair(0.1251).verified);
});

test('item 3: certified means both evaluators pass alone, agree and count the same bytes', () => {
  const { first, second } = honest;
  assert.ok(combine(first, second).certified);
  assert.equal(agreementLimit, 1e-5);
  // The second evaluator's verdict cannot be overridden by the first.
  const secondFails = { ...second, verified: false };
  assert.deepEqual(combine(first, secondFails).failed, ['second evaluator: a limit fails']);
  assert.ok(!combine(first, secondFails).certified);
  const firstFails = { ...first, verified: false };
  assert.ok(!combine(firstFails, second).certified);
  // Agreement is reported and still trips the certificate when it is lost.
  const moved = { ...second, seats: second.seats.map((s, p) => (p ? s : { ...s, floor: s.floor + 2e-5 * first.pot })) };
  const apart = combine(first, moved);
  assert.ok(!apart.certified && !apart.agreement.agrees);
  assert.ok(apart.agreement.worstDifferenceOfPot > 1.9e-5);
  const lost = { ...second, seats: second.seats.map((s, p) => (p ? s : { ...s, value: NaN })) };
  assert.ok(!combine(first, lost).certified);
  assert.ok(!combine(first, { ...second, fullBytes: second.fullBytes + 1 }).certified);
  // A plainly worse playbook fails in both, each on its own numbers.
  const worse = certifyBoth(
    edited(({ read, write }) => {
      const o = json(read('book0')) as Playbook;
      o.denominator = 1;
      o.rules = [
        { hands: o.rules.flatMap((r) => r.hands), rows: o.decisions.map((d) => d.actions.map((_, a) => Number(a === 0))) },
      ];
      write('book0', JSON.stringify(o));
    }),
  );
  assert.ok(!worse.certified);
  assert.ok(!worse.first.verified && !worse.second.verified);
  assert.ok(!worse.second.seats[0].absoluteOK && !worse.first.seats[0].absoluteOK);
  assert.ok(worse.agreement.agrees);
});
