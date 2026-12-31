// Certified river playbooks for one spot, as a packaged workflow.
//
//   exportCertified   solve the spot, write the game, the two full policies
//                     and the two playbooks, and certify the files from disk
//   checkCertified    score a folder of those files again with both evaluators
//   explainCertified  the rules of each seat and what they cost, in words
//
// This file is glue. The search is `smallestPlaybook` (smallest.ts) and the
// certificate is `certifyBoth` (certifyBoth.ts), both used unchanged, in the
// order and with the settings of the panel runner (scripts/playbook-game.mjs):
// solve target 0.0004 x pot, at most 50,000 iterations, adaptive averaging,
// round 2 search, a wall-clock search deadline per seat from RIFFLE_SEAT_MS
// (default 20,000 ms), and a 60 s cap on the export of both seats. A pair that
// is not certified is replaced on disk by the full policies and counts as 1x.
//
// A folder holds game.json, full0.json, full1.json, book0.json and book1.json.
// Those five files are the whole input of every evaluator. certificate.json
// beside them records what this export measured. No limit is judged on its
// numbers; the Python checker only compares its own results with it.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { riverBackend, solveRiverAuto } from './backend.js';
import {
  decodeRow,
  fullBook,
  gameFile,
  limits,
  prepare,
  readCanonical,
  solutionTables,
  spotOf,
  type CertificateFiles,
  type GameFile,
} from './certify.js';
import { certifyBoth, type PairCertificate } from './certifyBoth.js';
import { toSpot } from './lab.js';
import type { Playbook } from './playbook.js';
import { smallestPlaybook } from './smallest.js';

/** Solve target as a fraction of the pot, and the iteration cap. */
export const certifiedTarget = 0.0004;
export const certifiedIterations = 50_000;
/** The two exports together may take this long; past it the full policies ship. */
export const exportCapMs = 60_000;
export const certifiedNames = ['game', 'full0', 'full1', 'book0', 'book1'] as const;

export function certifiedFiles(dir: string): CertificateFiles {
  return {
    game: join(dir, 'game.json'),
    full: [join(dir, 'full0.json'), join(dir, 'full1.json')],
    book: [join(dir, 'book0.json'), join(dir, 'book1.json')],
  };
}

export type CertifiedStatus =
  | 'verified'
  | 'export-failed'
  | 'timeout'
  | 'fallback'
  | 'certificate-error'
  | 'unsolved'
  | 'rejected'
  | 'second-evaluator-rejected'
  | 'evaluators-disagree';
const statusText: Record<CertifiedStatus, string> = {
  verified: 'both evaluators certified the pair',
  'export-failed': 'the search failed for a seat',
  timeout: 'the export of both seats took longer than 60 s',
  fallback: 'the search returned the full policy for a seat',
  'certificate-error': 'the certificate refused an exported file',
  unsolved: 'the solve did not reach 0.05 per 100 of pot',
  rejected: 'the first evaluator found a limit broken',
  'second-evaluator-rejected': 'the second evaluator found a limit broken',
  'evaluators-disagree': 'the two evaluators disagree',
};

type SeatNote = Record<string, unknown> & { seat: number; deadlineHit?: boolean; label?: string };
export type CertifiedExport = ReturnType<typeof exportCertified>;

/** The per-seat search deadlines in milliseconds: one value, or "a,b". */
export function seatDeadlines(text: string | undefined = process.env.RIFFLE_SEAT_MS) {
  const list = String(text || '20000')
    .split(',')
    .map(Number);
  if (list.length > 2 || list.some((v) => !Number.isFinite(v) || v < 0))
    throw new Error('Bad RIFFLE_SEAT_MS.');
  return [list[0], list[list.length - 1]] as [number, number];
}

/** The fields of a river spot that the export reads. */
export type CertifiedSpot = Pick<
  Parameters<typeof toSpot>[0],
  'board' | 'pot' | 'stack' | 'oop' | 'ip' | 'betSizes' | 'raiseSizes' | 'maxRaises'
>;

/**
 * Solve one river spot and write a certified pair of playbooks to `dir`.
 * `config` is a river spot as in compress-example.json; its `iterations`,
 * `targetExploitability`, `seat` and `retain` fields are not used here.
 */
