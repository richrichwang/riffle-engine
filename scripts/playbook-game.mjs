// One game of a river panel: solve, write the full policies, export two
// playbooks with the chosen method, and certify the files from disk.
//   node --import tsx scripts/playbook-game.mjs <panel.json> <game id> <out dir> <current|smallest> [solve target as a fraction of pot]
// Writes <out dir>/<id>/{game,full0,full1,book0,book1,result}.json.
//
// A game is counted at its measured ratio only when the two exported files
// pass every rule. Otherwise the full policies are shipped in their place and
// the game counts as 1x; the rejected attempt is kept in the record.
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { panelSpot } from '../research/solver/riverPanel.ts';
import { solveRiverAuto, riverBackend } from '../research/solver/backend.ts';
import { distillPlaybook } from '../research/solver/playbook.ts';
import { certify, fullBook, gameFile, prepare, solutionTables } from '../research/solver/certify.ts';
import { certifyPlain } from '../research/solver/certifyPlain.ts';
import { bookTables } from '../research/solver/certify.ts';
import { packBook, unpackBook } from '../research/solver/bookPack.ts';
import { lookupPlaybook } from '../research/solver/playbook.ts';

export const exportCapMs = 60_000;
const [panelFile, id, out, method = 'smallest', fraction = '0.0004'] = process.argv.slice(2);
const panel = JSON.parse(readFileSync(panelFile, 'utf8'));
if (panel.name === 'final' && process.env.RIFFLE_OPEN_FINAL !== 'once')
  throw new Error('The final panel is sealed. It is opened once, by the campaign lead.');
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

const exported = [];
const notes = [];
t = performance.now();
for (const seat of [0, 1]) {
  const start = performance.now();
  try {
    if (method === 'current') {
      const r = distillPlaybook(sol, { seat, retain: 0.99 });
      writeFileSync(files.book[seat], JSON.stringify(r.book));
      notes.push({ seat, ms: performance.now() - start, rules: r.ruleCount });
    } else if (method === 'smallest') {
      const { smallestPlaybook } = await import('../research/solver/smallest.ts');
      const r = smallestPlaybook(game, tables, seat, {
        deadlineMs: Number(process.env.RIFFLE_SEAT_MS ?? 20_000),
        round: Number(process.env.RIFFLE_ROUND ?? 0) || undefined,
        resolveIterations: Number(process.env.RIFFLE_RESOLVE ?? 0) || undefined,
      });
      writeFileSync(files.book[seat], JSON.stringify(r.book));
      const { book, trace, ...rest } = r;
      notes.push({ seat, ...rest, steps: trace.length, passed: trace.filter((x) => x.pass).length });
    } else throw new Error('Unknown method ' + method);
    exported.push(true);
  } catch (error) {
    exported.push(false);
    notes.push({ seat, ms: performance.now() - start, error: String(error.message ?? error) });
  }
}
const exportMs = performance.now() - t;

const ship = () => [0, 1].forEach((p) => copyFileSync(files.full[p], files.book[p]));
let status = 'verified',
  rejected = null;
if (!exported.every(Boolean)) {
  status = 'export-failed';
  ship();
} else if (exportMs > exportCapMs) {
  status = 'timeout';
  rejected = brief(certify(files));
  ship();
} else {
  const attempt = certify(files);
  if (!attempt.verified) {
    status = attempt.solvedOK ? 'rejected' : 'unsolved';
    rejected = brief(attempt);
    ship();
  }
}
t = performance.now();
const certificate = certify(files);
const certifyMs = performance.now() - t;
if (status === 'verified' && !certificate.verified) throw new Error('Certificate changed between reads.');
if (!certificate.solvedOK) status = 'unsolved';
// The slow second evaluator, by plain enumeration over every pair of hands.
let plain = null;
if (game.hands[0].length * game.hands[1].length <= 2_000_000) {
  t = performance.now();
  const second = certifyPlain(files);
  let worst = 0;
  for (const p of [0, 1])
    for (const key of ['baseValue', 'baseFloor', 'value', 'floor'])
      worst = Math.max(worst, Math.abs(second.seats[p][key] - certificate.seats[p][key]));
  plain = {
    worstDifferenceOfPot: worst / spot.pot,
    agrees: worst <= 1e-5 * spot.pot,
    ms: performance.now() - t,
  };
  if (!plain.agrees) status = 'evaluators-disagree';
}
function brief(c) {
  const { sha256, limits, ...rest } = c;
  return rest;
}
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
    for (const d of book.decisions) {
      lookupPlaybook(book, hand, d.line);
      lookups++;
    }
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
  // Failures of any kind count as 1x.
  countedRatio: status === 'verified' ? certificate.ratio : 1,
  certificate,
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
    rejected ? 'rejected attempt x' + rejected.ratio.toFixed(2) + ' +' + ((rejected.increase / spot.pot) * 100).toFixed(4) + '%' : '',
  ].join(' | '),
);
