/// <reference types="vite/client" />
import { installStudy } from './studyViewer.js';
import { installMap } from './turnViewer.js';
import { cardName } from '../../shared/analyzer.js';
import { atShare, regions, robustPolicy, scorePolicy, type Interval } from './decision.js';
import type { LabConfig, LabReport } from './lab.js';
import RiverWorker from './worker?worker&inline';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const field = (id: string) => $<HTMLInputElement>(id);
const txt = (id: string, s: string | number) => ($(id).textContent = String(s));
const pct = (x: number) => (100 * x).toFixed(2) + '%';
const fmt = (x: number) => (Math.abs(x) < 0.005 ? '0.00' : (x > 0 ? '+' : '') + x.toFixed(2));
const name = (s: string) => s[0].toUpperCase() + s.slice(1);
const suits: Record<string, string> = { s: '♠', h: '♥', d: '♦', c: '♣' };
const glyph = (c: string) => c[0] + suits[c[1]];
const paintCards = (id: string, cards: string[]) =>
  ($(id).innerHTML = cards
    .map(
      (c) =>
        '<div class="card ' +
        ('hd'.includes(c[1]) ? 'red' : '') +
        '">' +
        c[0] +
        '<i>' +
        suits[c[1]] +
        '</i></div>',
    )
    .join(''));
const colors = ['#677889', '#174ccc', '#d5532b', '#7f51a3', '#12725a', '#a57704'];
const pick = $<HTMLSelectElement>('pick');
const chart = document.getElementById('chart') as unknown as SVGSVGElement;
const data = JSON.parse($('input').textContent!);
const seed: LabReport = data.river;
let report = seed;
let probe = report.probes[report.initial];
let read = probe.share;
let interval: Interval = [...report.config.interval];

function load(r: LabReport) {
  report = r;
  const c = r.config;
  interval = [...c.interval];
  paintCards('board', r.board);
  txt('pot', c.pot);
  txt('stack', c.stack);
  txt(
    'line',
    c.line
      .map((a, i) => (i % 2 ? 'IP ' : 'OOP ') + a)
      .concat(r.player ? 'IP acts' : 'OOP acts')
      .join(' → '),
  );
  txt('group', c.group);
  txt('side', r.player ? 'In position' : 'Out of position');
  txt(
    'stats',
    r.iterations.toLocaleString() +
      ' iterations · ' +
      r.decisions +
      ' decision nodes · ' +
      Math.max(0, r.exploitability).toPrecision(3) +
      ' chips exploitability · ' +
      (r.backend === 'wasm' ? 'C++ / WebAssembly' : 'TypeScript'),
  );
  txt(
    'math',
    'Out of position (OOP) starts with ' +
      c.oop +
      '. In position (IP) starts with ' +
      c.ip +
      '. Starting EV is ' +
      r.ev[0].toFixed(3) +
      ' and ' +
      r.ev[1].toFixed(3) +
      ' chips respectively.',
  );
  txt(
    'info',
    'Adaptive DCFR uses exponents ' +
      r.averageExponents.join(' and ') +
      '. ' +
      r.probes.length +
      ' hands can be inspected. ' +
      r.excluded.length +
      ' excluded for missing support or negligible reach.' +
      (c.targetExploitability === undefined
        ? ''
        : r.exploitability <= c.targetExploitability
          ? ' Target reached.'
          : ' Iteration limit reached before the target.'),
  );
  pick.replaceChildren(
    ...r.probes.map((p, i) => new Option(p.hand.map(cardName).map(glyph).join(' '), String(i))),
  );
  pick.selectedIndex = r.initial;
  field('min').value = String(+(100 * interval[0]).toFixed(5));
  field('max').value = String(+(100 * interval[1]).toFixed(5));
  changeHand();
}

function changeHand() {
  probe = report.probes[pick.selectedIndex];
  paintCards('cards', probe.hand.map(cardName));
  txt('reset', '↺ Solver baseline ' + pct(probe.share));
  const candidate = $<HTMLSelectElement>('candidate');
  candidate.replaceChildren(...probe.actions.map((a, i) => new Option('Always ' + a, String(i))));
  candidate.selectedIndex = Math.max(0, probe.actions.indexOf('call'));
  txt(
    'rare',
    probe.lineProbability < 0.001
      ? 'Rare line under the baseline. Treat small EV gaps cautiously.'
      : '',
  );
  $('legend').innerHTML =
    probe.actions
      .map(
        (a, i) =>
          '<b><i style="background:' + colors[i % colors.length] + '"></i>' + name(a) + '</b>',
      )
      .join('') + '<span>· EV in chips</span>';
  const parts = regions(probe).filter((x) => x.to - x.from > 0.0001);
  $('threshold').innerHTML =
    parts.length < 2
      ? 'The same action leads across the displayed range.'
      : parts
          .slice(1)
          .map(
            (x, i) =>
              '<b>' + name(parts[i].action) + ' → ' + name(x.action) + '</b> at ' + pct(x.from),
          )
          .join(' &nbsp;·&nbsp; ');
  updateRead(probe.share);
  risk();
}