export function exportCertified(
  config: CertifiedSpot,
  dir: string,
  options: { seatMs?: [number, number] } = {},
) {
  const spot = toSpot(config as Parameters<typeof toSpot>[0]);
  const deadlines = options.seatMs ?? seatDeadlines();
  if (existsSync(dir) && readdirSync(dir).length)
    throw new Error('Output folder is not empty. Choose a new folder with --out.');
  const files = certifiedFiles(dir);
  let t = performance.now();
  const sol = solveRiverAuto(spot, certifiedIterations, {
    averaging: 'adaptive',
    targetExploitability: certifiedTarget * spot.pot,
  });
  const solveMs = performance.now() - t;
  const game = prepare(spot);
  const tables = solutionTables(game, sol.strategy);
  // Nothing is created for a spot that could not be solved.
  mkdirSync(dir, { recursive: true });
  writeFileSync(files.game, JSON.stringify(gameFile(spot)));
  for (const p of [0, 1] as const)
    writeFileSync(files.full[p], JSON.stringify(fullBook(game, p, tables)));

  const exported: boolean[] = [];
  const notes: SeatNote[] = [];
  t = performance.now();
  for (const seat of [0, 1] as const) {
    const start = performance.now();
    try {
      const deadlineMs = deadlines[seat];
      const r = smallestPlaybook(game, tables, seat, { deadlineMs });
      writeFileSync(files.book[seat], JSON.stringify(r.book));
      const { book, trace, ...rest } = r;
      void book;
      notes.push({
        seat,
        ...rest,
        steps: trace.length,
        passed: trace.filter((x) => x.pass).length,
        // The deadline is wall-clock time. When it was hit the result can
        // depend on how busy the machine was.
        deadlineMs,
        deadlineHit: r.expired,
      });
      exported.push(true);
    } catch (error) {
      exported.push(false);
      notes.push({
        seat,
        ms: performance.now() - start,
        error: String((error as Error).message ?? error),
      });
    }
  }
  const exportMs = performance.now() - t;

  /** True when seat p's export is a full policy: named so by the search, equal
   * to the baseline file, or one unrounded rule per hand. */
  const isFallback = (p: 0 | 1) => {
    if (notes[p].label === 'full policy') return true;
    const bytes = readFileSync(files.book[p]);
    if (bytes.equals(readFileSync(files.full[p]))) return true;
    const book = JSON.parse(bytes.toString('utf8')) as Playbook;
    return book.denominator === 0 && book.rules.every((r) => r.hands.length === 1);
  };
  const fallback = ([0, 1] as const).map((p) => exported[p] && isFallback(p));
  let status: CertifiedStatus = 'verified';
  let rejected: Record<string, unknown> | null = null;
  if (!exported.every(Boolean)) status = 'export-failed';
  else {
    let attempt: PairCertificate | null = null,
      error: string | null = null;
    try {
      attempt = certifyBoth(files);
    } catch (e) {
      error = String((e as Error).message ?? e);
    }
    if (exportMs > exportCapMs) status = 'timeout';
    else if (fallback.some(Boolean)) status = 'fallback';
    else if (!attempt) status = 'certificate-error';
    else if (!attempt.certified)
      status =
        !attempt.first.solvedOK || !attempt.second.solvedOK
          ? 'unsolved'
          : !attempt.first.verified
            ? 'rejected'
            : !attempt.second.verified
              ? 'second-evaluator-rejected'
              : 'evaluators-disagree';
    if (status !== 'verified')
      rejected = attempt
        ? {
            ratio: attempt.first.ratio,
            exploitability: attempt.first.exploitability,
            increase: attempt.first.increase,
            verified: attempt.first.verified,
            secondVerified: attempt.second.verified,
            failed: attempt.failed,
            agreement: attempt.agreement,
          }
        : { error };
  }
  // Anything but a certificate from both evaluators ships the full policies.
  if (status !== 'verified')
    for (const p of [0, 1] as const) copyFileSync(files.full[p], files.book[p]);
  // What ships is certified again from disk, by both evaluators.
  t = performance.now();
  const final = certifyBoth(files);
  const certifyMs = performance.now() - t;
  if (status === 'verified' && !final.certified)
    throw new Error('Certificate changed between reads.');
  if (!final.first.solvedOK || !final.second.solvedOK) status = 'unsolved';
  if (status !== 'verified' && final.ratio !== 1)
    throw new Error('A pair that is not certified must ship the full policies.');
  const result = {
    format: 'riffle-certified-export-1' as const,
    method: 'smallest' as const,
    status,
    reason: statusText[status],
    // Anything but a certificate from both evaluators counts as 1x.
    countedRatio: status === 'verified' ? final.ratio : 1,
    backend: riverBackend(),
    hands: game.alive.map((a) => a.filter(Boolean).length),
    decisions: game.own.map((d) => d.length),
    solve: { ms: solveMs, iterations: sol.iterations, targetFraction: certifiedTarget },
    exportMs,
    certifyMs,
    fallback,
    certificate: final.first,
    second: final.second,
    agreement: final.agreement,
    rejected,
    seats: notes,
  };
  writeFileSync(join(dir, 'certificate.json'), JSON.stringify(result));
  return result;
}

