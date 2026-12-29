// Render with Node.js alone. Rebuild after rerunning river12stress.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
const data = readFileSync(
  new URL('../research/solver/river12-stress.ndjson', import.meta.url),
  'utf8',
)
  .trim()
  .split('\n')
  .map(JSON.parse);
const ink = '#112d36',
  muted = '#496470',
  sea = '#00796b',
  rust = '#bd572b';
const svg = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="502" viewBox="0 0 1100 502" role="img" aria-labelledby="title desc">
<title id="title">Two river games in which Riffle lost ground during training</title>
<desc id="desc">On the paired board Riffle 1.2 drops from a positive edge at 368 updates to minus 7.47 basis points at 448, then approaches zero. The three-bet spot turns negative between 768 and 896 updates. Both opponents train equally long at each point.</desc>
<rect width="1100" height="502" fill="#f7faf8"/>
<g font-family="Arial,Helvetica,sans-serif">`,
];
const label = (x, y, s, z = 16, c = ink, w = 400, anchor = 'start') =>
  svg.push(
    `<text x="${x}" y="${y}" font-size="${z}" font-weight="${w}" fill="${c}" text-anchor="${anchor}">${s}</text>`,
  );
const line = (x1, y1, x2, y2, c, w = 1) =>
  svg.push(`<line x1="${x1}" x2="${x2}" y1="${y1}" y2="${y2}" stroke="${c}" stroke-width="${w}"/>`);
label(36, 46, 'When more iterations hurt', 30, ink, 700);
label(
  36,
  77,
  'Seat-swapped edge against poker-flopsolve f32, in basis points of the starting pot',
  18,
  muted,
);
for (const [j, color] of [rust, sea].entries()) {
  const x = 809 + j * 132;
  line(x, 39, x + 29, 39, color, 4);
  label(x + 37, 45, 'Riffle 1.' + (j + 1), 16, ink, 600);
}
const panels = [
  ['2c 2h 3s 7c 5s', 'BB vs BTN', [-8, -6, -4, -2, 0, 2], [368, 512, 640, 768, 1000]],
  [
    '6d Ks 8c 3s Td',
    '3-bet pot',
    [-1.5, -1, -0.5, 0, 0.5, 1, 1.5],
    [512, 768, 1000, 1280, 1536, 2048],
  ],
];
panels.forEach(([board, range, yTicks, xTicks], i) => {
  const left = 80 + 526 * i,
    width = 445;
  const x = (t) => left + (width * (t - xTicks[0])) / (xTicks.at(-1) - xTicks[0]);
  const y = (v) => 378 - (218 * (v - yTicks[0])) / (yTicks.at(-1) - yTicks[0]);
  const rows = data.filter((r) => r.board === board);
  label(left, 126, board, 23, ink, 700);
  label(left + width, 126, range, 18, muted, 500, 'end');
  for (const t of yTicks) {
    line(left, y(t), left + width, y(t), t ? '#d7e3df' : '#58737d', t ? 1 : 1.7);
    label(left - 13, y(t) + 5, (t > 0 ? '+' : '') + t, 15, muted, 400, 'end');
  }
  for (const t of xTicks) label(x(t), 407, t, 15, muted, 400, 'middle');
  for (const [j, color] of [rust, sea].entries()) {
    const points = rows.map((r) => [
      x(r.iterations).toFixed(2),
      y(100 * r.scores[j].vsF32).toFixed(2),
    ]);
    svg.push(
      `<polyline points="${points.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="3.2" stroke-linejoin="round"/>`,
    );
    for (const [a, b] of points)
      svg.push(
        `<circle cx="${a}" cy="${b}" r="4.7" fill="${color}" stroke="#fff" stroke-width="1.5"/>`,
      );
  }
  label(left + width / 2, 435, 'Iterations per solver', 16, muted, 500, 'middle');
});
label(
  36,
  479,
  'Different vertical scales. Points show full policy replays at selected checkpoints on two losing boards.',
  16,
  muted,
);
svg.push('</g></svg>');
writeFileSync(new URL('../docs/river12-stress.svg', import.meta.url), svg.join('\n') + '\n');
