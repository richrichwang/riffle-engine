// Solve one river spot, export the smallest verified playbook found for each
// seat, and show the next shorter plan that was rejected and why.
//   node --import tsx scripts/playbook-explain.mjs [spot.json] [out dir]
// The default spot is research/solver/compress-example.json. With an out dir
// the five files of the certificate are written there.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toSpot } from '../research/solver/lab.ts';
import { solveRiverAuto } from '../research/solver/backend.ts';
import { fullBook, gameFile, prepare, solutionTables } from '../research/solver/certify.ts';
import { certifyBoth } from '../research/solver/certifyBoth.ts';
import { smallestPlaybook } from '../research/solver/smallest.ts';

const [input, out] = process.argv.slice(2);
const config = JSON.parse(
  readFileSync(input ?? new URL('../research/solver/compress-example.json', import.meta.url), 'utf8'),
);
const spot = toSpot(config);
const dir = out ?? mkdtempSync(join(tmpdir(), 'riffle-playbook-'));
mkdirSync(dir, { recursive: true });
const files = {
  game: join(dir, 'game.json'),
  full: [join(dir, 'full0.json'), join(dir, 'full1.json')],
  book: [join(dir, 'book0.json'), join(dir, 'book1.json')],
};
const sol = solveRiverAuto(spot, 50_000, {
  averaging: 'adaptive',
  targetExploitability: 0.0004 * spot.pot,
});
const game = prepare(spot);
const tables = solutionTables(game, sol.strategy);
writeFileSync(files.game, JSON.stringify(gameFile(spot)));
const results = [0, 1].map((p) => {
  writeFileSync(files.full[p], JSON.stringify(fullBook(game, p, tables)));
  const r = smallestPlaybook(game, tables, p);
  writeFileSync(files.book[p], JSON.stringify(r.book));
  return r;
});
const fellBack = results.some((r) => r.label === 'full policy');
let pair = certifyBoth(files);
const attempt = pair;
// An export that is not certified by both evaluators is not left on disk: the
// full policies take its place, exactly as the panel runner does.
const shipped = pair.certified && !fellBack;
if (!shipped) {
  for (const p of [0, 1]) copyFileSync(files.full[p], files.book[p]);
  pair = certifyBoth(files);
}
const c = attempt.first;
const chips = (v) => v.toFixed(4);
const per100 = (v) => ((v / spot.pot) * 100).toFixed(4);
const say = (...lines) => console.log(lines.join('\n'));
say(
  `Board ${config.board}, pot ${spot.pot}, stack ${spot.stack}. All amounts are chips.`,
  `Full policy: exploitability ${per100(c.baseExploitability)} per 100 of pot (limit 0.05).`,
  `Exported pair: ${c.bytes} bytes against ${c.fullBytes} (${c.ratio.toFixed(2)}x), exploitability ${per100(c.exploitability)} per 100 of pot`,
  `(rise ${per100(c.increase)}, limit 0.10). Certified from disk by both evaluators: ${attempt.certified}` +
    ` (largest difference between them ${attempt.agreement.worstDifferenceOfPot.toExponential(1)} of pot).`,
);
if (!shipped)
  say(
    '',
    'NOT CERTIFIED: ' + (fellBack ? 'a seat returned the full policy' : attempt.failed.join('; ')) + '.',
    `The full policies were written in place of the export. The files count as 1x (${pair.ratio}).`,
    'What follows describes the attempt that was not shipped.',
  );
for (const p of [0, 1]) {
  const r = results[p],
    s = c.seats[p];
  say(
    '',
    `Seat ${p}: ${r.rules} rules for ${r.hands} hands (${r.label}; schema lower bound ${r.lowerBoundBytes} bytes, this file ${r.bytes}).`,
    `  against the solved opponent  ${chips(s.value)}  (full ${chips(s.baseValue)}, must keep ${chips(s.valueTarget)})`,
    `  against a best response      ${chips(s.floor)}  (full ${chips(s.baseFloor)}, may fall ${chips(0.001 * spot.pot)}, fell ${chips(s.floorDrop)})`,
  );
  const x = r.rejected;
  if (!x) {
    say('  No shorter plan was rejected: ' + (r.label === 'minimum' ? 'this is the shortest file the schema allows.' : 'none was tested in time.'));
    continue;
  }
  say(
    `  The next shorter plan (${x.rules} rules, ${x.bytes} bytes: ${x.change}) was rejected.`,
    `    Against the solved opponent it gives up ${chips(x.valueLoss)}, which ${x.failed.includes('99% of value against the solved opponent') ? 'already fails' : 'looks fine'}.`,
    `    Against a best response it gives up ${chips(x.floorDrop)}; the allowance is ${chips(x.allowedDrop)}. Failed: ${x.failed.join(', ')}.`,
  );
  if (x.groups) {
    const show = (list) => list.slice(0, 8).join(' ') + (list.length > 8 ? ` (+${list.length - 8} more)` : '');
    say(`    It would give one shared plan to  ${show(x.groups[0])}`, `                               and to  ${show(x.groups[1])}`);
    // The exception that fixes it: the two separate rules of the accepted file.
    const den = r.book.denominator || 1;
    const ruleOf = (hand) => r.book.rules.find((rule) => rule.hands.includes(hand));
    const [a, b] = x.groups.map((group) => ruleOf(group[0]));
    r.book.decisions.forEach((d, k) => {
      const mix = (rule) => d.actions.map((name, i) => `${name} ${Math.round((rule.rows[k][i] / den) * 100)}%`).join(', ');
      if (mix(a) === mix(b)) return;
      say(`    Kept apart at [${d.line.join(' > ') || 'first to act'}]:`, `      first group   ${mix(a)}`, `      second group  ${mix(b)}`);
    });
  }
  for (const m of x.counterstrategy.slice(0, 3))
    say(`    The reply that punishes the merge: after [${m.line.join(' > ') || 'start'}], ${m.hands} hands switch ${m.from} to ${m.to} (${m.examples.join(' ')}).`);
  say(`    Hands that pay most: ${x.worstHands.map((h) => `${h.hand} ${chips(h.chips)}`).join(', ')} (chips per deal).`);
}
say('', `Files: ${dir}`, `Check again: node --import tsx scripts/playbook-verify.mjs ${dir}`);