function draw() {
  const w = chart.clientWidth,
    h = chart.clientHeight;
  if (w < 100 || h < 70) return;
  const left = 54,
    right = w - 14,
    top = 14,
    bottom = h - 26;
  const all = [...probe.low, ...probe.high, 0];
  const pad = Math.max(1, (Math.max(...all) - Math.min(...all)) * 0.06);
  const lo = Math.min(...all) - pad,
    hi = Math.max(...all) + pad;
  const X = (v: number) => left + (right - left) * v;
  const Y = (v: number) => bottom - ((v - lo) * (bottom - top)) / (hi - lo);
  const line = (
    x: number,
    y: number,
    x2: number,
    y2: number,
    color: string,
    stroke = 1,
    dash = '',
  ) =>
    '<line x1="' +
    x +
    '" y1="' +
    y +
    '" x2="' +
    x2 +
    '" y2="' +
    y2 +
    '" stroke="' +
    color +
    '" stroke-width="' +
    stroke +
    '" stroke-dasharray="' +
    dash +
    '"/>';
  const label = (x: number, y: number, text: string, anchor = 'middle') =>
    '<text font-family="monospace" font-size="11" fill="#526578" text-anchor="' +
    anchor +
    '" x="' +
    x +
    '" y="' +
    y +
    '">' +
    text +
    '</text>';
  let svg =
    '<rect x="' +
    X(interval[0]) +
    '" y="' +
    top +
    '" width="' +
    (X(interval[1]) - X(interval[0])) +
    '" height="' +
    (bottom - top) +
    '" fill="#edf0f8"/>';
  const step = 10 ** Math.floor(Math.log10((hi - lo) / 4));
  const spacing = [1, 2, 2.5, 5, 10].find((x) => x * step >= (hi - lo) / 5)! * step;
  for (let v = Math.ceil(lo / spacing) * spacing; v <= hi; v += spacing) {
    svg +=
      line(left, Y(v), right, Y(v), '#dce1e6') +
      label(left - 9, Y(v) + 4, String(+v.toPrecision(4)), 'end');
  }
  for (const x of [0, 0.25, 0.5, 0.75, 1]) svg += label(X(x), bottom + 18, 100 * x + '%');
  const { ev } = atShare(probe, read);
  for (let i = probe.actions.length - 1; i >= 0; i--) {
    svg += line(
      left,
      Y(probe.low[i]),
      right,
      Y(probe.high[i]),
      colors[i % colors.length],
      i >= 2 ? 4 : 2.5,
      i >= 2 ? '5 4' : '',
    );
  }
  svg += line(X(read), top, X(read), bottom, '#132433', 1.5, '3 4');
  ev.forEach(
    (v, i) =>
      (svg +=
        '<circle cx="' +
        X(read) +
        '" cy="' +
        Y(v) +
        '" r="4.3" fill="' +
        colors[i % colors.length] +
        '" stroke="white" stroke-width="1.6"/>'),
  );
  chart.innerHTML = svg;
}

function updateRead(value: number) {
  read = Math.min(1, Math.max(0, value));
  field('read').value = String(100 * read);
  txt('share', pct(read));
  const { ev, loss, best } = atShare(probe, read);
  const leaders = probe.actions.filter((_, i) => loss[i] < 0.005);
  $('values').innerHTML = probe.actions
    .map(
      (a, i) =>
        '<div class="payout"><span>' +
        name(a) +
        '</span>' +
        (leaders.includes(a) ? '<em>' + (leaders.length === 1 ? 'BEST' : 'CLOSE') + '</em>' : '') +
        '<strong>' +
        fmt(ev[i]) +
        '</strong></div>',
    )
    .join('');
  const ranked = [...ev].sort((a, b) => b - a);
  txt('choice', leaders.map(name).join(' / '));
  txt(
    'why',
    ranked.length === 1
      ? 'The only available action.'
      : leaders.length > 1
        ? 'These choices are within 0.005 chips of the highest EV.'
        : name(best) +
          ' is worth ' +
          (ranked[0] - ranked[1]).toFixed(2) +
          ' more chips than the next best play.',
  );
  draw();
}
function risk() {
  const a = field('min').valueAsNumber,
    b = field('max').valueAsNumber;
  if (!(a >= 0 && a <= b && b <= 100)) {
    txt('riskNote', 'Choose values between 0% and 100%, lower bound first.');
    $('compare').replaceChildren();
    return;
  }
  interval = [a / 100, b / 100];
  const base = scorePolicy(probe, probe.strategy, interval),
    robust = robustPolicy(probe, interval);
  const row = (title: string, policy: typeof base, id: string) => {
    const mix = policy.mix
      .map((x, i) => (x < 0.0005 ? '' : name(probe.actions[i]) + ' ' + (x * 100).toFixed(1) + '%'))
      .filter(Boolean)
      .join(' · ');
    return (
      '<tr id="' +
      id +
      '"><td>' +
      title +
      '</td><td>' +
      mix +
      '</td><td>' +
      policy.baselineLoss.toFixed(2) +
      '</td><td>' +
      policy.worstLoss.toFixed(2) +
      '</td></tr>'
    );
  };
  const action = $<HTMLSelectElement>('candidate').selectedIndex;
  const candidate = scorePolicy(
    probe,
    probe.actions.map((_, i) => Number(action === i)),
    interval,
  );
  $('compare').innerHTML =
    row('Solver', base, 'base') +
    row('Robust', robust, 'robust') +
    row('Your test', candidate, 'custom');
  const gain = base.worstLoss - robust.worstLoss;
  txt(
    'riskNote',
    gain >= 0.005
      ? 'The robust mix cuts worst-case loss by ' + gain.toFixed(2) + ' chips over this interval.'
      : 'The two policies have essentially the same worst-case loss here.',
  );
  draw();
}

