// The seal on the final panel.
//
// A panel is treated as the sealed panel when its file has the sealed SHA-256,
// when it carries the sealed name, or when any one of its boards is a board of
// the sealed panel. So a renamed, reformatted, reordered or partial copy is
// still refused.
//
// Opening needs all of these:
//   - RIFFLE_OPEN_FINAL=once in the environment;
//   - the file's SHA-256 equal to the hash recorded in this repository;
//   - a record beside the file (river-final-100.json -> river-final-100.sha256)
//     whose first word is that same hash;
//   - no earlier opening into a different output directory.
// The first opening writes <panel>.opened.json beside the panel. That file is
// what uses up "once": a later run is allowed only as a resume into the same
// output directory. Nothing here solves or scores a game.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cardId } from '../shared/analyzer.js';
import { canonicalBoard } from '../research/solver/riverPanel.ts';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const recordedSeal = JSON.parse(
  readFileSync(new URL('../research/solver/riverPanel-seal.json', import.meta.url), 'utf8'),
);

/** The panel as read, with the hash of its bytes. */
export function readPanel(panelFile) {
  const bytes = readFileSync(panelFile);
  const panel = JSON.parse(bytes.toString('utf8'));
  if (!Array.isArray(panel?.games) || !panel.games.length) throw new Error('Not a panel file.');
  const ids = panel.games.map((g) => g.id);
  if (new Set(ids).size !== ids.length || ids.some((id) => typeof id !== 'string' || !id))
    throw new Error('Panel game ids must be distinct strings.');
  return { panel, sha256: sha256(bytes) };
}
/** Why this panel counts as the sealed one. Empty when it does not. */
export function sealedBecause({ panel, sha256: hash }, seal = recordedSeal) {
  const why = [];
  if (hash === seal.sha256) why.push('its SHA-256 is the sealed hash');
  if (panel.name === seal.name) why.push('it is named "' + seal.name + '"');
  const boards = new Set(seal.boards);
  const shared = panel.games.filter((g) => {
    if (typeof g.board !== 'string') throw new Error('Panel game without a board.');
    return boards.has(sha256(canonicalBoard(g.board.trim().split(/\s+/).map(cardId))));
  }).length;
  if (shared) why.push(shared + ' of its boards are in the sealed panel');
  return why;
}
/**
 * Refuse a sealed panel unless it is opened properly. `child` is true for the
 * per-game process, which may only continue an opening made by the panel run.
 * Returns the panel, its hash, and whether it is the sealed panel.
 */
export function guardPanel(panelFile, out, { env = process.env, seal = recordedSeal, child = false } = {}) {
  const read = readPanel(panelFile);
  const why = sealedBecause(read, seal);
  if (!why.length) return { ...read, sealed: false };
  const refuse = (text) => {
    throw new Error('The final panel is sealed: ' + why.join('; ') + '. ' + text);
  };
  if (env.RIFFLE_OPEN_FINAL !== 'once') refuse('It is opened once, by the campaign lead.');
  if (read.sha256 !== seal.sha256)
    refuse('This file is not the sealed file itself (SHA-256 ' + read.sha256 + '), so it cannot be opened.');
  const stem = panelFile.replace(/\.json$/, '');
  const record = stem + '.sha256';
  if (!existsSync(record)) refuse('No hash record ' + record + ' beside it.');
  const recorded = readFileSync(record, 'utf8').trim().split(/\s+/)[0];
  if (recorded !== read.sha256) refuse('The hash record beside it says ' + recorded + '.');
  const marker = stem + '.opened.json';
  const here = resolve(out);
  if (existsSync(marker)) {
    const earlier = JSON.parse(readFileSync(marker, 'utf8'));
    if (earlier.sha256 !== read.sha256 || earlier.out !== here)
      refuse('It was already opened on ' + earlier.openedAt + ' into ' + earlier.out + '. Only that run may be resumed.');
  } else if (child) refuse('It has not been opened by scripts/playbook-panel.mjs.');
  else
    writeFileSync(
      marker,
      JSON.stringify({ sha256: read.sha256, out: here, openedAt: new Date().toISOString() }, null, 1) + '\n',
      { flag: 'wx' },
    );
  return { ...read, sealed: true, marker };
}
