// Generate the benchmark figure from the published clock records.
import { readFileSync, writeFileSync } from 'node:fs';
const rows = readFileSync('research/solver/flop11.ndjson', 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));
if (rows.length !== 6) throw new Error('Expected six benchmark rows');
const palette = ['#768496', '#086c5a', '#4054c1'];
const dark = '#18273a',
  muted = '#51637a',
  line = '#d6dfe7';
const rate = (m) => (1000 * m.iterations) / m.elapsedMs;
const fmt = (x) => (x > 0 ? '+' : '') + x.toFixed(5).replace('-', '−');
const board = (b) =>
  b.replaceAll('h', '♥').replaceAll('s', '♠').replaceAll('d', '♦').replaceAll('c', '♣');
let svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 986 554" width="986" height="554" font-family="DejaVu Sans,Arial,sans-serif" role="img"><title>Full flop solves by board</title><desc>Complete passes per second including setup and scoring. The table reports the paired edge in chips versus poker-flopsolve f32.</desc><rect width="986" height="554" rx="12" fill="#f9fbfc"/>';
const label = (x, y, s, size = 14, color = dark, weight = 400, anchor = 'start') => {
  svg +=
    '<text x="' +
    x +
    '" y="' +
    y +
    '" font-size="' +
    size +
    '" fill="' +
    color +
    '" font-weight="' +
    weight +
    '" text-anchor="' +
    anchor +
    '">' +
    s +
    '</text>';
};
const bar = (x, y, w, h, color) => {
  svg +=
    '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + color + '"/>';
};
label(26, 37, 'Full flop solves at matched time budgets', 24, dark, 700);
label(
  26,
  64,
  'One worker per engine  /  weighted ranges  /  2,352 physical runouts  /  100-chip pot',
  15,
  muted,
);
['Riffle 1.0', 'Riffle 1.1', 'poker-flopsolve 0.5.0  (f32)'].forEach((s, i) => {
  const x = [26, 170, 314][i];
  bar(x, 87, 18, 9, palette[i]);
  label(x + 26, 97, s, 14, dark, 600);
});
label(26, 140, 'FLOP', 12, muted, 700);
label(181, 140, 'COMPLETE PASSES PER SECOND', 12, muted, 700);
label(805, 118, 'CHIPS VS PEER', 12, muted, 700, 'middle');
label(754, 140, 'Riffle 1.0', 14, muted, 700, 'end');
label(930, 140, 'Riffle 1.1', 14, palette[1], 700, 'end');
const sx = 180,
  max =
    Math.ceil(Math.max(...rows.flatMap((r) => [r.current, r.peer, r.legacy].map(rate))) / 2) * 2,
  step = 414 / max;
for (let k = 0; k <= max; k += 2) {
  bar(sx + k * step, 152, 1, 336, line);
  label(sx + k * step, 508, String(k), 13, muted, 400, 'middle');
}
rows.forEach((r, i) => {
  const y = 152 + 56 * i;
  bar(26, y, 928, 1, line);
  label(26, y + 34, board(r.board), 18, dark, 700);
  [r.legacy, r.current, r.peer].forEach((m, j) =>
    bar(sx, y + 9 + j * 14, +(step * rate(m)).toFixed(2), 10, palette[j]),
  );
  label(754, y + 34, fmt(r.legacyVsPeer.edge), 17, muted, 400, 'end');
  label(
    930,
    y + 34,
    fmt(r.currentVsPeer.edge),
    17,
    r.currentVsPeer.edge < 0 ? '#9b4623' : palette[1],
    700,
    'end',
  );
});
bar(26, 488, 928, 1, line);
label(
  26,
  536,
  'Times include setup and final evaluation. Each score averages both seats. Positive favors Riffle.',
  14,
  muted,
);
writeFileSync('docs/flop-timing.svg', svg + '</svg>\n');
