// Offline consumer test. Build the tarball first using npm run solver:pack.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
const tmp = mkdtempSync(join(tmpdir(), 'riffle-consumer-'));
const options = { cwd: tmp, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 };
const node = (...args) => execFileSync(process.execPath, args, options);
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
try {
  writeFileSync(
    join(tmp, 'package.json'),
    JSON.stringify({ name: 'consumer', private: true, type: 'module' }),
  );
  execFileSync(
    process.execPath,
    [
      process.env.npm_execpath,
      'install',
      '--ignore-scripts',
      '--no-fund',
      '--no-audit',
      '--offline',
      resolve('build/riffle-engine-' + version + '.tgz'),
    ],
    options,
  );
  const pkg = join(tmp, 'node_modules/@riffle/engine');
  const manifest = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
  assert.equal(manifest.version, version);
  assert.equal(Object.keys(manifest.dependencies || {}).length, 0);
  copyFileSync('examples/compare.mjs', join(tmp, 'compare.mjs'));
  console.log(node('compare.mjs'));
  const cli = join(pkg, manifest.bin['riffle-engine']);
  for (const mode of ['arena', 'menu', 'sizing', 'opponent', 'compress', 'turn', 'flop', 'river']) {
    const args = mode === 'river' ? [] : ['--' + mode];
    const example = node(cli, ...args, '--example');
    writeFileSync(join(tmp, mode + '.json'), example);
    const result = JSON.parse(node(cli, ...args, mode + '.json', '--json'));
    assert.ok(Number.isFinite(result.exploitability));
    assert.ok(result.iterations > 0);
    if (mode === 'opponent') assert.equal(result.config.history, undefined);
    console.log(mode, result.iterations, result.exploitability);
  }
  node(cli, '--arena', '--html', 'offline.html');
  const html = readFileSync(join(tmp, 'offline.html'), 'utf8');
  assert.ok(html.includes('tabArena') && !html.includes('<!--RIFFLE_INPUT-->'));
  const types = join(pkg, manifest.exports['.'].types);
  assert.ok(readFileSync(types, 'utf8').includes('river.js'));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
