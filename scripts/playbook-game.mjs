// One game of a river panel: solve, write the full policies, export two
// playbooks with the chosen method, and certify the files from disk.
//   node --import tsx scripts/playbook-game.mjs <panel.json> <game id> <out dir> <current|smallest> [solve target as a fraction of pot]
// Writes <out dir>/<id>/{game,full0,full1,book0,book1,result}.json.
//
// A game is counted at its measured ratio only when the two exported files
// are certified: both evaluators pass every rule on their own numbers. In
// every other case the full policies are shipped in their place and the game
// counts as 1x, with a status that says why; the rejected attempt is kept in
// the record. That includes a game where either seat's export is itself a
// full policy (status "fallback"), whatever the other seat achieved.
//
// RIFFLE_SEAT_MS is the search deadline per seat in milliseconds, or two
// values "a,b" for seat 0 and seat 1.
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { panelSpot } from '../research/solver/riverPanel.ts';
import { solveRiverAuto, riverBackend } from '../research/solver/backend.ts';
import { distillPlaybook, lookupPlaybook } from '../research/solver/playbook.ts';
import { bookTables, decodeRow, fullBook, gameFile, prepare, solutionTables } from '../research/solver/certify.ts';
import { certifyBoth } from '../research/solver/certifyBoth.ts';
import { packBook, unpackBook } from '../research/solver/bookPack.ts';
import { guardPanel } from './playbook-seal.mjs';

export const exportCapMs = 60_000;
const [panelFile, id, out, method = 'smallest', fraction = '0.0004'] = process.argv.slice(2);
const { panel } = guardPanel(panelFile, out, { child: true });
const g = panel.games.find((x) => x.id === id);
if (!g) throw new Error('Unknown game ' + id);
const dir = join(out, id);
mkdirSync(dir, { recursive: true });
const files = {
  game: join(dir, 'game.json'),
  full: [join(dir, 'full0.json'), join(dir, 'full1.json')],
  book: [join(dir, 'book0.json'), join(dir, 'book1.json')],
};
const spot = panelSpot(g);
let t = performance.now();
const sol = solveRiverAuto(spot, 50_000, {
  averaging: 'adaptive',
  targetExploitability: Number(fraction) * spot.pot,
});
const solveMs = performance.now() - t;
const game = prepare(spot);
const tables = solutionTables(game, sol.strategy);
writeFileSync(files.game, JSON.stringify(gameFile(spot)));
for (const p of [0, 1]) writeFileSync(files.full[p], JSON.stringify(fullBook(game, p, tables)));

const deadlines = String(process.env.RIFFLE_SEAT_MS || '20000').split(',').map(Number);
const deadlineOf = (seat) => deadlines[Math.min(seat, deadlines.length - 1)];
if (deadlines.length > 2 || deadlines.some((v) => !Number.isFinite(v))) throw new Error('Bad RIFFLE_SEAT_MS.');
/** Why an export carries no rejected simplification. */
function whyNoRejection(r) {
  const reasons = {
    'full-policy': 'No candidate passed before the search deadline, so the full policy was returned.',
    minimum: 'The file is already the shortest this schema allows, so there is nothing shorter to reject.',
    deadline: 'The search deadline was reached before a failing simplification of the final plan was recorded.',
    'single-rule': 'The plan has one rule; no plan with fewer rules exists.',
    'none-failed': 'No simplification of the final plan was tested and found to fail: every tested merge or coarser cut either passed without being smaller, or the last merge pass still improved the plan.',
  };
  const code =
    r.label === 'full policy' ? 'full-policy'
    : r.label === 'minimum' ? 'minimum'
    : r.expired ? 'deadline'
    : r.rules === 1 ? 'single-rule'
    : 'none-failed';
  return { code, text: reasons[code] };
}
const exported = [];
const notes = [];
t = performance.now();
for (const seat of [0, 1]) {
  const start = performance.now();
  try {
    if (method === 'current') {
      const r = distillPlaybook(sol, { seat, retain: 0.99 });
      writeFileSync(files.book[seat], JSON.stringify(r.book));
      notes.push({
        seat,
        ms: performance.now() - start,
        rules: r.ruleCount,
        deadlineHit: false,
        noRejectedReason: { code: 'not-searched', text: 'This exporter does not test simplifications.' },
      });
    } else if (method === 'smallest') {
      const { smallestPlaybook } = await import('../research/solver/smallest.ts');
      const deadlineMs = deadlineOf(seat);
      const r = smallestPlaybook(game, tables, seat, {
        deadlineMs,
        round: Number(process.env.RIFFLE_ROUND ?? 0) || undefined,
        resolveIterations: Number(process.env.RIFFLE_RESOLVE ?? 0) || undefined,
      });
      writeFileSync(files.book[seat], JSON.stringify(r.book));
      const { book, trace, ...rest } = r;
      notes.push({
        seat,
        ...rest,
        steps: trace.length,
        passed: trace.filter((x) => x.pass).length,
        // The deadline is wall-clock time. When it was hit the result can
        // depend on how busy the machine was.
        deadlineMs,
        deadlineHit: r.expired,
        noRejectedReason: r.rejected ? null : whyNoRejection(r),
      });
    } else throw new Error('Unknown method ' + method);
    exported.push(true);
  } catch (error) {
    exported.push(false);
    notes.push({ seat, ms: performance.now() - start, error: String(error.message ?? error) });
  }
}
const exportMs = performance.now() - t;

/** True when seat p's export is a full policy: named so by the search, equal
 * to the baseline file, or one unrounded rule per hand. */
