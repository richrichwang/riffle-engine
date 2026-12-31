// node --import tsx scripts/river-panel-old.mjs > research/solver/riverPanel-old.json
// Collect every river board the repository already used, as suit-canonical keys,
// so that new panels can exclude them. Three sources:
//   1. five-card boards written as text in any tracked text file,
//   2. "board":[five card ids] in JSON records,
//   3. the first 64 boards of the shared linear-congruential draw in
//      scripts/panel.mjs for every 5 to 10 digit integer literal on a line of
//      scripts/*.mjs that mentions a seed or calls panel() (a superset of the
//      literal seeds; seeds passed on a command line leave their boards in
//      the recorded results, which source 1 reads).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { boardsInText, canonicalBoard } from '../research/solver/riverPanel.ts';

const root = new URL('..', import.meta.url).pathname;
const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
  .trim()
  .split('\n')
  .filter((f) => /\.(ts|mjs|js|py|md|json|ndjson|csv|txt|html|sh|yml|cpp|hpp|log|diff|svg)$/.test(f))
  // The panel generator's own outputs are not prior fixtures.
  .filter((f) => !/riverPanel|river-panel|protect22/.test(f));
const keys = new Set();
const counts = { text: 0, ids: 0, seeded: 0 };
const seeds = new Set();
for (const f of files) {
  const text = readFileSync(root + f, 'utf8');
  for (const b of boardsInText(text)) {
    keys.add(canonicalBoard(b));
    counts.text++;
  }
  for (const m of text.matchAll(/"board":\s*\[(\d+(?:,\s*\d+){4})\]/g)) {
    const b = m[1].split(',').map(Number);
    if (b.every((c) => c >= 0 && c < 52) && new Set(b).size === 5) {
      keys.add(canonicalBoard(b));
      counts.ids++;
    }
  }
  if (/^scripts\/.*\.mjs$/.test(f))
    for (const line of text.split('\n'))
      if (/seed|panel\(/i.test(line))
        for (const m of line.matchAll(/(?<![\w.])\d{5,10}(?![\w.])/g)) seeds.add(Number(m[0]));
}
for (let seed of [...seeds].sort((a, b) => a - b)) {
  if (seed > 0xffffffff) continue;
  for (let j = 0; j < 64; j++) {
    const deck = Array.from({ length: 52 }, (_, i) => i),
      cards = [];
    for (let k = 0; k < 5; k++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      cards.push(deck.splice(Math.floor((seed / 2 ** 32) * deck.length), 1)[0]);
    }
    keys.add(canonicalBoard(cards));
    counts.seeded++;
  }
}
console.log(
  JSON.stringify({
    format: 'riffle-river-old-boards-1',
    base: '62b1839e398a1b43d7916773deb34f70bbf9fac4',
    files: files.length,
    seeds: seeds.size,
    found: counts,
    boards: [...keys].sort(),
  }),
);
