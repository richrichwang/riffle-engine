// Run a river panel through one export method, one game per child process.
//   node --import tsx scripts/playbook-panel.mjs <panel.json> <out dir> <current|smallest> [solve target fraction] [--only a,b]
//   node --import tsx scripts/playbook-panel.mjs --summary <out dir or results.ndjson>
// Finished games are skipped, so the same command resumes an interrupted run.
// A child that exceeds the hard limit is recorded as a timeout and counts as 1x.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const median = (list) => {
  const s = list.slice().sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
export function summarize(all) {
  // A game whose child crashed or ran past the hard limit has no certificate.
  // It still counts, at 1x, in every acceptance number.
  const ratios = all.map((r) => r.countedRatio);
  const results = all.filter((r) => r.certificate);
  const verified = results.filter((r) => r.status === 'verified');
  const holds = (r) =>
    r.certificate.verified &&
    r.certificate.solvedOK &&
    r.certificate.pairOK &&
    r.certificate.seats.every((s) => s.valueOK && s.floorOK && s.absoluteOK);
  const by = {};
  for (const r of all) by[r.status] = (by[r.status] ?? 0) + 1;
  return {
    games: all.length,
    status: by,
    withoutCertificate: all.length - results.length,
    twoVerifiedAtFiveTimes: verified.filter((r) => r.countedRatio >= 5).length,
    twoVerifiedAtTenTimes: verified.filter((r) => r.countedRatio >= 10).length,
    medianRatioAllGames: median(ratios),
    minRatio: Math.min(...ratios),
    maxRatio: Math.max(...ratios),
    aggregateRatio:
      results.reduce((s, r) => s + r.certificate.fullBytes, 0) /
      results.reduce((s, r) => s + r.certificate.bytes, 0),
    everyCertifiedHoldsAllRules: verified.every(holds),
    secondEvaluator: {
      checked: results.filter((r) => r.plain).length,
      agree: results.filter((r) => r.plain?.agrees).length,
      worstDifferenceOfPot: Math.max(0, ...results.map((r) => r.plain?.worstDifferenceOfPot ?? 0)),
    },
    meanExploitabilityPercentOfPot: {
      full: results.reduce((s, r) => s + r.certificate.baseExploitability / r.certificate.pot, 0) / results.length * 100,
      shipped: results.reduce((s, r) => s + r.certificate.exploitability / r.certificate.pot, 0) / results.length * 100,
    },
    worstIncreasePercentOfPotAmongCertified: Math.max(
      0,
      ...verified.map((r) => (r.certificate.increase / r.certificate.pot) * 100),
    ),
    worstSeatDropPercentOfPotAmongCertified: Math.max(
      0,
      ...verified.flatMap((r) => r.certificate.seats.map((s) => (s.floorDrop / r.certificate.pot) * 100)),
    ),
    rulesPerSeat: {
      median: median(results.flatMap((r) => r.certificate.seats.map((s) => s.rules))),
      max: Math.max(...results.flatMap((r) => r.certificate.seats.map((s) => s.rules))),
    },
    labels: results.flatMap((r) => r.seats.map((s) => s.label ?? 'n/a')).reduce((o, k) => ({ ...o, [k]: (o[k] ?? 0) + 1 }), {}),
    bytesOverSchemaLowerBound: results.every((r) => r.seats.every((s) => s.lowerBoundBytes))
      ? {
          aggregate:
            results.reduce((t, r) => t + r.certificate.bytes, 0) /
            results.reduce((t, r) => t + r.seats.reduce((u, s) => u + s.lowerBoundBytes, 0), 0),
          worstGame: Math.max(...results.map((r) => r.certificate.bytes / r.seats.reduce((u, s) => u + s.lowerBoundBytes, 0))),
        }
      : null,
    medianGzipRatio: median(all.map((r) => (r.status === 'verified' ? r.certificate.gzipRatio : 1))),
    medianPackedBinaryRatio: results.every((r) => r.packed) ? median(all.map((r) => (r.status === 'verified' ? r.packed.ratio : 1))) : null,
    decoder: results.every((r) => r.decoder)
      ? {
          maxParseAndValidateMs: Math.max(...results.flatMap((r) => r.decoder.map((d) => d.parseAndValidateMs))),
          maxLookupMicroseconds: Math.max(...results.flatMap((r) => r.decoder.map((d) => d.lookupMicroseconds))),
        }
      : null,
    exportMs: { median: median(results.map((r) => r.exportMs)), max: Math.max(...results.map((r) => r.exportMs)) },
    belowFiveTimes: all.filter((r) => r.countedRatio < 5).map((r) => r.id + ' ' + r.status + ' x' + r.countedRatio.toFixed(2)),
  };
}
const load = (out) =>
  readFileSync(out.endsWith('.ndjson') ? out : join(out, 'results.ndjson'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
if (args[0] === '--summary') console.log(JSON.stringify(summarize(load(args[1])), null, 1));
else {
  const [panelFile, out, method = 'smallest', fraction = '0.0004'] = args;
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
  const panel = JSON.parse(readFileSync(panelFile, 'utf8'));
  if (panel.name === 'final' && process.env.RIFFLE_OPEN_FINAL !== 'once')
    throw new Error('The final panel is sealed. It is opened once, by the campaign lead.');
  mkdirSync(out, { recursive: true });
  const hardLimitMs = Number(process.env.RIFFLE_HARD_MS ?? 0) || 300_000;
  const results = [];
  for (const g of panel.games) {
    if (only && !only.some((s) => g.id.includes(s))) continue;
    const file = join(out, g.id, 'result.json');
    if (!existsSync(file)) {
      const child = spawnSync(
        process.execPath,
        ['--import', 'tsx', new URL('./playbook-game.mjs', import.meta.url).pathname, panelFile, g.id, out, method, fraction],
        { encoding: 'utf8', timeout: hardLimitMs },
      );
      process.stdout.write(child.stdout ?? '');
      if (child.status !== 0) {
        const reason = child.error?.message ?? child.stderr?.split('\n').slice(0, 6).join(' / ') ?? 'unknown';
        console.log(g.id + ' | child failed: ' + reason);
        // Recorded, so the game stays in the count at 1x and is not retried
        // until it passes. Delete the file to run the game again.
        mkdirSync(join(out, g.id), { recursive: true });
        const timedOut = child.error?.code === 'ETIMEDOUT' || child.signal === 'SIGTERM';
        writeFileSync(
          file,
          JSON.stringify({ id: g.id, category: g.category, design: g.design, method, status: timedOut ? 'timeout' : 'crashed', countedRatio: 1, reason }),
        );
      }
    }
    results.push(JSON.parse(readFileSync(file, 'utf8')));
  }
  if (!only) writeFileSync(join(out, 'results.ndjson'), results.map((r) => JSON.stringify(r)).join('\n') + '\n');
  if (results.length) console.log(JSON.stringify(summarize(results), null, 1));
}
