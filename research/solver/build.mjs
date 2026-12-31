import { build } from 'vite';
import { fileURLToPath } from 'node:url';
import { copyFile, writeFile, readFile, mkdir } from 'node:fs/promises';

const root = new URL('../../build/river/', import.meta.url);
const source = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
const folder = 'research/solver/';
const entry = './' + folder + 'index';
const table = 'research/table23/';
const tableSources = [
  table + 'solve.cpp',
  table + 'game.hpp',
  table + 'solver.hpp',
  'research/preflop22/game.hpp',
  'competition/equity.cpp',
];
const extras = ['menu', 'sizing', 'arena', 'preflop', 'wide', 'wide-turn', 'track', 'exploit'];
const notes = [
  'native-checked22.ndjson',
  'native-scale22.ndjson',
  'accuracy21.md',
  'accuracy21.ndjson',
  'parallel21-games.json',
  'parallel21-audit.ndjson',
  'parallel21.md',
  'parallel21.ndjson',
  'blind20-audit.ndjson',
  'blind20-games.json',
  'blind20.md',
  'blind20.ndjson',
  'cores20.ndjson',
  'cross20.ndjson',
  'dedicated20-audit.ndjson',
  'dedicated20-games.json',
  'dedicated20.md',
  'dedicated20.ndjson',
  'diagnosis20.md',
  'eight20.ndjson',
  'freeze20.sha256',
  'kfg20.md',
  'kfg20.ndjson',
  'menu20-ablation.ndjson',
  'menu20-compact.ndjson',
  'menu20-games.json',
  'menu20-pilot.ndjson',
  'menu20.md',
  'menu20.ndjson',
  'native20.md',
  'peer20-games.json',
  'peer20-replay.ndjson',
  'peer20.md',
  'peer20.ndjson',
  'rematch20.ndjson',
  'reset20.ndjson',
  'scaling20.md',
  'scaling20.ndjson',
  'spin20.md',
  'spin20.ndjson',
  'sums20.ndjson',
  'native19.md',
  'match19.ndjson',
  'native19.ndjson',
  'rescore19.ndjson',
  'wait19.ndjson',
  'threads19.ndjson',
  'cross19.md',
  'cross19.ndjson',
  'memory19.md',
  'memory19.ndjson',
  'cold19.md',
  'cold19.ndjson',
  'open19.md',
  'open19-peer.ndjson',
  'open19-profile.ndjson',
  'open19-audit.ndjson',
  'open19-threaded.ndjson',
  'open19-gprof.txt',
  'open19-games.json',
  'stable18.md',
  'stable18.ndjson',
  'unseen18.ndjson',
  'compiled18.ndjson',
  'compiled18long.ndjson',
  'shortfall18.ndjson',
  'memory18.ndjson',
  'fresh18.md',
  'fresh18.ndjson',
  'fresh18wasm.ndjson',
  'external18.md',
  'external18.ndjson',
  'external18numpy.ndjson',
  'external18open.ndjson',
  'stable17.md',
  'stable17.ndjson',
  'stable17short.ndjson',
  'stable17modes.ndjson',
  'compiled17.ndjson',
  'precision17.ndjson',
  'unseen17.ndjson',
  'fresh17.md',
  'fresh17.ndjson',
  'fresh17fixed.ndjson',
  'fresh17standalone.ndjson',
  'memory17.md',
  'memory17.ndjson',
  'memory17layout.ndjson',
  'stable16.md',
  'stable16.ndjson',
  'stable16short.ndjson',
  'stable16long.ndjson',
  'stable16modes.ndjson',
  'stable16prefix.ndjson',
  'stable16precision.ndjson',
  'external16-edge-packed.json',
  'stable16loss.ndjson',
  'unseen16.md',
  'unseen16.ndjson',
  'setup16.md',
  'setup16.ndjson',
  'deadline16.md',
  'deadline16.ndjson',
  'deadline16serve.ndjson',
  'wide16.md',
  'wide16.ndjson',
  'wide16speed.ndjson',
  'wide16repeat.ndjson',
  'wide16loss.ndjson',
  'clock16.md',
  'clock16.ndjson',
  'clock16-peer.ndjson',
  'clock16-pilot.ndjson',
  'clock16-worker.ndjson',
  'schedule16.md',
  'schedule16.ndjson',
  'schedule16fresh.ndjson',
  'external16.md',
  'coverage16.md',
  'coverage16.ndjson',
  'modern15.md',
  'modern15-predictive.ndjson',
  'modern15-turn.ndjson',
  'modern15-matches.ndjson',
  'wide15.md',
  'wide15.ndjson',
  'wide15-controls.ndjson',
  'wide15-pilot.ndjson',
  'wide15-loss.ndjson',
  'wide15lab.md',
  'wide15lab.ndjson',
  'small15.md',
  'small15.ndjson',
  'small15clock.ndjson',
  'small15clock200.ndjson',
  'river14.md',
  'river14-replay.ndjson',
  'river14-fixed.ndjson',
  'river14-time.ndjson',
  'river14-lp.ndjson',
  'river14-ablation.ndjson',
  'river14-curve.ndjson',
  'river13.md',
  'river13-lp.ndjson',
  'river13-stress.ndjson',
  'river13-diagnose.ndjson',
  'portfolio13.ndjson',
  'wide13.md',
  'wide13.ndjson',
  'pokerbots13.md',
  'pokerbots13.ndjson',
  'pokerbots13-breakdown.ndjson',
  'pokerbots13-guard.ndjson',
  'exploit13-frontier.ndjson',
  'river13-fixed.ndjson',
  'river13-replay.ndjson',
  'river13-time.ndjson',
  'exploit13.md',
  'exploit13-history.json',
  'exploit13-results.ndjson',
  'refined.md',
  'refined-study.ndjson',
  'river12.md',
  'river12-stress.ndjson',
  'river12-old-fixed.ndjson',
  'river12-old-time.ndjson',
  'river12-old-unguarded.ndjson',
  'river12-large-fixed.ndjson',
  'river12-large-time.ndjson',
  'river12-large-unguarded.ndjson',
  'turn12.md',
  'turn12.ndjson',
  'flop12.md',
  'flop12.ndjson',
  'flop12-v11.ndjson',
  'packed.md',
  'packed-study.ndjson',
  'river11.md',
  'river11-time.ndjson',
  'river11-control.ndjson',
  'river11-fixed.ndjson',
  'river11-hands.ndjson',
  'river11-fixed-hands.ndjson',
  'flop11.md',
  'flop11.ndjson',
  'flop11-control.ndjson',
  'flop11-pilot.ndjson',
  'flop11-sensitivity.ndjson',
  'flop11-profile.json',
  'mit11.md',
  'mit11-buckets.ndjson',
  'playbook.md',
  'playbook-study.ndjson',
  'native.md',
  'native-results.ndjson',
  'native-bot.md',
  'native-bot.ndjson',
  'preflop.md',
  'preflop-lp.ndjson',
  'preflop-study.ndjson',
  'wide.md',
  'wide-study.ndjson',
  'wide-budget.ndjson',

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
].filter(
  (f) =>
    !f.endsWith('.ndjson') ||
    f.includes('16') ||
    f.includes('17') ||
    f.includes('18') ||
    f.includes('19') ||
    /[a-z]2[012][.-]/.test(f),
);
const manifest = {
  name: '@riffle/engine',
  version: source.version,
  license: source.license,
  repository: source.repository,
  private: true,
  description:
    'Hold’em analysis with heads-up solving, replay-tested strategy compression and experimental 2–9 seat play',
  type: 'module',
  exports: {
    './deadline': {
      types: './' + folder + 'clock16-worker.d.ts',
      import: './' + folder + 'clock16-worker.js',
    },
    './compare': {
      types: './' + folder + 'external16.d.ts',
      import: './' + folder + 'external16.js',
    },
    './native': { types: './' + folder + 'native.d.ts', import: './' + folder + 'native.js' },
    './table': { types: './' + table + 'index.d.ts', import: './' + table + 'index.js' },
    './certified': { types: './' + folder + 'certified.d.ts', import: './' + folder + 'certified.js' },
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
    ...tableSources,
    table + 'index.js',
    table + 'index.d.ts',
    'shared/analyzer.*',
    'benchmark.md',
    folder + '*.js',
    folder + 'native.cpp',
    folder + 'nativeSimd.hpp',
    folder + 'fresh18.hpp',
    folder + 'wideNative.hpp',
    folder + 'wasm/river.cpp',
    folder + 'wasm/wide.cpp',
    folder + '*.d.ts',
    folder + 'example.json',
    folder + 'minimum.json',
    'river-v2.md',
    'opponent.md',
    'wasm.md',
    'flop.md',
    'compression.md',
    folder + '*-example.json',
    folder + 'report.html',
    'quickstart.md',
    'verify/*.py',
  ],
  bin: { 'riffle-engine': './' + folder + 'cli.js', 'riffle-river': './' + folder + 'cli.js' },
  engines: source.engines,
};
for (const file of [
  ...notes,
  ...extras.map((m) => m + '-example.json'),
  'example.json',
  'minimum.json',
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
  const from = new URL(file, import.meta.url);
  const to = new URL(file.endsWith('.json') && !notes.includes(file) ? folder + file : file, root);
  if (file.endsWith('.md')) {
    // Keep packaged documentation navigable when the checkout's source,
    // examples and reproduction scripts are outside the tarball.
    const base =
      'https://github.com/richrichwang/riffle-engine/blob/' +
      (process.env.RIFFLE_DOC_REF || 'v' + manifest.version) +
      '/' +
      folder;
    const md = await readFile(from, 'utf8');
    const linked = md.replace(/\]\(([^)\s]+)\)/g, (match, href) => {
      if (/^(?:[a-z]+:|#|\/)/i.test(href)) return match;
      const name = href.split('#')[0];
      if (
        notes.includes(name) ||
        [
          'README.md',
          'benchmark.md',
          'river-v2.md',
          'opponent.md',
          'wasm.md',
          'flop.md',
          'compression.md',
        ].includes(name)
      )
        return match;
      return '](' + new URL(href, base).href + ')';
    });
    await writeFile(to, linked);
  } else await copyFile(from, to);
}
for (const file of tableSources) {
  const to = new URL(file, root);
  await mkdir(new URL('.', to), { recursive: true });
  await copyFile(new URL('../../' + file, import.meta.url), to);
}
await mkdir(new URL(folder + 'wasm/', root), { recursive: true });
for (const f of [
  'native.cpp',
  'nativeSimd.hpp',
  'fresh18.hpp',
  'wideNative.hpp',
  'wasm/river.cpp',
  'wasm/wide.cpp',
])
  await copyFile(new URL(f, import.meta.url), new URL(folder + f, root));
// The independent playbook checker and the evaluator it runs, as plain Python
// files beside the engine, and the quick start that uses them.
await mkdir(new URL('verify/', root), { recursive: true });
await copyFile(
  new URL('../../python/riffle_engine/verify.py', import.meta.url),
  new URL('verify/verify.py', root),
);
await copyFile(new URL('review/third.py', import.meta.url), new URL('verify/third.py', root));
await copyFile(new URL('../../docs/quickstart.md', import.meta.url), new URL('quickstart.md', root));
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