function isFallback(p) {
  if (notes[p].label === 'full policy') return true;
  const bytes = readFileSync(files.book[p]);
  if (bytes.equals(readFileSync(files.full[p]))) return true;
  const book = JSON.parse(bytes.toString('utf8'));
  return book.denominator === 0 && book.rules.every((r) => r.hands.length === 1);
}
const fallback = [0, 1].map((p) => exported[p] && isFallback(p));
const ship = () => [0, 1].forEach((p) => copyFileSync(files.full[p], files.book[p]));
const brief = ({ sha256, limits, ...rest }) => rest;
let status = 'verified',
  rejected = null;
if (!exported.every(Boolean)) status = 'export-failed';
else {
  let attempt = null,
    error = null;
  try {
    attempt = certifyBoth(files);
  } catch (e) {
    error = String(e.message ?? e);
  }
  if (exportMs > exportCapMs) status = 'timeout';
  else if (fallback.some(Boolean)) status = 'fallback';
  else if (error) status = 'certificate-error';
  else if (!attempt.certified)
    status =
      !attempt.first.solvedOK || !attempt.second.solvedOK ? 'unsolved'
      : !attempt.first.verified ? 'rejected'
      : !attempt.second.verified ? 'second-evaluator-rejected'
      : 'evaluators-disagree';
  if (status !== 'verified')
    rejected = error
      ? { error }
      : { ...brief(attempt.first), secondVerified: attempt.second.verified, failed: attempt.failed, agreement: attempt.agreement };
}
if (status !== 'verified') ship();
// What ships is certified again from disk, by both evaluators.
t = performance.now();
const final = certifyBoth(files);
const certifyMs = performance.now() - t;
const certificate = final.first;
if (status === 'verified' && !final.certified) throw new Error('Certificate changed between reads.');
if (!final.first.solvedOK || !final.second.solvedOK) status = 'unsolved';
if (status !== 'verified' && certificate.ratio !== 1) throw new Error('A game that is not certified must ship the full policies.');
const plain = { worstDifferenceOfPot: final.agreement.worstDifferenceOfPot, agrees: final.agreement.agrees };
// Reported separately from the JSON ratio: packed binary sizes of the shipped
// files, and what a reader pays to load one and look a hand up.
const shipped = files.book.map((f) => readFileSync(f, 'utf8'));
const baseline = files.full.map((f) => readFileSync(f, 'utf8'));
const packedBytes = shipped.map((text) => {
  const book = JSON.parse(text);
  const bytes = packBook(book);
  if (JSON.stringify(unpackBook(bytes, book)) !== JSON.stringify({ ...book, seat: book.seat, denominator: book.denominator, rules: book.rules }))
    throw new Error('Packed playbook did not round-trip.');
  return bytes.length;
});
const packedFullBytes = baseline.map((text) => packBook(JSON.parse(text)).length);
const decoder = shipped.map((text) => {
  const loads = [];
  for (let k = 0; k < 5; k++) {
    const start = performance.now();
    bookTables(game, JSON.parse(text));
    loads.push(performance.now() - start);
  }
  const book = JSON.parse(text);
  const seat = book.seat;
  const start = performance.now();
  let lookups = 0;
  game.hands[seat].forEach((hand, k) => {
    if (!game.alive[seat][k]) return;
    book.decisions.forEach((d, k) => {
      // Find the hand's rule, then apply the decoder's rule to the stored row.
      const { group } = lookupPlaybook(book, hand, d.line);
      decodeRow(book.rules[group].rows[k], book.denominator);
      lookups++;
    });
  });
  return {
    parseAndValidateMs: loads.sort((a, b) => a - b)[2],
    lookupMicroseconds: ((performance.now() - start) * 1000) / lookups,
  };
});
const result = {
  id,
  category: g.category,
  design: g.design,
  method,
  backend: riverBackend(),
  hands: game.alive.map((a) => a.filter(Boolean).length),
  decisions: game.own.map((d) => d.length),
  solve: { ms: solveMs, iterations: sol.iterations, targetFraction: Number(fraction) },
  exportMs,
  certifyMs,
  status,
  // Anything but a certificate from both evaluators counts as 1x.
  countedRatio: status === 'verified' ? certificate.ratio : 1,
  fallback,
  certificate,
  // The second evaluator's own numbers and its own verdict on what ships.
  second: final.second,
  rejected,
  plain,
  packed: {
    bytes: packedBytes,
    fullBytes: packedFullBytes,
    ratio: (packedFullBytes[0] + packedFullBytes[1]) / (packedBytes[0] + packedBytes[1]),
  },
  decoder,
  seats: notes,
};
writeFileSync(join(dir, 'result.json'), JSON.stringify(result));
console.log(
  [id, status, 'x' + result.countedRatio.toFixed(2), 'rules ' + certificate.seats.map((s) => s.rules).join('/'),
    'hands ' + result.hands.join('/'), 'export ' + exportMs.toFixed(0) + ' ms',
    'gap% ' + ((certificate.baseExploitability / spot.pot) * 100).toFixed(4) + ' -> ' + ((certificate.exploitability / spot.pot) * 100).toFixed(4),
    rejected?.error ? 'attempt refused: ' + rejected.error : rejected ? 'attempt x' + rejected.ratio.toFixed(2) + ' +' + ((rejected.increase / spot.pot) * 100).toFixed(4) + '%' : '',
    fallback.some(Boolean) ? 'full policy returned for seat ' + [0, 1].filter((p) => fallback[p]).join(' and ') : '',
    notes.some((n) => n.deadlineHit) ? 'search deadline hit in seat ' + notes.filter((n) => n.deadlineHit).map((n) => n.seat).join(' and ') : '',
  ].join(' | '),
);
