import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { solveRiver, type RiverSpot } from './river.js';
import { bookTables, certify, evaluate, fullBook, gameFile, limits, prepare, solutionTables } from './certify.js';
import { certifyPlain } from './certifyPlain.js';
import { generatePanel, panelSpot, rng } from './riverPanel.js';
import { lookupPlaybook } from './playbook.js';
import { smallestPlaybook } from './smallest.js';
import { packBook, unpackBook } from './bookPack.js';

const dir = mkdtempSync(join(tmpdir(), 'riffle-smallest-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
function shrink(spot: RiverSpot, seed: number, keep: number): RiverSpot {
  const random = rng(seed);
  const ranges = spot.ranges.map((range) => {
    const list = range.slice();
    while (list.length > keep) list.splice(Math.floor(random() * list.length), 1);
    return list;
  }) as RiverSpot['ranges'];
  return { ...spot, ranges };
}
const games = generatePanel('unit', 5151, 2).games.map((g, i) => ({
  id: g.id,
  spot: shrink(panelSpot(g), 300 + i, 70),
}));

test('exports are certified from disk, smaller than the full policy, and explained', () => {
  let explained = 0;
  for (const [index, { id, spot }] of games.entries()) {
    const sol = solveRiver(spot, 20_000, {
      averaging: 'adaptive',
      targetExploitability: 0.0004 * spot.pot,
    });
    const game = prepare(spot);
    const tables = solutionTables(game, sol.strategy);
    const files = {
      game: join(dir, id + '-game.json'),
      full: [join(dir, id + '-full0.json'), join(dir, id + '-full1.json')] as [string, string],
      book: [join(dir, id + '-book0.json'), join(dir, id + '-book1.json')] as [string, string],
    };
    writeFileSync(files.game, JSON.stringify(gameFile(spot)));
    const results = ([0, 1] as const).map((p) => {
      writeFileSync(files.full[p], JSON.stringify(fullBook(game, p, tables)));
      // All three rounds of the search are exercised across the eight games.
      const r = smallestPlaybook(game, tables, p, { deadlineMs: 10_000, round: [2, 2, 3, 1][index % 4] });
      writeFileSync(files.book[p], JSON.stringify(r.book));
      return r;
    });
    const certificate = certify(files);
    assert.ok(certificate.verified, id);
    assert.ok(certificate.ratio > 2, id + ' ratio ' + certificate.ratio);
    assert.ok(certificate.increase <= limits.absolute * spot.pot);
    const plain = certifyPlain(files);
    for (const p of [0, 1] as const) {
      const r = results[p],
        seat = certificate.seats[p];
      assert.ok(r.label === 'smallest found' || r.label === 'minimum');
      // The search works on the weights as stored. Scoring those same stored
      // weights with the certificate's evaluator gives its number exactly: no
      // drift between what was optimized in memory and what is on disk.
      const stored = (file: string) => bookTables(game, JSON.parse(readFileSync(file, 'utf8')), true);
      const q = p === 0 ? 1 : 0;
      const theirs = stored(files.full[q]);
      const drop =
        evaluate(game, p, stored(files.full[p]), theirs).floor -
        evaluate(game, p, stored(files.book[p]), theirs).floor;
      assert.equal(r.floorDrop, drop, id);
      // The certificate scores what the decoder plays, which rescales any
      // unrounded row whose stored sum is not exactly one. That moves the
      // number in its last digits only. Before the decoder's rule was written
      // down this line asserted exact equality with the certificate.
      assert.ok(Math.abs(r.floorDrop - seat.floorDrop) <= 1e-12 * spot.pot, id);
      assert.equal(r.bytes, seat.bytes);
      assert.equal(r.rules, seat.rules);
      assert.ok(r.rules < r.hands);
      assert.ok(Math.abs(plain.seats[p].floor - seat.floor) <= 1e-5 * spot.pot);
      assert.ok(Math.abs(plain.seats[p].value - seat.value) <= 1e-5 * spot.pot);
      // The existing decoder reads the export.
      const hand = spot.ranges[p].find((h, k) => game.alive[p][k])!.hand;
      for (const d of r.book.decisions) {
        const { mix } = lookupPlaybook(r.book, hand, d.line);
        assert.ok(Math.abs(mix.reduce((s, v) => s + v, 0) - 1) < 1e-12);
      }
      // The packed binary form round-trips to the same playbook.
      const packed = packBook(r.book);
      assert.deepEqual(unpackBook(packed, r.book), r.book);
      assert.ok(packed.length < r.bytes);
      assert.throws(() => unpackBook(packed.subarray(1), r.book));
      assert.ok(r.bytes >= r.lowerBoundBytes);
      assert.ok(r.worstHands.length > 0 && r.worstHands[0].chips >= r.worstHands.at(-1)!.chips);
      if (r.rejected) {
        explained++;
        assert.ok(r.rejected.failed.length > 0);
        assert.ok(r.rejected.bytes < r.bytes || r.rejected.rules < r.rules);
        assert.ok(r.rejected.worstHands.length > 0);
      }
    }
  }
  assert.ok(explained > 0);
});

test('an expired search hands back the full policy, which certifies at 1x', () => {
  const { id, spot } = games[1];
  const sol = solveRiver(spot, 20_000, { averaging: 'adaptive', targetExploitability: 0.0004 * spot.pot });
  const game = prepare(spot);
  const tables = solutionTables(game, sol.strategy);
  const files = {
    game: join(dir, id + '-x-game.json'),
    full: [join(dir, id + '-x-full0.json'), join(dir, id + '-x-full1.json')] as [string, string],
    book: [join(dir, id + '-x-book0.json'), join(dir, id + '-x-book1.json')] as [string, string],
  };
  writeFileSync(files.game, JSON.stringify(gameFile(spot)));
  for (const p of [0, 1] as const) {
    writeFileSync(files.full[p], JSON.stringify(fullBook(game, p, tables)));
    const r = smallestPlaybook(game, tables, p, { deadlineMs: -1 });
    assert.equal(r.label, 'full policy');
    assert.equal(r.rejected, null);
    writeFileSync(files.book[p], JSON.stringify(r.book));
  }
  const certificate = certify(files);
  assert.ok(certificate.verified);
  assert.equal(certificate.ratio, 1);
  assert.equal(certificate.increase, 0);
});
