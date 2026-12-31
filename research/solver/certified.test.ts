// The packaged playbook workflow: export, check and explain one river spot.
// The development panel is used for the comparison with the panel runner; the
// sealed final panel is never read here.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  certifiedCommand,
  certifiedFiles,
  certifiedNames,
  checkCertified,
  explainCertified,
  exportCertified,
  seatDeadlines,
} from './certified.js';
import { readCanonical } from './certify.js';
import type { Playbook } from './playbook.js';

const root = mkdtempSync(join(tmpdir(), 'riffle-certified-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
const here = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const example = () => JSON.parse(readFileSync(here('compress-example.json'), 'utf8'));
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const write = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value));
const copy = (name: string) => {
  const dir = join(root, name);
  cpSync(honest, dir, { recursive: true });
  return dir;
};

// One honest export of the example spot, written once.
const honest = join(root, 'example');
const record = exportCertified(example(), honest);

test('the example spot exports two certified playbooks and a record of the certificate', () => {
  assert.equal(record.status, 'verified');
  assert.equal(record.method, 'smallest');
  assert.equal(record.solve.targetFraction, 0.0004);
  assert.ok(record.countedRatio > 5);
  assert.equal(record.countedRatio, record.certificate.ratio);
  assert.deepEqual(record.fallback, [false, false]);
  assert.deepEqual(
    readdirSync(honest).sort(),
    [...certifiedNames.map((n) => n + '.json'), 'certificate.json'].sort(),
  );
  const files = certifiedFiles(honest);
  // Every file is canonical, and the record names the bytes on disk.
  for (const f of [files.game, ...files.full, ...files.book]) readCanonical(readFileSync(f), f);
  assert.deepEqual(record.certificate.sha256, {
    game: sha(files.game),
    full: files.full.map(sha),
    book: files.book.map(sha),
  });
  assert.deepEqual(read(join(honest, 'certificate.json')).certificate.sha256, record.certificate.sha256);
  const checked = checkCertified(honest);
  assert.equal(checked.exit, 0);
  assert.ok(checked.exit === 0 && checked.pair.certified);
  // An existing export is never overwritten.
  assert.throws(() => exportCertified(example(), honest), /not empty/);
});

