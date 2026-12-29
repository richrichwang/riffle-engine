// Keep the released solver isolated from the checkout's evolving TS imports.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

export const legacyHash = 'd7063814feed8e6fa116305f3d392bf2ca57a13a93850ccb79c647782fd3b6b7';

export async function loadLegacy(profile = false) {
  const archive = readFileSync(new URL('../downloads/riffle-engine-1.0.0.tgz', import.meta.url));
  assert.equal(createHash('sha256').update(archive).digest('hex'), legacyHash);
  const dir = mkdtempSync(join(tmpdir(), 'riffle-flop11-'));
  try {
    execFileSync('tar', ['-xzf', '-', '-C', dir], { input: archive });
    const file = join(dir, 'package', 'research', 'solver', 'wide.js');
    if (profile) {
      // Phase markers only for the CPU profile. The match runs the unmodified tarball.
      const original = readFileSync(file, 'utf8');
      const source = original
        .replace('let trained = 0;', 'config.phase("setup"); let trained = 0;')
        .replace("score(1, 'train');", "score(1, 'train'); config.phase('pass');");
      assert.equal(source.match(/config\.phase/g)?.length, 2);
      writeFileSync(file, source);
    }
    return (await import(pathToFileURL(file).href)).solveWideFlop;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
