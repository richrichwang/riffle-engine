// The panel runner's accounting and the seal on the final panel.
//   node --import tsx --test scripts/playbook-runner.test.mjs
// Nothing here reads, solves or scores the sealed panel file. The seal is
// exercised with a stand-in panel and, for the recorded seal, with the panel
// regenerated in memory from its seed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cardId } from '../shared/analyzer.js';
import { canonicalBoard } from '../research/solver/riverPanel.ts';
import { build } from './river-panel.mjs';
import { guardPanel, readPanel, recordedSeal, sealedBecause } from './playbook-seal.mjs';
import { assertComplete, summarize } from './playbook-summary.mjs';

const root = mkdtempSync(join(tmpdir(), 'riffle-runner-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
const sha = (x) => createHash('sha256').update(x).digest('hex');
const here = (name) => new URL(name, import.meta.url).pathname;
const dev = JSON.parse(readFileSync(here('../research/solver/riverPanel-dev.json'), 'utf8'));
const boardDigest = (g) => sha(canonicalBoard(g.board.split(' ').map(cardId)));
const node = (args, env = {}) =>
  spawnSync(process.execPath, ['--import', 'tsx', ...args], {
    encoding: 'utf8',
    env: { ...process.env, RIFFLE_OPEN_FINAL: '', RIFFLE_SEAT_MS: '20000', RIFFLE_ROUND: '', RIFFLE_RESOLVE: '', RIFFLE_HARD_MS: '', ...env },
  });

test('item 5: the recorded seal is the final panel, and every copy of it is recognized', () => {
  // Regenerated from the seed, in memory. No game is solved.
  const { panel } = build('final');
  const text = JSON.stringify(panel, null, 1) + '\n';
  assert.equal(recordedSeal.sha256, sha(text));
  assert.equal(recordedSeal.games, 100);
  assert.deepEqual(recordedSeal.boards, panel.games.map(boardDigest).sort());
  const why = (p, hash = sha(JSON.stringify(p))) => sealedBecause({ panel: p, sha256: hash });
  assert.equal(why(panel, sha(text)).length, 3);
  // Renamed, reformatted, reordered, cut down to one game, or with new ids:
  // the boards still give it away.
  assert.ok(why({ ...panel, name: 'dev' }).length >= 1);
  assert.ok(why({ ...panel, name: 'x', games: panel.games.slice().reverse() }).length >= 1);
  const one = { ...panel.games[57], id: 'dev-other-99', board: panel.games[57].board.split(' ').reverse().join('  ') };
  assert.deepEqual(why({ ...panel, name: 'x', games: [one] }), ['1 of its boards are in the sealed panel']);
  assert.deepEqual(why({ ...dev, games: [...dev.games, one] }), ['1 of its boards are in the sealed panel']);
  // The name alone is also enough, and the development panel is not sealed.
  assert.deepEqual(why({ ...dev, name: 'final' }), ['it is named "final"']);
  assert.deepEqual(why(dev), []);
  assert.equal(guardPanel(here('../research/solver/riverPanel-dev.json'), join(root, 'none'), { env: {} }).sealed, false);
});

test('item 5: a sealed panel opens only as the recorded file, with its hash record, once', () => {
  // A stand-in: two development games play the part of the sealed panel.
  const dir = join(root, 'seal');
  mkdirSync(dir);
  const sealed = { ...dev, name: 'final', games: dev.games.slice(0, 2) };
  const file = join(dir, 'stand-in.json');
  writeFileSync(file, JSON.stringify(sealed, null, 1) + '\n');
  const seal = { name: 'final', sha256: readPanel(file).sha256, boards: sealed.games.map(boardDigest) };
  const out = join(dir, 'out');
  const once = { RIFFLE_OPEN_FINAL: 'once' };
  const guard = (f, o, env, child = false) => () => guardPanel(f, o, { env, seal, child });

  // Not opened without the exact word, by the panel run or by a game process.
  assert.throws(guard(file, out, {}), /sealed/);
  assert.throws(guard(file, out, {}, true), /sealed/);
  assert.throws(guard(file, out, { RIFFLE_OPEN_FINAL: 'yes' }), /sealed/);
  assert.throws(guard(file, out, { RIFFLE_OPEN_FINAL: '1' }), /sealed/);

  // A copy under another name is still sealed, and can never be opened.
  const renamed = join(dir, 'renamed.json');
  writeFileSync(renamed, JSON.stringify({ ...sealed, name: 'dev' }, null, 1) + '\n');
  writeFileSync(join(dir, 'renamed.sha256'), readPanel(renamed).sha256 + '  renamed.json\n');
  assert.throws(guard(renamed, out, {}), /2 of its boards are in the sealed panel/);
  assert.throws(guard(renamed, out, once), /not the sealed file itself/);
  const partial = join(dir, 'partial.json');
  writeFileSync(partial, JSON.stringify({ ...sealed, name: 'dev', games: sealed.games.slice(1) }));
  assert.throws(guard(partial, out, {}), /1 of its boards/);
  assert.throws(guard(partial, out, once), /not the sealed file itself/);

  // The right file still needs the hash record beside it, and it must match.
  assert.throws(guard(file, out, once), /No hash record/);
  writeFileSync(join(dir, 'stand-in.sha256'), 'f'.repeat(64) + '  stand-in.json\n');
  assert.throws(guard(file, out, once), /hash record beside it says f+/);
  writeFileSync(join(dir, 'stand-in.sha256'), seal.sha256 + '  stand-in.json\ngenerator-commit test\n');
  assert.ok(!existsSync(join(dir, 'stand-in.opened.json')));

  // A game process cannot be the first to open it.
  assert.throws(guard(file, out, once, true), /has not been opened/);
  // The panel run opens it and leaves a record. That uses up "once".
  const opened = guardPanel(file, out, { env: once, seal });
  assert.ok(opened.sealed);
  const marker = JSON.parse(readFileSync(join(dir, 'stand-in.opened.json'), 'utf8'));
  assert.equal(marker.sha256, seal.sha256);
  assert.equal(marker.out, out);
  // The same run may resume, and its game processes may run.
  assert.ok(guardPanel(file, out, { env: once, seal }).sealed);
  assert.ok(guardPanel(file, out, { env: once, seal, child: true }).sealed);
  // A second opening into another directory is refused, as is one without the word.
  assert.throws(guard(file, join(dir, 'again'), once), /already opened/);
  assert.throws(guard(file, join(dir, 'again'), once, true), /already opened/);
  assert.throws(guard(file, out, {}), /sealed/);
});

test('item 5: the summary is out of the whole panel and fails when a game is missing', () => {
  const expected = { name: 'mini', sha256: 'x', ids: ['a', 'b', 'c'] };
  const game = (id, status = 'crashed', countedRatio = 1) => ({ id, status, countedRatio });
  const all = [game('a'), game('b'), game('c')];
  const s = summarize(all, expected);
  assert.equal(s.denominator, 3);
  assert.equal(s.games, 3);
  assert.equal(s.withoutCertificate, 3);
  assert.equal(s.medianRatioAllGames, 1);
  assert.deepEqual(s.panel, { name: 'mini', sha256: 'x' });
  assert.throws(() => summarize(all.slice(0, 2), expected), /INCOMPLETE PANEL RUN: 2 results for a panel of 3 games; missing c/);
  assert.throws(() => summarize([game('a'), game('b'), game('b')], expected), /missing c; repeated b/);
  assert.throws(() => summarize([...all, game('d')], expected), /not in the panel d/);
  assert.throws(() => summarize([], expected), /INCOMPLETE/);
  // A game that is not certified cannot be counted above 1x.
  assert.throws(() => assertComplete([game('a'), game('b'), game('c', 'rejected', 12)], expected), /counted at 12/);
  assert.throws(() => assertComplete([game('a'), game('b'), game('c', 'fallback', 7)], expected), /counted at 7/);
  assert.doesNotThrow(() => assertComplete([game('a'), game('b'), game('c', 'verified', 12)], expected));
});

// Two small development games, run through the real scripts.
const mini = { ...dev, name: 'mini', games: dev.games.filter((g) => g.id === 'dev-flush-01' || g.id === 'dev-paired-03') };
const miniFile = join(root, 'mini.json');
writeFileSync(miniFile, JSON.stringify(mini));
const result = (out, id) => JSON.parse(readFileSync(join(out, id, 'result.json'), 'utf8'));

test('item 4: a full policy returned for one seat makes the game count 1x', () => {
  const out = join(root, 'fallback');
  // Seat 0 searches normally; seat 1's search gets no time at all.
  const run = node([here('./playbook-game.mjs'), miniFile, 'dev-paired-03', out, 'smallest', '0.0004'], { RIFFLE_SEAT_MS: '20000,-1' });
  assert.equal(run.status, 0, run.stderr);
  const r = result(out, 'dev-paired-03');
  assert.equal(r.status, 'fallback');
  assert.equal(r.countedRatio, 1);
  assert.deepEqual(r.fallback, [false, true]);
  assert.equal(r.seats[1].label, 'full policy');
  assert.equal(r.seats[1].deadlineHit, true);
  assert.equal(r.seats[1].noRejectedReason.code, 'full-policy');
  assert.notEqual(r.seats[0].label, 'full policy');
  assert.equal(r.seats[0].deadlineHit, false);
  // Seat 0's playbook alone would have given a ratio well above one, and the
  // pair passes every limit. It is recorded as the attempt and not counted.
  assert.ok(r.rejected.ratio > 2, 'attempt ratio ' + r.rejected.ratio);
  assert.ok(r.rejected.verified && r.rejected.secondVerified);
  assert.equal(r.certificate.ratio, 1);
  for (const p of [0, 1])
    assert.ok(readFileSync(join(out, 'dev-paired-03', `book${p}.json`)).equals(readFileSync(join(out, 'dev-paired-03', `full${p}.json`))));
  assert.match(run.stdout, /fallback \| x1\.00 .*full policy returned for seat 1.*search deadline hit in seat 1/);
});

test('items 3 to 5: a panel run records both verdicts, deadlines and reasons, and its summary needs every game', () => {
  const out = join(root, 'mini');
  // A partial run prints no summary and writes no results file.
  const partial = node([here('./playbook-panel.mjs'), miniFile, out, 'smallest', '0.0004', '--only', 'dev-flush-01']);
  assert.equal(partial.status, 0, partial.stderr);
  assert.match(partial.stdout, /Partial run of 1 of 2 games/);
  assert.ok(!partial.stdout.includes('"denominator"'));
  assert.ok(!existsSync(join(out, 'results.ndjson')));
  // The same command without --only resumes and completes the panel.
  const full = node([here('./playbook-panel.mjs'), miniFile, out, 'smallest', '0.0004']);
  assert.equal(full.status, 0, full.stderr);
  const summary = JSON.parse(full.stdout.slice(full.stdout.indexOf('{\n')));
  assert.equal(summary.denominator, 2);
  assert.equal(summary.panel.sha256, sha(readFileSync(miniFile)));
  assert.deepEqual(summary.status, { verified: 2 });
  assert.deepEqual(summary.secondEvaluator, { ...summary.secondEvaluator, ran: 2, passesEveryLimitAlone: 2, agree: 2 });
  assert.equal(summary.everyCertifiedHoldsAllRulesInBothEvaluators, true);
  assert.deepEqual(summary.searchDeadlineHit, []);
  assert.deepEqual(summary.fallbackGames, []);
  for (const id of ['dev-flush-01', 'dev-paired-03']) {
    const r = result(out, id);
    assert.equal(r.status, 'verified');
    assert.equal(r.countedRatio, r.certificate.ratio);
    // The second evaluator's own numbers pass every limit.
    assert.ok(r.second.verified && r.second.solvedOK && r.second.pairOK);
    assert.ok(r.second.seats.every((s) => s.valueOK && s.floorOK && s.absoluteOK));
    assert.equal(r.second.ratio, r.certificate.ratio);
    for (const seat of r.seats) {
      assert.equal(seat.deadlineHit, false);
      assert.equal(seat.deadlineMs, 20000);
      // Either the next rejected simplification, or the stated reason for its absence.
      assert.ok(seat.rejected ? seat.noRejectedReason === null : seat.noRejectedReason.text.length > 20);
    }
  }
  // dev-flush-01 is a proven minimum in both seats: that is the stated reason.
  assert.deepEqual(result(out, 'dev-flush-01').seats.map((s) => s.noRejectedReason?.code), ['minimum', 'minimum']);
  assert.equal(summary.noRejectedSimplification.minimum, 2);

  // The summary needs the panel, and every game of it.
  const again = node([here('./playbook-panel.mjs'), '--summary', out, miniFile]);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).denominator, 2);
  const noPanel = node([here('./playbook-panel.mjs'), '--summary', out]);
  assert.notEqual(noPanel.status, 0);
  assert.match(noPanel.stderr, /Give the panel file/);
  const lines = readFileSync(join(out, 'results.ndjson'), 'utf8').trim().split('\n');
  const short = join(root, 'short.ndjson');
  writeFileSync(short, lines[0] + '\n');
  const missing = node([here('./playbook-panel.mjs'), '--summary', short, miniFile]);
  assert.notEqual(missing.status, 0);
  assert.ok(missing.stderr.includes('INCOMPLETE PANEL RUN: 1 results for a panel of 2 games; missing ' + mini.games[1].id));
  assert.equal(missing.stdout, '');
  // Against the whole development panel the same two results are 46 games short.
  const wrong = node([here('./playbook-panel.mjs'), '--summary', out, here('../research/solver/riverPanel-dev.json')]);
  assert.notEqual(wrong.status, 0);
  assert.match(wrong.stderr, /2 results for a panel of 48 games/);
});