test('the export writes the same bytes as the panel runner did on development games', () => {
  // The committed record of the frozen runner holds the SHA-256 of the five
  // files of every development game. Two small games are exported again here.
  const panel = read(here('riverPanel-dev.json'));
  assert.equal(panel.name, 'dev');
  const recorded = readFileSync(here('protected-dev-strict.ndjson'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  for (const id of ['dev-other-06', 'dev-flush-09']) {
    const g = panel.games.find((x: { id: string }) => x.id === id);
    const { board, pot, stack, oop, ip, betSizes, raiseSizes, maxRaises } = g;
    const out = exportCertified(
      { board, pot, stack, oop, ip, betSizes, raiseSizes, maxRaises },
      join(root, id),
      { seatMs: [20_000, 20_000] },
    );
    const row = recorded.find((x) => x.id === id);
    assert.equal(row.method, 'smallest');
    assert.deepEqual(out.seats.map((s) => s.deadlineHit), [false, false]);
    assert.equal(out.status, row.status);
    assert.deepEqual(out.certificate.sha256, row.shipped.sha256);
    assert.equal(out.countedRatio, row.countedRatio);
  }
});

test('a changed playbook fails the check and a padded or mismatched file is refused', () => {
  // Every rule of seat 0 always takes its first action: a valid file, a worse strategy.
  const worse = copy('worse');
  const book = read(join(worse, 'book0.json')) as Playbook;
  for (const rule of book.rules)
    rule.rows = rule.rows.map((row) => row.map((_, a) => (a ? 0 : book.denominator)));
  write(join(worse, 'book0.json'), book);
  const checked = checkCertified(worse);
  assert.equal(checked.exit, 1);
  assert.ok(checked.exit === 1 && !checked.pair.certified && !checked.pair.first.verified);
  // A pretty-printed baseline would inflate the ratio.
  const padded = copy('padded');
  writeFileSync(join(padded, 'full0.json'), JSON.stringify(read(join(padded, 'full0.json')), null, 1));
  const refused = checkCertified(padded);
  assert.equal(refused.exit, 2);
  assert.match(refused.exit === 2 ? refused.refused : '', /canonical/);
  // The same playbooks beside a different game.
  const other = copy('other');
  write(join(other, 'game.json'), { ...read(join(other, 'game.json')), pot: 101 });
  assert.equal(checkCertified(other).exit, 2);
  const missing = copy('missing');
  unlinkSync(join(missing, 'book1.json'));
  assert.equal(checkCertified(missing).exit, 2);
});

test('an export that is not certified ships the full policies and counts as 1x', () => {
  // No search time at all: the search hands back the full policy for each seat.
  const dir = join(root, 'no-time');
  const out = exportCertified(example(), dir, { seatMs: [0, 0] });
  assert.equal(out.status, 'fallback');
  assert.equal(out.countedRatio, 1);
  assert.equal(out.certificate.ratio, 1);
  const files = certifiedFiles(dir);
  for (const p of [0, 1]) assert.ok(readFileSync(files.book[p]).equals(readFileSync(files.full[p])));
  const text = explainCertified(dir);
  assert.match(text, /full strategy for both seats/);
  assert.match(text, /not certified: the search returned the full policy for a seat/);
  assert.doesNotMatch(text, /Rule 1/);
  // The command reports it with exit code 1, and says why.
  const lines: string[] = [];
  const before = process.env.RIFFLE_SEAT_MS;
  process.env.RIFFLE_SEAT_MS = '0';
  try {
    assert.equal(
      certifiedCommand('certify', ['--out', join(root, 'no-time-2')], example, (s) => lines.push(s)),
      1,
    );
  } finally {
    if (before === undefined) delete process.env.RIFFLE_SEAT_MS;
    else process.env.RIFFLE_SEAT_MS = before;
  }
  assert.match(lines[0], /^NOT CERTIFIED: the search returned the full policy for a seat/);
  // A later check of that folder certifies what it holds: full policies at 1.00x.
  lines.length = 0;
  assert.equal(certifiedCommand('check', [dir], example, (s) => lines.push(s)), 0);
  assert.match(lines[0], /^CERTIFIED .*\(1\.00x\)/);
});

test('the explanation states the cost and lists every rule from the files', () => {
  const text = explainCertified(honest);
  const c = record.certificate;
  const per100 = (v: number) => ((v / c.pot) * 100).toFixed(4);
  assert.ok(text.includes(`gains at most ${per100(c.baseExploitability)} per 100 of pot`));
  assert.ok(text.includes(`at most ${per100(c.exploitability)} per 100 of pot`));
  assert.ok(text.includes(`The rise is ${per100(c.increase)} per 100 of pot. The limit is 0.1000.`));
  assert.ok(text.includes(`(${c.ratio.toFixed(2)}x)`));
  assert.ok(text.includes('two evaluators: certified'));
  for (const p of [0, 1] as const) {
    const book = read(certifiedFiles(honest).book[p]) as Playbook;
    assert.ok(text.includes(`Seat ${p}: ${book.rules.length} rules for`));
    assert.ok(text.includes(`${c.seats[p].floorDrop.toFixed(4)} less, and the allowance is 0.1000.`));
    // Every hand of every rule appears when all hands are asked for.
    const all = explainCertified(honest, { all: true });
    for (const rule of book.rules) assert.ok(all.includes(rule.hands.join(' ')));
  }
  assert.equal(text.match(/^  Rule \d+,/gm)?.length, c.seats[0].rules + c.seats[1].rules);
  assert.match(text, /Why not fewer rules: the next shorter plan \(7 rules, merge two rules\) was rejected/);
  // Percentages of a listed row are those of the file.
  const first = (read(certifiedFiles(honest).book[0]) as Playbook).rules[0].rows[0];
  const top = Math.max(...first);
  assert.ok(text.includes(` ${Math.round((top / 1000) * 100)}%`));
  // Without the record the numbers are the same; only the search's note goes.
  const bare = copy('bare');
  unlinkSync(join(bare, 'certificate.json'));
  const plain = explainCertified(bare);
  assert.doesNotMatch(plain, /Why not fewer rules/);
  const kept: string[] = [];
  let skipping = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('  Why not fewer rules')) skipping = true;
    else if (line === '') skipping = false;
    if (!skipping) kept.push(line);
  }
  assert.equal(plain, kept.join('\n'));
  // A record written for other files is not quoted.
  const stale = copy('stale');
  const book = read(join(stale, 'book1.json')) as Playbook;
  book.rules.reverse();
  write(join(stale, 'book1.json'), book);
  assert.doesNotMatch(explainCertified(stale), /Why not fewer rules/);
  // A refused folder has no explanation.
  const padded = copy('padded-explain');
  writeFileSync(join(padded, 'book0.json'), readFileSync(join(padded, 'book0.json'), 'utf8') + '\n');
  assert.throws(() => explainCertified(padded), /canonical/);
});