/**
 * Score the five files of `dir` with both evaluators. `exit` is 0 when the
 * pair is certified, 1 when a limit fails and 2 when a file is refused.
 */
export function checkCertified(
  dir: string,
): { exit: 0 | 1; pair: PairCertificate } | { exit: 2; refused: string } {
  try {
    const pair = certifyBoth(certifiedFiles(dir));
    return { exit: pair.certified ? 0 : 1, pair };
  } catch (error) {
    return { exit: 2, refused: String((error as Error).message ?? error) };
  }
}

const amount = (v: number) => v.toFixed(4);
const percent = (v: number) => Math.round(v * 100) + '%';
/** One stored row as words, most frequent action first. Actions played less
 * than 0.5% of the time are left out; the file holds the exact weights. */
function mixText(actions: readonly string[], probabilities: readonly number[]) {
  return actions
    .map((name, a) => ({ name, p: probabilities[a] }))
    .filter((x) => x.p >= 0.005)
    .sort((a, b) => b.p - a.p)
    .map((x) => `${x.name} ${percent(x.p)}`)
    .join(', ');
}
const lineText = (line: readonly string[]) =>
  line.length ? 'after ' + line.join(' > ') : 'first to act';
/** A full policy written in the playbook schema: nothing was simplified. */
const isFullPolicy = (book: Playbook) =>
  book.denominator === 0 && book.rules.every((r) => r.hands.length === 1);

type Rejected = {
  rules: number;
  bytes: number;
  change: string;
  valueLoss: number;
  floorDrop: number;
  allowedDrop: number;
  failed: string[];
  groups: string[][] | null;
  counterstrategy: { line: string[]; from: string; to: string; hands: number; examples: string[] }[];
  worstHands: { hand: string; chips: number }[];
};

/**
 * A short account, for a player, of the files in `dir`: what the pair costs
 * when the opponent adapts, then each seat's rules. Every number is computed
 * here from the five files. Only the note on the next shorter plan comes from
 * certificate.json, and it is left out when that file is missing or was
 * written for different files. `all` lists every hand of every rule.
 */
