// Run a river panel through one export method, one game per child process.
//   node --import tsx scripts/playbook-panel.mjs <panel.json> <out dir> <current|smallest> [solve target fraction] [--only a,b]
//   node --import tsx scripts/playbook-panel.mjs --summary <out dir or results.ndjson> <panel.json>
// Finished games are skipped, so the same command resumes an interrupted run.
// A child that crashes or exceeds the hard limit is recorded and counts as 1x.
//
// The summary is always taken against the panel file: it prints the
// denominator and throws if any game of the panel has no result. A run with
// --only prints its games and no summary.
//
// The sealed final panel is refused; see scripts/playbook-seal.mjs.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { guardPanel, readPanel } from './playbook-seal.mjs';
import { summarize } from './playbook-summary.mjs';

const args = process.argv.slice(2);
const expectedOf = ({ panel, sha256 }) => ({ name: panel.name, sha256, ids: panel.games.map((g) => g.id) });
const load = (out) =>
  readFileSync(out.endsWith('.ndjson') ? out : join(out, 'results.ndjson'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
if (args[0] === '--summary') {
  if (!args[2]) throw new Error('Give the panel file: --summary <out dir or results.ndjson> <panel.json>');
  // Reads game ids only. Nothing is solved, so the seal is not involved.
  console.log(JSON.stringify(summarize(load(args[1]), expectedOf(readPanel(args[2]))), null, 1));
} else {
  const [panelFile, out, method = 'smallest', fraction = '0.0004'] = args;
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
  const guarded = guardPanel(panelFile, out);
  const { panel } = guarded;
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
  if (only) console.log('Partial run of ' + results.length + ' of ' + panel.games.length + ' games (--only). No summary: the denominator is the whole panel.');
  else {
    // Throws before anything is written if a game of the panel has no result.
    const summary = summarize(results, expectedOf(guarded));
    writeFileSync(join(out, 'results.ndjson'), results.map((r) => JSON.stringify(r)).join('\n') + '\n');
    console.log(JSON.stringify(summary, null, 1));
  }
}
