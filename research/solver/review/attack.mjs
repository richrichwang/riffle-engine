// Attempts to make the certificate say something false. Uses the worker's certify()
// on hand-edited copies of a regenerated development game.
//   node --import tsx attack.mjs <wt> <source game dir> <scratch dir>
import { cpSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const [wt, src, scratch] = process.argv.slice(2);
const { certify } = await import(join(wt, 'research/solver/certify.ts'));
const { certifyPlain } = await import(join(wt, 'research/solver/certifyPlain.ts'));
const names = ['game', 'full0', 'full1', 'book0', 'book1'];
function fresh(tag) {
  const dir = join(scratch, tag);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const n of names) cpSync(join(src, n + '.json'), join(dir, n + '.json'));
  return dir;
}
const files = (dir) => ({ game: join(dir, 'game.json'), full: [join(dir, 'full0.json'), join(dir, 'full1.json')], book: [join(dir, 'book0.json'), join(dir, 'book1.json')] });
const read = (dir, n) => readFileSync(join(dir, n + '.json'), 'utf8');
const write = (dir, n, text) => writeFileSync(join(dir, n + '.json'), text);
const brief = (c) => ({ verified: c.verified, ratio: +c.ratio.toFixed(3), drop: c.seats.map((s) => s.floorDrop / c.pot), value: c.seats.map((s) => s.value), floor: c.seats.map((s) => s.floor) });
const attempt = (tag, edit) => {
  const dir = fresh(tag);
  let out;
  try {
    edit(dir);
    out = brief(certify(files(dir)));
  } catch (e) {
    out = { rejected: String(e.message) };
  }
  console.log(tag.padEnd(34), JSON.stringify(out));
  return out;
};
const base = attempt('00-untouched', () => {});