export function explainCertified(dir: string, options: { all?: boolean } = {}) {
  const files = certifiedFiles(dir);
  const pair = certifyBoth(files);
  const c = pair.first;
  const pot = c.pot;
  const gameJson = readCanonical(readFileSync(files.game), 'The game file') as GameFile;
  const spot = spotOf(gameJson);
  const books = files.book.map(
    (f, p) => readCanonical(readFileSync(f), 'Seat ' + p + ' playbook') as Playbook,
  );
  const full = books.some(isFullPolicy);
  let record: { certificate?: { sha256?: unknown }; seats?: { rejected?: Rejected | null }[]; status?: string; reason?: string } | null =
    null;
  try {
    record = JSON.parse(readFileSync(join(dir, 'certificate.json'), 'utf8'));
  } catch {
    record = null;
  }
  // Notes of the search apply only to the files they were written for.
  const sameFiles =
    record !== null && JSON.stringify(record.certificate?.sha256) === JSON.stringify(c.sha256);
  const per100 = (v: number) => ((v / pot) * 100).toFixed(4);
  const out: string[] = [];
  const say = (...lines: string[]) => out.push(...lines);
  say(
    `Board ${gameJson.board.join(' ')}. Pot ${pot}, stack ${spot.stack}. All amounts are chips.`,
    'Seat 0 acts first (out of position). Seat 1 acts second. Actions played less than 0.5% of the',
    'time are not listed; the files hold the exact weights.',
    '',
    'What the rules cost',
    `  Full strategy, one row per hand: an opponent who adapts perfectly gains at most ${per100(c.baseExploitability)} per 100 of pot.`,
  );
  if (full)
    say(
      '  These files hold the full strategy for both seats, not a shorter playbook (1.00x).',
      sameFiles && record?.status && record.status !== 'verified'
        ? `  The export was not certified: ${record.reason ?? record.status}.`
        : '  Nothing was simplified, so there are no rules to list.',
    );
  else
    say(
      `  These playbooks, ${c.seats[0].rules} and ${c.seats[1].rules} rules: at most ${per100(c.exploitability)} per 100 of pot.`,
      `  The rise is ${per100(c.increase)} per 100 of pot. The limit is ${(limits.absolute * 100).toFixed(4)}.`,
      `  Size: ${c.bytes} bytes for both seats against ${c.fullBytes} for the full strategy (${c.ratio.toFixed(2)}x).`,
    );
  say(
    `  Recomputed from the files by two evaluators: ${pair.certified ? 'certified' : 'NOT certified (' + pair.failed.join('; ') + ')'}` +
      ` (largest difference between them ${pair.agreement.worstDifferenceOfPot.toExponential(1)} of pot).`,
  );
  if (full) return out.join('\n') + '\n';
  for (const p of [0, 1] as const) {
    const book = books[p],
      s = c.seats[p];
    const hands = book.rules.reduce((n, r) => n + r.hands.length, 0);
    say(
      '',
      `Seat ${p}: ${book.rules.length} rules for ${hands} hands`,
      `  Against the solved opponent it earns ${amount(s.value)} of the pot (full strategy ${amount(s.baseValue)}).`,
      `  Against an opponent who adapts perfectly it earns ${amount(s.floor)} (full strategy ${amount(s.baseFloor)}):`,
      `  ${amount(s.floorDrop)} less, and the allowance is ${amount(limits.absolute * pot)}.`,
    );
    const lines = new Map(book.decisions.map((d, k) => [JSON.stringify(d.line), k]));
    book.rules.forEach((rule, index) => {
      const rows = rule.rows.map((row) => decodeRow(row, book.denominator));
      const shown = options.all ? rule.hands : rule.hands.slice(0, 12);
      const more = rule.hands.length - shown.length;
      say(
        `  Rule ${index + 1}, ${rule.hands.length} ${rule.hands.length === 1 ? 'hand' : 'hands'}: ${shown.join(' ')}` +
          (more ? ` (+${more} more in book${p}.json)` : ''),
      );
      let hidden = 0;
      book.decisions.forEach((d, k) => {
        // How often this rule's own earlier choices lead to this decision.
        let reach = 1;
        d.line.forEach((action, i) => {
          const earlier = lines.get(JSON.stringify(d.line.slice(0, i)));
          if (earlier === undefined) return;
          reach *= rows[earlier][book.decisions[earlier].actions.indexOf(action)];
        });
        if (reach < 0.005) hidden++;
        else say(`    ${lineText(d.line)}: ${mixText(d.actions, rows[k])}`);
      });
      if (hidden)
        say(
          `    (${hidden} ${hidden === 1 ? 'decision' : 'decisions'} this rule reaches less than 0.5% of the time not shown)`,
        );
    });
    const x = sameFiles ? record?.seats?.[p]?.rejected : undefined;
    if (!x) continue;
    say(
      `  Why not fewer rules: the next shorter plan (${x.rules} rules, ${x.change}) was rejected.`,
      `    Against the solved opponent it gives up ${amount(x.valueLoss)}. Against an opponent who adapts it gives up ${amount(x.floorDrop)};`,
      `    the allowance is ${amount(x.allowedDrop)}. Failed: ${x.failed.join(', ')}.`,
    );
    if (x.groups) {
      const show = (list: string[]) =>
        list.slice(0, 8).join(' ') + (list.length > 8 ? ` (+${list.length - 8} more)` : '');
      say(
        `    It would give one shared plan to ${show(x.groups[0])}`,
        `    and to ${show(x.groups[1])}.`,
      );
    }
    for (const m of x.counterstrategy.slice(0, 2))
      say(
        `    The reply that punishes it: ${lineText(m.line)}, ${m.hands} hands switch from ${m.from} to ${m.to} (${m.examples.join(' ')}).`,
      );
  }
  return out.join('\n') + '\n';
}

