// node scripts/river-study-report.mjs [path/to/river-study.ndjson]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = process.argv[2] ?? new URL('../research/solver/river-study.ndjson', import.meta.url);
const [params, ...rows] = readFileSync(source, 'utf8')
  .trim()
  .split('\n')
  .map((x) => JSON.parse(x));
const mean = (rows, f) => rows.reduce((s, r) => s + f(r), 0) / rows.length;
const fixed = (x) => Number(x.toFixed(6));
const output = [];
for (const [type, n, count] of [
  ['panel', 125, params.rounds],
  ['panel', 500, params.rounds],
  ['holdout', 500, params.holdoutRounds],
  ['stress', 500, 1],
]) {
  const games = rows.filter((x) => x.type === type && x.n === n);
  assert.equal(games.length, type === 'stress' ? 1 : params.templates.length * count);
  for (const x of games) {
    if (n === 500) {
      assert.ok(
        Math.abs(Object.values(x.attribution).reduce((a, b) => a + b, 0) - x.vs64.edgeBp) < 1e-8,
      );
      assert.ok(x.ablation.budget.gapBp - x.gapBp.riffle <= params.budgetBp + 1e-8);
    }
    for (const peer of ['32', '64']) {
      const { edge, ev } = x['vs' + peer];
      assert.ok(Math.abs(ev[0] + ev[1] - x.pot - 2 * edge) < 1e-7);
    }
  }
  const label = type + ' ' + n;
  const pairs = games.reduce((s, x) => s + x.deals, 0);
  for (const peer of ['32', '64']) {
    const field = 'f' + peer;
    const gapMean = fixed(mean(games, (x) => x.gapBp[field]));
    for (const variant of ['adaptive', ...Object.keys(games[0].ablation ?? {})]) {
      const gap = (x) => (variant === 'adaptive' ? x.gapBp.riffle : x.ablation[variant].gapBp);
      const edge = (x) =>
        variant === 'adaptive'
          ? x['vs' + peer].edgeBp
          : x.ablation[variant][peer === '64' ? 'edgeBp' : 'edge32Bp'];
      output.push({
        label,
        pairs,
        peer: field,
        variant,
        peerGap: gapMean,
        gap: fixed(mean(games, gap)),
        lowerGap: games.filter((x) => gap(x) < x.gapBp[field]).length,
        edge: fixed(mean(games, edge)),
        positive: games.filter((x) => edge(x) > 0).length,
        boards: games.length,
      });
    }
  }
}
console.table(output);