test('the search deadline setting is read as one value or one per seat', () => {
  assert.deepEqual(seatDeadlines(undefined), [20_000, 20_000]);
  assert.deepEqual(seatDeadlines(''), [20_000, 20_000]);
  assert.deepEqual(seatDeadlines('5000'), [5000, 5000]);
  assert.deepEqual(seatDeadlines('5000,7000'), [5000, 7000]);
  assert.throws(() => seatDeadlines('1,2,3'), /RIFFLE_SEAT_MS/);
  assert.throws(() => seatDeadlines('soon'), /RIFFLE_SEAT_MS/);
});

test('the command line exports, checks and explains with the documented exit codes', () => {
  const at = (name: string) => join(root, name);
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, ['--import', 'tsx', here('cli.ts'), ...args], {
      encoding: 'utf8',
      cwd: here('../..'),
      env: { ...process.env, RIFFLE_SEAT_MS: '' },
    });
  const made = cli('--certify', '--out', at('cli-example'));
  assert.equal(made.status, 0, made.stderr);
  assert.match(made.stdout, /^Certified: two playbooks, \d+ and \d+ rules/);
  assert.match(made.stdout, /Independent check: python3 /);
  // The same spot gives the same five files.
  for (const name of certifiedNames)
    assert.ok(
      readFileSync(join(at('cli-example'), name + '.json')).equals(
        readFileSync(join(honest, name + '.json')),
      ),
    );
  assert.equal(cli('--certify', '--out', at('cli-example')).status, 1);
  assert.equal(cli('--certify').status, 1);
  const spot = join(root, 'spot.json');
  write(spot, { ...example(), board: 'Ks 7h 7d 4c 2s 2d' });
  assert.equal(cli('--certify', spot, '--out', at('cli-bad')).status, 1);
  assert.equal(existsSync(at('cli-bad')), false);
  const json = cli('--certify', '--out', at('cli-json'), '--json');
  assert.equal(JSON.parse(json.stdout).status, 'verified');
  assert.equal(cli('--check', at('cli-example')).status, 0);
  assert.equal(JSON.parse(cli('--check', at('cli-example'), '--json').stdout).certified, true);
  assert.equal(cli('--check', at('worse')).status, 1);
  const refused = cli('--check', at('padded'));
  assert.equal(refused.status, 2);
  assert.match(refused.stdout, /^REFUSED: /);
  assert.deepEqual(JSON.parse(cli('--check', at('padded'), '--json').stdout).certified, false);
  const explained = cli('--explain', at('cli-example'));
  assert.equal(explained.status, 0);
  assert.equal(explained.stdout, explainCertified(honest));
  assert.equal(cli('--explain', at('padded')).status, 1);
  assert.match(cli('--help').stdout, /--certify/);
});