pick.onchange = changeHand;
$('candidate').onchange = risk;
field('read').oninput = () => updateRead(field('read').valueAsNumber / 100);
$('reset').onclick = () => updateRead(probe.share);
chart.onpointerdown = (e) => {
  chart.setPointerCapture(e.pointerId);
  move(e);
};
function move(e: PointerEvent) {
  updateRead((e.clientX - chart.getBoundingClientRect().left - 54) / (chart.clientWidth - 68));
}
chart.onpointermove = (e) => {
  if (chart.hasPointerCapture(e.pointerId)) move(e);
};
for (const k of ['min', 'max']) field(k).oninput = risk;
new ResizeObserver(draw).observe(chart);
$('save').onclick = () => {
  const config = { ...report.config, hero: probe.hand.map(cardName).join(' '), interval };
  const action = $<HTMLSelectElement>('candidate').selectedIndex;
  const candidate = scorePolicy(
    probe,
    probe.actions.map((_, i) => Number(action === i)),
    interval,
  );
  const data = {
    ...report,
    config,
    initial: pick.selectedIndex,
    read,
    candidate,
    values: atShare(probe, read),
    regions: regions(probe),
    robust: robustPolicy(probe, interval),
    baseline: scorePolicy(probe, probe.strategy, interval),
  };
  const a = document.createElement('a');
  a.download = 'riffle-river.json';
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
const editor = $<HTMLDialogElement>('editor');
let worker: Worker | undefined;
function populate(c: LabConfig) {
  for (const k of ['board', 'pot', 'stack', 'oop', 'ip', 'group'] as const)
    field('f' + k).value = String(c[k]);
  field('fhero').value = c.hero ?? '';
  field('fline').value = c.line.join(', ');
  field('fbets').value = c.betSizes[0].join(', ');
  field('fraises').value = c.raiseSizes.join(', ');
  field('fcap').value = String(c.maxRaises);
  field('fiters').value = String(c.iterations);
  txt('error', '');
}
$('edit').onclick = () => {
  populate({ ...report.config, hero: probe.hand.map(cardName).join(' ') });
  editor.showModal();
};
$('restore').onclick = () => populate(seed.config);
$('close').onclick = () => editor.close();
function stop() {
  worker?.terminate();
  worker = undefined;
  txt('status', '');
  for (const item of Array.from(
    editor.querySelectorAll<HTMLInputElement>('input,textarea,#solve,#restore'),
  ))
    item.disabled = false;
}
editor.onclose = stop;
$('form').onsubmit = (e) => {
  e.preventDefault();
  if (worker) return;
  txt('error', '');
  const list = (id: string) =>
    field('f' + id)
      .value.split(',')
      .map((x) => x.trim())
      .filter(Boolean);
  const num = (id: string) => field('f' + id).valueAsNumber;
  try {
    const bets = list('bets').map(Number),
      raises = list('raises').map(Number);
    if (!bets.length || bets.length > 6 || raises.length > 3)
      throw new Error('Choose 1–6 opening sizes and up to 3 raise sizes.');
    const config: LabConfig = {
      board: field('fboard').value,
      hero: field('fhero').value.trim(),
      oop: field('foop').value,
      ip: field('fip').value,
      group: field('fgroup').value,
      pot: num('pot'),
      stack: num('stack'),
      betSizes: [bets, bets],
      raiseSizes: raises,
      maxRaises: num('cap'),
      iterations: num('iters'),
      targetExploitability: num('pot') * 0.000005,
      line: list('line'),
      interval,
    };
    worker = new RiverWorker();
    worker.onmessage = ({ data }) => {
      stop();
      if (data.error) {
        txt('error', data.error);
        return;
      }
      load(data.report);
      editor.close();
    };
    worker.onerror = () => {
      stop();
      txt(
        'error',
        'Solver worker could not run. Open this file in a browser with local scripts enabled.',
      );
    };
    for (const item of Array.from(
      editor.querySelectorAll<HTMLInputElement>('input,textarea,#solve,#restore'),
    ))
      item.disabled = true;
    txt('status', 'Solving locally…');
    worker.postMessage(config);
  } catch (error) {
    stop();
    txt('error', (error as Error).message);
  }
};
load(seed);
const openLegacy = installMap(data.turn, data.example, paintCards);
installStudy(data.study, data.examples, openLegacy, paintCards);