/** The next two commands for this installation: the Node package carries the
 * Python checker as a file, the wheel as a module. */
function nextCommands(dir: string) {
  const script = new URL('../../verify/verify.py', import.meta.url);
  return existsSync(script)
    ? [`riffle-engine --explain ${dir}`, `python3 ${fileURLToPath(script)} ${dir}`]
    : [`python3 -m riffle_engine --explain ${dir}`, `python3 -m riffle_engine.verify ${dir}`];
}

/** The --certify, --check and --explain commands. Returns the exit code. */
export function certifiedCommand(
  mode: 'certify' | 'check' | 'explain',
  args: string[],
  example: () => unknown,
  print: (text: string) => void = console.log,
): number {
  const flag = (name: string) => {
    const at = args.indexOf(name);
    if (at >= 0) args.splice(at, 1);
    return at >= 0;
  };
  const json = flag('--json');
  const all = flag('--all');
  let out: string | undefined;
  const at = args.indexOf('--out');
  if (at >= 0) {
    out = args[at + 1];
    args.splice(at, 2);
  }
  if (args.length > 1 || (args[0]?.startsWith('--') ?? false))
    throw new Error('Invalid arguments. Try --help.');
  if (mode !== 'certify') {
    const dir = args[0];
    if (!dir || out !== undefined) throw new Error('Use --' + mode + ' <folder>.');
    if (mode === 'explain') {
      print(explainCertified(dir, { all }).trimEnd());
      return 0;
    }
    const checked = checkCertified(dir);
    if (json)
      print(
        JSON.stringify(
          checked.exit === 2 ? { certified: false, refused: checked.refused } : checked.pair,
        ),
      );
    else if (checked.exit === 2) print('REFUSED: ' + checked.refused);
    else {
      const { pair } = checked;
      const c = pair.first;
      const per100 = (v: number) => ((v / c.pot) * 100).toFixed(4);
      print(
        (pair.certified ? 'CERTIFIED' : 'NOT CERTIFIED: ' + pair.failed.join('; ')) +
          ` | ${c.bytes} bytes against ${c.fullBytes} (${c.ratio.toFixed(2)}x)` +
          ` | exploitability per 100 of pot ${per100(c.baseExploitability)} -> ${per100(c.exploitability)}` +
          ` | evaluators differ by ${pair.agreement.worstDifferenceOfPot.toExponential(1)} of pot`,
      );
    }
    return checked.exit;
  }
  if (!out || out.startsWith('--')) throw new Error('Use --certify [spot.json] --out <folder>.');
  const config = args.length
    ? JSON.parse(readFileSync(args[0] === '-' ? 0 : args[0], 'utf8'))
    : example();
  const r = exportCertified(config, out);
  if (json) print(JSON.stringify(r));
  else {
    const c = r.certificate;
    const per100 = (v: number) => ((v / c.pot) * 100).toFixed(4);
    const seconds = (ms: number) => (ms / 1000).toFixed(1) + ' s';
    const late = r.seats.filter((n) => n.deadlineHit).map((n) => n.seat);
    print(
      [
        r.status === 'verified'
          ? `Certified: two playbooks, ${c.seats[0].rules} and ${c.seats[1].rules} rules, ${c.bytes} bytes against ${c.fullBytes} (${c.ratio.toFixed(2)}x).`
          : `NOT CERTIFIED: ${r.reason}. The full strategy was written for both seats (1.00x).`,
        `Exploitability per 100 of pot: full strategy ${per100(c.baseExploitability)}, these files ${per100(c.exploitability)} (rise ${per100(c.increase)}, limit ${(limits.absolute * 100).toFixed(4)}).`,
        `Solve ${seconds(r.solve.ms)} (${r.solve.iterations} iterations, ${r.backend}), search ${seconds(r.exportMs)}, certificate ${seconds(r.certifyMs)}.`,
        ...(late.length
          ? [
              `The search deadline was reached for seat ${late.join(' and ')}; a rerun on a quieter machine can give a smaller file.`,
            ]
          : []),
        `Files: ${out}/{${certifiedNames.join(',')}}.json and certificate.json`,
        `Rules in words:    ${nextCommands(out)[0]}`,
        `Independent check: ${nextCommands(out)[1]}`,
      ].join('\n'),
    );
  }
  return r.status === 'verified' ? 0 : 1;
}
