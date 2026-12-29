import { build } from 'vite';
import { fileURLToPath } from 'node:url';
import { copyFile, writeFile, readFile } from 'node:fs/promises';

const root = new URL('../../build/river/', import.meta.url);
const folder = 'research/solver/';
const entry = './' + folder + 'index';
const extras = ['menu', 'sizing', 'arena'];
const notes = [
  'turn-study.md',
  'turn-study.ndjson',
  'river-study.md',
  'river-study.ndjson',
  'flop-study.md',
  'flop-study.ndjson',
  'lp.md',
  'lp.ndjson',
  'validation.ndjson',
  'targets.ndjson',
  'competition.md',
  'arena.md',
  'menu.md',
  'offTree.md',
  'symmetry.md',
];
const manifest = {
  name: '@riffle/engine',
  version: '0.5.0',
  license: 'SEE LICENSE IN LICENSE',
  repository: 'github:richrichwang/riffle-engine',
  private: true,
  description:
    'Heads-up postflop engine with WebAssembly river solves, opponent models and policy compression',
  type: 'module',
  exports: {
    '.': { types: entry + '.d.ts', import: entry + '.js' },
    ...Object.fromEntries(
      extras.map((m) => ['./' + m + '-example.json', './' + folder + m + '-example.json']),
    ),
    './flop-example.json': './' + folder + 'flop-example.json',
    './compress-example.json': './' + folder + 'compress-example.json',
    './opponent-example.json': './' + folder + 'opponent-example.json',
    './turn-example.json': './' + folder + 'turn-example.json',
    './example.json': './' + folder + 'example.json',
  },
  files: [
    ...notes,
    'shared/analyzer.*',
    'benchmark.md',
    folder + '*.js',
    folder + '*.d.ts',
    folder + 'example.json',
    'river-v2.md',
    'opponent.md',
    'wasm.md',
    'flop.md',
    'compression.md',
    folder + '*-example.json',
    folder + 'report.html',
  ],
  bin: { 'riffle-engine': './' + folder + 'cli.js', 'riffle-river': './' + folder + 'cli.js' },
  engines: { node: '>=24' },
};
for (const file of [
  ...notes,
  ...extras.map((m) => m + '-example.json'),
  'example.json',
  'turn-example.json',
  'flop-example.json',
  'opponent-example.json',
  'compress-example.json',
  'opponent.md',
  'wasm.md',
  'flop.md',
  'compression.md',
  'README.md',
  'benchmark.md',
  'river-v2.md',
]) {
  await copyFile(
    new URL(file, import.meta.url),
    new URL(file.endsWith('.json') ? folder + file : file, root),
  );
}
await copyFile(new URL('../../LICENSE', import.meta.url), new URL('LICENSE', root));
await writeFile(new URL('package.json', root), JSON.stringify(manifest, null, 2) + '\n');

// The renderer and its solver worker travel inside one offline document.
const bundle = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  build: {
    write: false,
    target: 'es2022',
    lib: {
      entry: fileURLToPath(new URL('./viewer.ts', import.meta.url)),
      name: 'RiverLab',
      formats: ['iife'],
    },
  },
});
const { output } = Array.isArray(bundle) ? bundle[0] : bundle;
if (output.length !== 1 || output[0].type !== 'chunk')
  throw Error('Expected a single inline script');
const asset = (name) => readFile(new URL(name, import.meta.url), 'utf8');
const [html, panel, css, study, studyCss] = await Promise.all(
  ['report.html', 'turnPanel.html', 'turn.css', 'study.html', 'study.css'].map(asset),
);
const template = html
  .replace('<!--TURN_PANEL-->', () => panel)
  .replace('<!--STUDY_PANEL-->', () => study)
  .replace('/* TURN_STYLE */', () => css + '\n' + studyCss);
await writeFile(
  new URL(folder + 'report.html', root),
  template.replace('<!--RIFFLE_BUNDLE-->', () => output[0].code),
);