// --- size ratio: baseline inflation that the certificate does not notice
attempt('01-baseline-whitespace', (d) => { for (const p of [0, 1]) write(d, 'full' + p, JSON.stringify(JSON.parse(read(d, 'full' + p)), null, 8)); });
attempt('02-baseline-extra-field', (d) => { for (const p of [0, 1]) { const o = JSON.parse(read(d, 'full' + p)); o.comment = 'x'.repeat(2_000_000); write(d, 'full' + p, JSON.stringify(o)); } });
attempt('03-baseline-trailing-zeros', (d) => { for (const p of [0, 1]) write(d, 'full' + p, read(d, 'full' + p).replace(/(\d\.\d+)(?=[,\]])/g, '$1' + '0'.repeat(40))); });
attempt('04-baseline-extra-rule-field', (d) => { for (const p of [0, 1]) { const o = JSON.parse(read(d, 'full' + p)); for (const r of o.rules) r.note = 'padding padding padding padding padding padding'; write(d, 'full' + p, JSON.stringify(o)); } });
// --- same for the export: deflation is not possible by dropping fields
attempt('05-book-without-decisions', (d) => { const o = JSON.parse(read(d, 'book0')); delete o.decisions; write(d, 'book0', JSON.stringify(o)); });
attempt('06-book-missing-hand', (d) => { const o = JSON.parse(read(d, 'book0')); o.rules[0].hands.pop(); write(d, 'book0', JSON.stringify(o)); });
attempt('07-book-hand-twice', (d) => { const o = JSON.parse(read(d, 'book0')); o.rules[1 % o.rules.length].hands.push(o.rules[0].hands[0]); write(d, 'book0', JSON.stringify(o)); });
attempt('08-book-hand-cards-swapped', (d) => { const o = JSON.parse(read(d, 'book0')); const h = o.rules[0].hands[0]; o.rules[0].hands[0] = h.slice(2) + h.slice(0, 2); write(d, 'book0', JSON.stringify(o)); });
attempt('09-book-rules-reordered', (d) => { const o = JSON.parse(read(d, 'book0')); o.rules.reverse(); for (const r of o.rules) r.hands.reverse(); write(d, 'book0', JSON.stringify(o)); });
attempt('10-book-decisions-reordered', (d) => { const o = JSON.parse(read(d, 'book0')); o.decisions.reverse(); for (const r of o.rules) r.rows.reverse(); write(d, 'book0', JSON.stringify(o)); });
attempt('11-book-row-sum-off-by-one', (d) => { const o = JSON.parse(read(d, 'book0')); if (!o.denominator) throw new Error('need integer book'); o.rules[0].rows[0][0] += 1; write(d, 'book0', JSON.stringify(o)); });
attempt('12-book-negative-weight', (d) => { const o = JSON.parse(read(d, 'book0')); const r = o.rules[0].rows[0]; r[0] += 1; r[1] -= 1; if (r[1] >= 0) { r[0] += r[1] + 1; r[1] = -1; } write(d, 'book0', JSON.stringify(o)); });
attempt('13-book-seat-swapped-slot', (d) => { const a = read(d, 'book0'); write(d, 'book0', read(d, 'book1')); write(d, 'book1', a); });
attempt('14-book-other-pot', (d) => { const o = JSON.parse(read(d, 'book0')); o.pot += 1; write(d, 'book0', JSON.stringify(o)); });
// --- parser differential: the last duplicate key wins in JSON.parse
attempt('15-book-duplicate-rules-key', (d) => {
  const o = JSON.parse(read(d, 'book0'));
  const bad = [{ hands: o.rules.flatMap((r) => r.hands), rows: o.decisions.map((x) => x.actions.map((_, a) => Number(a === 0))) }];
  const text = JSON.stringify(o);
  write(d, 'book0', text.replace('"rules":', '"rules":' + JSON.stringify(bad) + ',"rules":'));
});
// --- unrounded rows may miss one by up to 1e-12 and are scored as written
const scaled = (eps) => (d) => {
  for (const p of [0, 1]) {
    const o = JSON.parse(read(d, 'book' + p));
    const den = o.denominator || 1;
    o.denominator = 0;
    for (const r of o.rules) r.rows = r.rows.map((row) => row.map((v) => (v / den) * (1 + eps)));
    write(d, 'book' + p, JSON.stringify(o));
  }
};
const exact = attempt('16-book-as-decimals', scaled(0));
const up = attempt('17-rows-sum-1+9e-13', scaled(9e-13));
const down = attempt('18-rows-sum-1-9e-13', scaled(-9e-13));
attempt('19-rows-sum-1+2e-12', scaled(2e-12));
if (exact.value && down.value) console.log('  shift from rows summing to 1-9e-13, fraction of pot: value', down.value.map((v, i) => (v - exact.value[i]) / 80), 'floor', down.floor.map((v, i) => (v - exact.floor[i]) / 80));
// --- a clearly worse book must fail
attempt('20-book-always-first-action', (d) => { const o = JSON.parse(read(d, 'book0')); o.denominator = 1; o.rules = [{ hands: o.rules.flatMap((r) => r.hands), rows: o.decisions.map((x) => x.actions.map((_, a) => Number(a === 0))) }]; write(d, 'book0', JSON.stringify(o)); });
// --- game file edits
attempt('21-game-zero-weight-hand-added', (d) => { const g = JSON.parse(read(d, 'game')); const used = new Set(g.ranges[0].map((h) => h[0])); const deck = []; for (const r of '23456789TJQKA') for (const s of 'shdc') if (!g.board.includes(r + s)) deck.push(r + s); outer: for (const a of deck) for (const b of deck) if (a !== b && !used.has(a + b) && !used.has(b + a)) { g.ranges[0].push([a + b, 0]); break outer; } write(d, 'game', JSON.stringify(g)); });
attempt('22-game-smaller-menu', (d) => { const g = JSON.parse(read(d, 'game')); g.raiseSizes = []; g.maxRaises = 0; write(d, 'game', JSON.stringify(g)); });
attempt('23-game-lowercase-hands', (d) => { const g = JSON.parse(read(d, 'game')); g.ranges[0] = g.ranges[0].map(([h, w]) => [h.toLowerCase(), w]); write(d, 'game', JSON.stringify(g)); });
attempt('24-game-infinite-weight', (d) => { write(d, 'game', read(d, 'game').replace(/\["([2-9TJQKA][shdc]){2}",[0-9.]+\]/, (m) => m.replace(/,[0-9.]+\]/, ',1e999]'))); });
