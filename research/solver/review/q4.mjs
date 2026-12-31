// Q4: is the baseline byte count honest? Structural look at full*.json and book*.json.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const runs = process.argv[2];
let tot = { full: 0, book: 0, fullDigits: 0, fullRounded6: 0, fullRounded17: 0, nonCanon: 0, extraKeys: 0, values: 0, tiny: 0, len: {} };
const keys = 'format,board,seat,pot,stack,denominator,decisions,rules';
const perGame = [];
for (const id of readdirSync(runs).filter((d) => d.startsWith('dev-')).sort()) {
  let g = { id, full: 0, book: 0, r6: 0, r3: 0 };
  for (const p of [0, 1]) {
    const raw = readFileSync(join(runs, id, `full${p}.json`), 'utf8');
    const book = readFileSync(join(runs, id, `book${p}.json`), 'utf8');
    const o = JSON.parse(raw), b = JSON.parse(book);
    if (JSON.stringify(o) !== raw || JSON.stringify(b) !== book) tot.nonCanon++;
    if (Object.keys(o).join() !== keys || Object.keys(b).join() !== keys) tot.extraKeys++;
    if (o.rules.some((r) => Object.keys(r).join() !== 'hands,rows') || b.rules.some((r) => Object.keys(r).join() !== 'hands,rows')) tot.extraKeys++;
    if (JSON.stringify(o.decisions) !== JSON.stringify(b.decisions)) tot.extraKeys++;
    g.full += Buffer.byteLength(raw); g.book += Buffer.byteLength(book);
    for (const r of o.rules) for (const row of r.rows) for (const v of row) {
      tot.values++;
      const s = JSON.stringify(v);
      tot.fullDigits += s.length;
      tot.len[s.length] = (tot.len[s.length] ?? 0) + 1;
      if (v !== 0 && v < 1e-6) tot.tiny++;
      if (Number(s) !== v) throw new Error('not round trip');
    }
    const r6 = { ...o, rules: o.rules.map((r) => ({ hands: r.hands, rows: r.rows.map((row) => row.map((v) => Number(v.toFixed(6)))) })) };
    const r3 = { ...o, rules: o.rules.map((r) => ({ hands: r.hands, rows: r.rows.map((row) => row.map((v) => Number(v.toFixed(3)))) })) };
    g.r6 += JSON.stringify(r6).length; g.r3 += JSON.stringify(r3).length;
  }
  tot.full += g.full; tot.book += g.book;
  perGame.push(g);
}
const med = (a) => { a = a.slice().sort((x, y) => x - y); return a.length % 2 ? a[a.length >> 1] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2; };
console.log(JSON.stringify({
  games: perGame.length, nonCanonicalFiles: tot.nonCanon, schemaDifferences: tot.extraKeys,
  fullBytes: tot.full, bookBytes: tot.book, aggregate: tot.full / tot.book,
  medianRatio: med(perGame.map((g) => g.full / g.book)), minRatio: Math.min(...perGame.map((g) => g.full / g.book)),
  shareOfBaselineBytesThatAreNumberText: tot.fullDigits / tot.full, meanCharsPerNumber: tot.fullDigits / tot.values,
  numbersBelow1e6NonZero: tot.tiny / tot.values,
  numberLengthHistogram: tot.len,
  ifBaselineRoundedTo6Decimals: { median: med(perGame.map((g) => g.r6 / g.book)), min: Math.min(...perGame.map((g) => g.r6 / g.book)), atLeast5: perGame.filter((g) => g.r6 / g.book >= 5).length },
  ifBaselineRoundedTo3Decimals: { median: med(perGame.map((g) => g.r3 / g.book)), min: Math.min(...perGame.map((g) => g.r3 / g.book)), atLeast5: perGame.filter((g) => g.r3 / g.book >= 5).length },
}, null, 1));
