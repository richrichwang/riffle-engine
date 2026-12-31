// node --import tsx scripts/river-panel.mjs dev   [out.json]
// node --import tsx scripts/river-panel.mjs final [out.json]
// node --import tsx scripts/river-panel.mjs check <dev|final> file.json
//
// Writes a panel as JSON (stdout when no file is given) and prints structural
// statistics to stderr. `check` regenerates the panel and requires the file to
// match byte for byte, then repeats the structural validation. Nothing here
// solves, compresses or scores a game.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  generatePanel,
  validatePanel,
  canonicalBoard,
  panelSpot,
} from '../research/solver/riverPanel.ts';

export const seeds = { dev: 20261230, final: 61230221 };
export const sizes = { dev: 12, final: 25 };
const old = JSON.parse(
  readFileSync(new URL('../research/solver/riverPanel-old.json', import.meta.url), 'utf8'),
).boards;
export function build(kind) {
  const dev = generatePanel('dev', seeds.dev, sizes.dev, old);
  if (kind === 'dev') return { panel: dev, exclude: old };
  if (kind !== 'final') throw new Error('Use dev or final.');
  const exclude = [...old, ...dev.games.map((g) => canonicalBoard(panelSpot(g).board))];
  return { panel: generatePanel('final', seeds.final, sizes.final, exclude), exclude };
}
const text = (panel) => JSON.stringify(panel, null, 1) + '\n';
if (import.meta.main) {
  let [kind, file, extra] = process.argv.slice(2);
  const check = kind === 'check';
  if (check) [kind, file] = [file, extra];
  const { panel, exclude } = build(kind);
  const body = text(panel);
  if (check) {
    const onDisk = readFileSync(file, 'utf8');
    if (onDisk !== body) throw new Error('The file differs from the regenerated panel.');
    // Validate what is on disk, not what was just generated.
    const report = validatePanel(JSON.parse(onDisk), sizes[kind], exclude);
    console.log(
      JSON.stringify({ sha256: createHash('sha256').update(onDisk).digest('hex'), ...report }, null, 1),
    );
    if (!report.ok) process.exit(1);
  } else {
    const report = validatePanel(panel, sizes[kind], exclude);
    if (!report.ok) throw new Error('Invalid panel: ' + report.problems.join('; '));
    if (file) writeFileSync(file, body, { flag: 'wx' });
    else process.stdout.write(body);
    console.error(
      JSON.stringify({ sha256: createHash('sha256').update(body).digest('hex'), ...report }, null, 1),
    );
  }
}
