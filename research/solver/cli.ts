#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { engineRequest, modes } from './headless.js';
import { runLab } from './lab.js';
import { runTurnLab } from './turnLab.js';
import { createStudySession, type StudyRequest } from './study.js';
import { regions, scorePolicy, robustPolicy } from './sensitivity.js';
import { certifiedCommand } from './certified.js';

function run() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log(
      'riffle-engine [--flop | --turn | --opponent | --compress | --arena | --menu | --sizing] [input.json] [--history hands.csv] [--html report.html | --json | --example]',
    );
    console.log(
      'JSON commands: --solve | --exploit | --playbook | --verify | --wide | --wide-turn | --preflop | --chart | --track [input.json or -] [--json | --example]. Keep --track snapshots private.',
    );
    console.log(
      'Certified river playbooks: --certify [spot.json or -] --out folder [--json] | --check folder [--json] | --explain folder [--all]. See quickstart.md.',
    );
    return;
  }
  const certified = (['certify', 'check', 'explain'] as const).find((m) => args[0] === '--' + m);
  if (certified) {
    process.exitCode = certifiedCommand(certified, args.slice(1), () =>
      JSON.parse(readFileSync(new URL('compress-example.json', import.meta.url), 'utf8')),
    );
    return;
  }
  const command = modes.find((m) => args[0] === '--' + m);
  if (command) {
    args.shift();
    const sample =
      command === 'chart'
        ? 'preflop'
        : ['solve', 'playbook', 'model', 'verify'].includes(command)
          ? 'compress'
          : command;
    const demo = () =>
      JSON.parse(readFileSync(new URL(sample + '-example.json', import.meta.url), 'utf8'));
    const example = () =>
      command === 'verify'
        ? { config: demo(), book: (engineRequest('playbook', demo()) as { book: unknown }).book }
        : demo();
    if (args.length === 1 && args[0] === '--example') {
      console.log(JSON.stringify(example(), null, 2));
      return;
    }
    if (args.at(-1) === '--json') args.pop();
    if (args.length > 1 || args[0]?.startsWith('--'))
      throw new Error('Expected one input JSON path, - or --example.');
    const input = args.length
      ? JSON.parse(readFileSync(args[0] === '-' ? 0 : args[0], 'utf8'))
      : example();
    console.log(JSON.stringify(engineRequest(command, input)));
    return;
  }
  const mode = (['turn', 'flop', 'compress', 'opponent', 'menu', 'arena', 'sizing'] as const).find(
    (m) => args.includes('--' + m),
  );
  if (mode) args.splice(args.indexOf('--' + mode), 1);
  const asset = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
  const example = (m: string = '') => (m ? m + '-' : '') + 'example.json';
  if (args.length === 1 && args[0] === '--example') {
    process.stdout.write(asset(example(mode)));
    return;
  }
  let history: string | undefined;
  const hi = args.indexOf('--history');
  if (hi >= 0) {
    if (mode !== 'opponent' || !args[hi + 1] || args[hi + 1].startsWith('--'))
      throw new Error('Use --opponent --history hands.csv or hands.json.');
    history = readFileSync(args[hi + 1], 'utf8');
    args.splice(hi, 2);
  }
  const input = args[0] && !args[0].startsWith('--') ? args.shift() : undefined;
  const json = args[0] === '--json';
  const html = args[0] === '--html' ? args[1] : 'riffle-' + (mode ?? 'river') + '.html';
  if (
    args.length &&
    !(json && args.length === 1) &&
    !(args.length === 2 && args[0] === '--html' && html?.endsWith('.html'))
  )
    throw new Error('Invalid arguments. Try --help.');
  const config = JSON.parse(
    input ? readFileSync(input === '-' ? 0 : input, 'utf8') : asset(example(mode)),
  );
  if (history !== undefined) config.history = history;
  const turn = mode === 'turn' ? runTurnLab(config) : null;
  const study =
    mode && mode !== 'turn' ? createStudySession()({ mode, config } as StudyRequest) : null;
  if (json && (turn || study)) {
    console.log(JSON.stringify(turn ?? study, (key, v) => (key === 'history' ? undefined : v)));
    return;
  }
  const river = runLab(mode ? JSON.parse(asset(example())) : config);
  if (json) {
    const probes = river.probes.map((p) => ({
      ...p,
      regions: regions(p),
      baseline: scorePolicy(p, p.strategy, config.interval),
      robust: robustPolicy(p, config.interval),
    }));
    console.log(JSON.stringify({ ...river, probes }));
    return;
  }
  const examples = Object.fromEntries(
    ['flop', 'opponent', 'compress', 'menu', 'arena', 'sizing'].map((m) => [
      m,
      JSON.parse(asset(example(m))),
    ]),
  );
  const payload = JSON.stringify({
    river,
    turn,
    study,
    examples,
    example: JSON.parse(asset(example('turn'))),
  }).replaceAll('<', '\\u003c');
  writeFileSync(
    html,
    asset('report.html').replace('<!--RIFFLE_INPUT-->', () => payload),
    { flag: 'wx' },
  );
  const report = turn ?? study ?? river;
  console.log(
    'Saved ' +
      html +
      ' · ' +
      report.iterations +
      ' iterations · exploitability ' +
      report.exploitability.toPrecision(4) +
      ' chips',
  );
  if (mode === 'opponent')
    console.log('This local HTML includes the supplied history. Keep it private.');
}
try {
  run();
} catch (e) {
  console.error(
    (e as NodeJS.ErrnoException).code === 'EEXIST'
      ? 'Report already exists. Choose another name with --html.'
      : (e as Error).message,
  );
  process.exitCode = 1;
}
