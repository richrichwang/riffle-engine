/// <reference types="vite/client" />
import { cardName, cardId } from '../../shared/analyzer.js';
import { chooseMenu } from './menuChoice.js';
import type { StudyReport, StudyRequest } from './study.js';
import RiverWorker from './worker?worker&inline';

const $ = (id: string) => document.getElementById(id)!;
const input = (id: string) => $(id) as HTMLInputElement;
const txt = (id: string, s: unknown) => ($(id).textContent = String(s));
const html = (id: string, s: string) => ($(id).innerHTML = s);
const esc = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const fmt = (n: number) => n.toFixed(2);
const pct = (n: number) => (100 * n).toFixed(1) + '%';
const signed = (n: number) => (n > 0 ? '+' : '') + fmt(n);
const glyph = (id: number) => cardName(id)[0] + '♠♥♦♣'[id & 3];
const cards = (h: number[]) =>
  h
    .slice()
    .sort((a, b) => b - a)
    .map(glyph)
    .join(' ');
const seat = (s: number) => (s ? 'IP' : 'OOP');
const handTag = (h: number[]) =>
  '<span class="xPill">' +
  h
    .slice()
    .sort((a, b) => b - a)
    .map(
      (id) =>
        '<span class="' + ([1, 2].includes(id & 3) ? 'red' : '') + '">' + glyph(id) + '</span>',
    )
    .join(' ') +
  '</span>';
const tag = (s: string) => '<span class="caption">' + s + '</span>';
const path = (line: string[]) =>
  line.length ? line.map((x) => esc(title(x))).join(' → ') : 'First to act';
const row = (a: string, b: string) =>
  '<div class="xSchedule"><span>' + a + '</span><b>' + b + '</b></div>';
const mix = (a: string[], p: number[]) =>
  a
    .map((x, i) => (p[i] >= 0.0005 ? title(x) + ' ' + pct(p[i]) : ''))
    .filter(Boolean)
    .join(' · ');
const bar = (p: number) =>
  '<div class="xBar"><div style="width:' + Math.min(100, Math.max(0, 100 * p)) + '%"></div></div>';
const stat = (label: string, value: string, caption: string, style = '', portion?: number) =>
  '<div class="' +
  style +
  '">' +
  tag(label) +
  '<strong class="xNumber">' +
  value +
  '</strong>' +
  (portion === undefined ? '' : bar(portion)) +
  '<p>' +
  caption +
  '</p></div>';
const header = (label: string, body: string, control = '') =>
  '<div class="xTitle"><div><h1>' +
  label +
  '</h1><p class="sub">' +
  body +
  '</p></div>' +
  control +
  '</div>';
const chooser = (id: string, label: string, items: string[], index: number) =>
  '<label>' +
  tag(label) +
  '<select id="' +
  id +
  '">' +
  items
    .map(
      (x, i) =>
        '<option value="' + i + '" ' + (i === index ? 'selected' : '') + '>' + esc(x) + '</option>',
    )
    .join('') +
  '</select></label>';
const onChoice = (id: string, run: (i: number) => void) => {
  $(id).onchange = () => run(($(id) as HTMLSelectElement).selectedIndex);
};
const modes = ['flop', 'turn', 'river', 'opponent', 'compress', 'menu', 'sizing', 'arena'] as const;
type Mode = (typeof modes)[number];
type Extra = StudyReport['mode'];
type Report<M extends Extra> = Extract<StudyReport, { mode: M }>;
type Examples = { [M in Extra]: Report<M>['config'] };

export function installStudy(
  initial: StudyReport | null,
  examples: Examples,
  openLegacy: (turn: boolean) => void,
  paint: (id: string, cards: string[]) => void,
) {
  const reports = new Map<Extra, StudyReport>();
  if (initial) reports.set(initial.mode, initial);
  const editor = $('xEditor') as HTMLDialogElement;
  let mode: Mode = 'river',
    worker: Worker | undefined,
    busy = false;
  let active = 0,
    group = 0,
    protectedMode = true,
    portableMode = true;
  let selectedHand = '';
  const extra = () => mode as Extra;
  function show(m: Mode, incoming?: StudyRequest['config']) {
    if (busy) cancel();
    mode = m;
    const legacy = m === 'turn' || m === 'river';
    if (legacy) openLegacy(m === 'turn');
    else
      for (const id of ['turnPage', 'riverPage', 'save', 'edit', 'tSave', 'tEdit'])
        $(id).hidden = true;
    $('studyPage').hidden = $('xSave').hidden = $('xEdit').hidden = legacy;
    for (const t of modes) $('tab' + title(t)).setAttribute('aria-pressed', String(m === t));
    if (legacy) return;
    txt('xError', '');
    const r = reports.get(extra());
    $('xReport').hidden = !r;
    if (incoming) {
      $('xReport').hidden = true;
      solve(incoming);
    } else if (r) draw(r);
    else solve(examples[extra()]);
  }
  for (const m of modes) $('tab' + title(m)).onclick = () => show(m);
  function pending(on: boolean) {
    busy = on;
    $('xProgress').hidden = !on || editor.open;
    for (const id of [
      'xSolve',
      'xReset',
      'xEdit',
      'xFile',
      'xJson',
      'xName',
      'xBudget',
      'xRecords',
    ])
      input(id).disabled = on;
    input('xSave').disabled = on || !reports.has(extra());
    $('xReport').inert = on;
    txt('xWait', on ? 'Solving…' : '');
  }
  function cancel() {
    worker?.terminate();
    worker = undefined;
    pending(false);
  }
  $('xStop').onclick = cancel;
  function fail(message: string) {
    pending(false);
    txt(editor.open ? 'xProblem' : 'xError', message);
    const r = reports.get(extra());
    if (r && !editor.open) draw(r);
  }
  function solve(config: StudyRequest['config']) {
    if (busy) return;
    txt('xProblem', '');
    txt('xError', '');
    pending(true);
    try {
      worker ??= new RiverWorker();
      worker.onmessage = ({ data }) => {
        if (data.error) {
          fail(data.error);
          return;
        }
        const r: StudyReport = data.report;
        reports.set(r.mode, r);
        pending(false);
        if (editor.open) editor.close();
        draw(r);
      };
      worker.onerror = () => {
        cancel();
        fail('The local worker could not finish. Try fewer hands and smaller betting menus.');
      };
      worker.postMessage({ mode, config });
    } catch (error) {
      fail((error as Error).message);
    }
  }
  function draw(r: StudyReport) {
    $('xReport').hidden = false;
    input('xSave').disabled = false;
    paint('xBoard', r.board.map(cardName));
    txt('xStreet', ['Flop', 'Turn', 'River'][r.board.length - 3] + ' board');
    txt(
      'xPotLabel',
      r.mode === 'flop' ? (r.kind === 'chance' ? 'Next pot' : 'Street pot') : 'Starting pot',
    );
    txt('xPot', r.mode === 'flop' ? r.pot : r.config.pot);
    txt('xStack', r.config.stack);
    txt(
      'xStats',
      r.iterations.toLocaleString() +
        ' iterations · ' +
        r.exploitability.toPrecision(3) +
        ' chips exploitability · ' +
        (r.mode === 'flop'
          ? r.storedDecisionCount.toLocaleString() +
            ' stored decisions of ' +
            r.decisionCount.toLocaleString()
          : r.backend === 'wasm'
            ? 'C++ / WebAssembly'
            : 'TypeScript'),
    );
    active = r.mode === 'opponent' ? r.initial : 0;
    group = 0;
    if (r.mode === 'menu') menu(r);
    if (r.mode === 'sizing') sizing(r);
    if (r.mode === 'arena') arena(r);
    if (r.mode === 'compress') compression(r);
    if (r.mode === 'opponent') opponent(r);
    if (r.mode === 'flop') flop(r);
  }
  const fine = (x: number) => x.toFixed(4);
  const upper = (x: number) => fine(Math.ceil(x * 1e4) / 1e4);
  const gap = (x: number) => (x > 0 && x < 0.0001 ? '<0.0001' : fine(x));
  const signedFine = (x: number) => (x > 0 ? '+' : '') + fine(x);
  function menu(r: Report<'menu'>) {
    const thresholds = [
      ...new Set(
        [0, 0.0001, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.02]
          .map((x) => +(x * r.config.pot).toPrecision(8))
          .concat(r.budget),
      ),
    ].sort((a, b) => a - b);
    html(
      'xContext',
      chooser('xSeat', 'Limit sizes for', ['OOP · First', 'IP · Second'], r.seat) +
        chooser(
          'mBudget',
          'Loss budget',
          thresholds.map((n) => n + ' chips'),
          thresholds.indexOf(r.budget),
        ),
    );
    onChoice('xSeat', (i) => solve({ ...r.config, seat: i as 0 | 1 }));
    onChoice('mBudget', (i) => {
      const budget = thresholds[i];
      const updated = { ...r, config: { ...r.config, budget }, budget, ...chooseMenu(r, budget) };
      reports.set('menu', updated);
      menu(updated);
      $('mBudget').focus();
    });
    const { chosen, full } = r;
    const label = (x: typeof chosen) => x.chips.join(' · ') || 'Check only';
    const state = (x: typeof chosen) =>
      x.maxLoss <= r.budget ? 'Pass' : x.minLoss > r.budget ? 'Too costly' : 'Unresolved';
    const first = r.rows.filter((x, i) => i === 0 || r.rows[i - 1].chips.length !== x.chips.length);
    const removed = full.chips.filter((x) => !chosen.chips.includes(x) && Number.isSafeInteger(x));
    const desc = r.minimal
      ? 'No smaller subset meets the loss budget.'
      : r.certified
        ? r.unresolved + ' smaller menus still need a tighter solve.'
        : 'No strategy cleared the bound. Keeping the full menu. Try more iterations.';
    const heading = r.minimal
      ? 'Smallest verified menu'
      : r.certified
        ? 'Verified menu'
        : 'Budget unresolved';
    const bounds = r.rows
      .map(
        (x) =>
          '<div class="mLine ' +
          (chosen.mask === x.mask ? 'mSelected' : '') +
          '"><b>' +
          label(x) +
          '</b><span>' +
          fine(x.floor) +
          '</span><span>' +
          fine(x.minLoss) +
          ' – ' +
          upper(x.maxLoss) +
          '</span><span>' +
          state(x) +
          '</span></div>',
      )
      .join('');
    html(
      'xBody',
      header(
        'Which bets earn their place?',
        seat(r.seat) +
          ' can always check. The other player keeps every option. All ' +
          r.rows.length +
          ' subsets were solved independently.',
      ) +
        '<div class="xCompare">' +
        stat(heading, label(chosen), desc, r.certified ? 'good' : 'warn') +
        stat(
          'Max loss · chips',
          upper(chosen.maxLoss),
          'Includes the uncertainty left in the solve. Budget ' + r.budget + '.',
          r.certified ? 'good' : 'warn',
        ) +
        stat(
          'Worst-case EV',
          fine(chosen.floor),
          'Full strategy guarantees ' + fine(full.floor) + ' chips against a perfect response.',
        ) +
        '</div>' +
        '<div class="xGrid"><div class="panel"><h2>Best guarantee by size count</h2><p class="sub">Each row shows the strongest floor at that count. Loss is measured in chips per starting deal.</p>' +
        '<div class="vRows">' +
        first
          .map(
            (x) =>
              '<div class="vItem ' +
              (x.mask === chosen.mask ? 'vActive' : '') +
              '"><div class="row"><strong>' +
              label(x) +
              '</strong><b>≤ ' +
              upper(x.maxLoss) +
              '</b></div>' +
              bar(x.maxLoss / Math.max(1e-10, ...first.map((y) => y.maxLoss))) +
              '</div>',
          )
          .join('') +
        '</div></div>' +
        '<div class="panel"><h2>How to play the menu</h2><p class="sub">' +
        (r.seat === 0 ? 'OOP acts first.' : 'IP acts after a check.') +
        ' Frequencies average over the hands that reach this decision.</p>' +
        Object.entries(chosen.frequencies)
          .map(([a, p]) => row(title(a), pct(p)) + bar(p))
          .join('') +
        (removed.length && chosen.chips.length
          ? '<div class="xHint">What if the opponent faces a bet you removed? Test the exact price against the closest remaining size.</div><div class="vControls">' +
            removed
              .map((x) => '<button data-wager="' + x + '">Test bet ' + x + ' →</button>')
              .join('') +
            '</div>'
          : '') +
        '</div></div>' +
        '<details><summary>Compare all ' +
        r.rows.length +
        ' menus</summary><div class="mLine"><b>Bets in chips</b><b>EV floor</b><b>Loss interval</b><b>Verdict</b></div>' +
        bounds +
        '<p>The lower endpoint bounds the cost even with perfect play in that menu. The upper endpoint bounds the cost of the returned strategy against a perfect response. The full menu also has a nonzero upper bound until the solve converges. Values are rounded for display.</p></details>',
    );
    for (const b of Array.from($('xBody').querySelectorAll<HTMLButtonElement>('[data-wager]'))) {
      b.onclick = () => {
        const { budget, seat, ...spot } = r.config;
        const betSizes: typeof spot.betSizes = [...spot.betSizes];
        betSizes[seat] = chosen.fractions;
        show('sizing', {
          ...spot,
          betSizes,
          line: seat === 0 ? [] : ['check'],
          total: Number(b.dataset.wager),
        });
      };
    }
  }

  function sizing(r: Report<'sizing'>) {
    const pretty = (s: string) => s.replace(/[shdc]/g, (c) => '♠♥♦♣'['shdc'.indexOf(c)]);
    const value = (x: number | null) => (x === null ? '—' : fmt(x));
    const delta = (x: number | null) => (x === null ? '—' : signed(x));
    const h = r.rows[active];
    html(
      'xContext',
      '<form id="wagerForm"><label>' +
        tag('Wager total') +
        '<input id="wager" min="1" max="' +
        r.config.stack +
        '" type="number" required step="1" value="' +
        r.config.total +
        '"></label><button>Re-solve</button></form>',
    );
    $('wagerForm').onsubmit = (e) => {
      e.preventDefault();
      solve({ ...r.config, total: input('wager').valueAsNumber });
    };
    const line = r.config.line.length ? path(r.config.line) + ' → ' : '';
    const stats =
      header(
        line + title(r.observed) + ' or ' + r.nearest + '?',
        seat(r.player) +
          ' responds. Both strategies are priced at the observed amount, with folding worth zero.',
      ) +
      '<div class="xCompare">' +
      stat(
        'Closest preset',
        value(r.mappedEV),
        'EV from reusing the response to ' + r.nearest + '.',
      ) +
      stat(
        'Observed size',
        value(r.exactEV),
        'EV after adding ' + r.observed + ' and solving again.',
      ) +
      stat(
        'EV change',
        delta(r.delta),
        'Chips per comparable visit. Coverage ' + pct(r.coverage) + '.',
        r.delta === null ? '' : r.delta >= 0 ? 'good' : 'warn',
      ) +
      '</div>';
    if (!h) {
      html(
        'xBody',
        stats +
          '<p class="xHint">No hands have enough support at this price. Try another amount.</p>',
      );
      return;
    }
    const options = chooser(
      'sCombo',
      'Inspect a hand',
      r.rows.map((x) => pretty(x.hand)),
      active,
    );
    const handInfo = r.actions
      .map(
        (a, i) =>
          '<div class="sRow"><b>' +
          title(a) +
          '</b><span>' +
          (h.mapped ? pct(h.mapped[i]) : '—') +
          '</span><strong>' +
          pct(h.exact[i]) +
          '</strong><span>' +
          signed(h.actionEV[i]) +
          '</span></div>',
      )
      .join('');
    html(
      'xBody',
      stats +
        '<div class="xGrid"><section class="panel"><div class="row"><h2>' +
        pretty(h.hand) +
        '</h2>' +
        options +
        '</div><p class="sub">Responses at the new price. The final column is EV in chips relative to folding.</p>' +
        '<div class="sRow sHead"><b>Action</b><b>Reused</b><b>New</b><b>EV</b></div>' +
        handInfo +
        '<p class="xHint">' +
        (h.mapped
          ? 'This hand changes by ' +
            delta(h.delta) +
            ' chips. It makes up ' +
            pct(h.weight) +
            ' of visits to the observed size.'
          : 'This hand lacks enough support at the nearest preset. It is excluded from the comparison.') +
        '</p></section>' +
        '<section class="panel"><h2>Where the difference comes from</h2><p class="sub">Largest contributions by visit frequency times EV change. Select a hand to inspect it.</p>' +
        r.rows
          .filter((x) => x.delta !== null)
          .slice(0, 5)
          .map(
            (x) =>
              '<button class="sChoice" data-hand="' +
              r.rows.indexOf(x) +
              '" aria-pressed="' +
              (x === h) +
              '"><b>' +
              pretty(x.hand) +
              '</b><span>' +
              pct(x.weight) +
              ' of visits</span><b>' +
              signedFine(x.delta! * x.weight) +
              '</b></button>',
          )
          .join('') +
        '</section></div><details><summary>What changes in the new tree?</summary><p>Riffle keeps all original bets. Only the specified decision gets the new size. The comparison holds the new opponent range and all later strategies fixed. It measures the cost of translating one response. It cannot predict how often real opponents choose that bet.</p>' +
        row('Original path probability', pct(r.base.reach)) +
        row('New path probability', pct(r.exact.reach)) +
        row('Original exploitability', gap(r.base.exploitability) + ' chips') +
        row('New exploitability', gap(r.exact.exploitability) + ' chips') +
        r.responseMap.map((x, i) => row('Original ' + r.baseActions[i], 'Use ' + x)).join('') +
        '<p>Rare paths can have inaccurate actions even when overall exploitability is low. Negative EV changes are possible.</p></details>',
    );
    const pick = (i: number) => {
      active = i;
      sizing(r);
    };
    onChoice('sCombo', (i) => {
      pick(i);
      $('sCombo').focus();
    });
    for (const b of Array.from($('xBody').querySelectorAll<HTMLButtonElement>('[data-hand]')))
      b.onclick = () => pick(Number(b.dataset.hand));
  }
  function arena(r: Report<'arena'>, i = 1, j = 0) {
    const options = [...new Set([0.9, 0.95, 0.975, 0.99, 0.995, 1, r.retain])].sort(
      (a, b) => a - b,
    );
    html(
      'xContext',
      chooser(
        'aTarget',
        'Keep at least',
        options.map((p) => +(100 * p).toFixed(3) + '%'),
        options.indexOf(r.retain),
      ),
    );
    onChoice('aTarget', (n) => solve({ ...r.config, retain: options[n] }));
    const names = ['Solver', 'Fewest groups', 'Protected mix'];
    const matchup = r.matrix[i][j],
      selected = r.profiles[i];
    const pure = r.profiles[1],
      safe = r.profiles[2];
    const lineup = r.profiles
      .map(
        (p, a) =>
          '<div class="aLabel">' +
          names[a] +
          '<small>' +
          (p.groups ? p.groups.join(' / ') + ' groups' : 'Full strategy') +
          '</small></div>' +
          r.matrix[a]
            .map(
              (m, b) =>
                '<button data-match="' +
                a +
                '-' +
                b +
                '" class="' +
                (m.edge < -0.00005 ? 'aNeg' : m.edge > 0.00005 ? 'aPos' : '') +
                '" aria-label="' +
                names[a] +
                ' against ' +
                names[b] +
                ', ' +
                signedFine(m.edge) +
                ' chips" aria-pressed="' +
                (a === i && b === j) +
                '">' +
                signedFine(m.edge) +
                '</button>',
            )
            .join(''),
      )
      .join('');
    const score = (n: number) => (n < 0.0001 ? n.toPrecision(3) : fine(n));
    html(
      'xBody',
      header(
        'How exploitable is each strategy?',
        r.deals.toLocaleString() +
          ' legal private deals · ' +
          r.hands.join(' × ') +
          ' hands · Both seats played on the same deals',
      ) +
        '<div class="xCompare">' +
        stat(
          'Fewest groups',
          gap(pure.exploitability),
          'Chips lost per deal to a perfect response, averaged across seats.',
          'warn',
        ) +
        stat(
          'Protected mix',
          gap(safe.exploitability),
          'Same test with mixed actions in each group.',
          safe.exploitability <= pure.exploitability ? 'good' : '',
        ) +
        stat(
          'Full strategy',
          score(r.exploitability),
          'The original solve sets the reference for both plans.',
        ) +
        '</div>' +
        '<div class="aGrid"><section class="panel"><h2>Head-to-head results</h2><p class="sub">Each cell shows the row’s edge in chips per deal against the column. Pick a matchup to see each seat.</p><div class="aMatrix"><span>Row ↓</span>' +
        names.map((n) => '<strong>' + n + '</strong>').join('') +
        lineup +
        '</div></section>' +
        '<section class="panel"><div class="row"><h2>' +
        names[i] +
        ' <small>vs</small> ' +
        names[j] +
        '</h2><strong class="aEdge">' +
        signedFine(matchup.edge) +
        '</strong></div>' +
        '<div class="aScores"><b>Seat</b><b>Match EV</b><b>EV floor</b></div>' +
        matchup.ev
          .map(
            (ev, a) =>
              '<div class="aScores"><strong>' +
              seat(a) +
              '</strong><span>' +
              fine(ev) +
              '</span><span>' +
              fine(selected.floorEV[a]) +
              '</span></div>',
          )
          .join('') +
        '<p class="xHint">The EV floor is what the row strategy keeps against an opponent who knows the strategy and plays the best response without seeing the cards.</p></section></div>' +
        '<div class="row vLink"><span>See which hands share a plan at ' +
        pct(r.retain) +
        ' retention.</span><button class="main" id="aRules">Explore groups →</button></div>' +
        '<details><summary>How the comparison works</summary><p>Each policy plays both seats against every other policy. The seat keeps its ranges and deal weights. The edge is the average EV in both seats minus half the starting pot. The three values above are exploitability, the average shortfall from half the pot against the strongest legal response. Every legal deal is counted using its weight. Only the specified board, ranges, bet menus and raise cap are covered.</p></details>',
    );
    for (const b of Array.from($('xBody').querySelectorAll<HTMLButtonElement>('[data-match]')))
      b.onclick = () => {
        const [a, c] = b.dataset.match!.split('-').map(Number);
        arena(r, a, c);
        ($('xBody').querySelector('[aria-pressed="true"]') as HTMLButtonElement)?.focus({
          preventScroll: true,
        });
      };
    $('aRules').onclick = () => {
      protectedMode = i !== 1;
      portableMode = false;
      selectedHand = '';
      show('compress', { ...r.config, seat: 0 });
    };
  }
  function compression(r: Report<'compress'>) {
    const targets = [...new Set([0.9, 0.95, 0.975, 0.99, 0.995, 1, r.retain])].sort(
      (a, b) => a - b,
    );
    html(
      'xContext',
      chooser('xSeat', 'Strategy', ['OOP · First', 'IP · Second'], r.seat) +
        chooser(
          'xTarget',
          'Keep at least',
          targets.map((x) => +(x * 100).toFixed(3) + '%'),
          targets.indexOf(r.retain),
        ),
    );
    onChoice('xSeat', (i) => solve({ ...r.config, seat: i as 0 | 1 }));
    onChoice('xTarget', (i) => solve({ ...r.config, retain: targets[i] }));
    const protectedPlan = r.protectedPlan;
    const { book, certificate, bytes, originalBytes } = r.portable;
    const compact = {
      ...certificate,
      ruleCount: book.rules.length,
      rules: book.rules.map((rule) => ({
        hands: rule.hands.map((h) => [cardId(h.slice(0, 2)), cardId(h.slice(2))]),
        plan: book.decisions.map((d, i) => ({
          ...d,
          mix: rule.rows[i].map((v) => v / (book.denominator || 1)),
        })),
      })),
    };
    const comp = portableMode ? compact : protectedMode ? protectedPlan : r;
    const count = comp.ruleCount;
    const allHands = comp.rules.flatMap((g) => g.hands.map(cards));
    const located = comp.rules.findIndex((g) => g.hands.some((h) => cards(h) === selectedHand));
    if (located >= 0) group = located;
    else if (group >= count) group = 0;
    const controls =
      '<div class="xControls"><button id="xPortable" aria-pressed="' +
      portableMode +
      '">Playbook</button><button id="xGuard" aria-pressed="' +
      (protectedMode && !portableMode) +
      '">Protected mix</button><button id="xPure" aria-pressed="' +
      !protectedMode +
      '">Fewest groups</button></div>';
    const status = comp.floorEV + 1e-8 >= protectedPlan.targetFloorEV;
    const retained =
      r.baseEV > 1e-9
        ? ((100 * comp.ev) / r.baseEV).toFixed(2) + '% of solver EV'
        : 'Target ' + fmt(r.targetEV) + ' chips';
    const desc = portableMode
      ? 'Hands with similar plans can share a group, even when they differ in strength. Both EV checks use the exported frequencies.'
      : protectedMode
        ? 'Splits similar hands until both EV tests pass. Smaller mixed plans may exist.'
        : 'Minimum contiguous groups for a fixed opponent and one pure plan per group.';
    const schedule = comp.rules[group].plan
      .map((step) => {
        const s = 'mix' in step ? mix(step.actions, step.mix) : title(step.action);
        return row(path(step.line), s);
      })
      .join('');
    html(
      'xBody',
      header('How much can you simplify?', desc, controls) +
        '<div class="xCompare">' +
        stat(
          'Strategy size',
          count + ' <small>groups</small>',
          r.handCount + ' hands across the full river tree',
        ) +
        stat(
          'Against solver',
          fmt(comp.ev) + ' <small>/ ' + fmt(r.baseEV) + '</small>',
          retained,
          'good',
          r.baseEV > 0 ? comp.ev / r.baseEV : 0,
        ) +
        stat(
          'Against best response',
          fmt(comp.floorEV) + ' <small>/ ' + fmt(r.originalFloorEV) + '</small>',
          status
            ? 'Passes the ' + fmt(protectedPlan.targetFloorEV) + ' chip floor.'
            : 'Below the ' + fmt(protectedPlan.targetFloorEV) + ' chip floor.',
          status ? 'good' : 'warn',
          r.originalFloorEV > 0 ? comp.floorEV / r.originalFloorEV : 0,
        ) +
        '</div>' +
        (portableMode
          ? '<div class="panel"><div class="row"><div><h2>' +
            (originalBytes / bytes).toFixed(1) +
            '× smaller JSON</h2><p>' +
            originalBytes.toLocaleString('en-US') +
            ' → ' +
            bytes.toLocaleString('en-US') +
            ' bytes · ' +
            (book.denominator ? 'Weights in units of 1/' + book.denominator : 'Full precision') +
            ' · Both EV checks passed</p></div><button id="xBook" class="main">Save playbook</button></div></div>'
          : '') +
        '<div class="panel"><div class="row"><h2>Find your hand</h2>' +
        chooser(
          'xFind',
          portableMode ? 'By playbook group' : 'Weakest to strongest',
          ['Select a hand', ...allHands],
          allHands.indexOf(selectedHand) + 1,
        ) +
        '</div>' +
        '<div class="xGroups">' +
        comp.rules
          .map(
            (g, i) =>
              '<button data-group="' +
              i +
              '" aria-pressed="' +
              (i === group) +
              '"><b>' +
              (i + 1) +
              '</b><small>' +
              g.hands.length +
              ' ' +
              (g.hands.length === 1 ? 'hand' : 'hands') +
              '</small></button>',
          )
          .join('') +
        '</div>' +
        '<div class="xSteps"><div>' +
        tag('Group ' + (group + 1)) +
        '<div class="xPills">' +
        comp.rules[group].hands
          .map((h) => (cards(h) === selectedHand ? '<mark>' + handTag(h) + '</mark>' : handTag(h)))
          .join('') +
        '</div></div><div>' +
        tag('After these actions · your play') +
        schedule +
        '</div></div>' +
        '<p class="xHint">' +
        (protectedMode
          ? 'The shortest pure plan uses ' +
            r.ruleCount +
            ' groups. Its EV is ' +
            fmt(r.floorEV) +
            ' chips if the opponent plays a perfect response. Protected plans allow mixed actions.'
          : 'A perfect response knows your strategy but cannot see your cards. Switch to Protected mix for a plan that also defends against that response.') +
        '</p></div>' +
        '<details><summary>How Riffle counts groups</summary><p>Pure and protected groups are consecutive in showdown order, breaking ties by card ID. Playbooks also try merging groups with similar actions and rounding the frequencies. The merge search can miss smaller plans. One plan describes what to do for every relevant betting sequence. The pure plan searches all such partitions. Best EV against the original opponent for each tested group count is shown below.</p>' +
        r.frontier.map((x) => row(x.count + ' groups', fmt(x.ev) + ' chips')).join('') +
        '<p>Both comparisons use the entire starting range. A group’s individual hands can lose more than the chosen limit. Displayed percentages are rounded. Export JSON for exact frequencies.</p></details>',
    );
    onChoice('xFind', (i) => {
      selectedHand = allHands[i - 1] ?? '';
      compression(r);
    });
    $('xPortable').onclick = () => {
      group = 0;
      portableMode = true;
      protectedMode = true;
      compression(r);
    };
    if (portableMode)
      $('xBook').onclick = () => {
        const link = document.createElement('a');
        link.download = 'riffle-playbook.json';
        link.href = URL.createObjectURL(
          new Blob([JSON.stringify(book)], { type: 'application/json' }),
        );
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      };
    $('xGuard').onclick = () => {
      portableMode = false;
      group = 0;
      protectedMode = true;
      compression(r);
    };
    $('xPure').onclick = () => {
      portableMode = false;
      group = 0;
      protectedMode = false;
      compression(r);
    };
    for (const b of Array.from($('xBody').querySelectorAll<HTMLButtonElement>('[data-group]')))
      b.onclick = () => {
        selectedHand = '';
        group = Number(b.dataset.group);
        compression(r);
      };
  }
  function opponent(r: Report<'opponent'>) {
    const h = r.rows[active],
      s = r.safety;
    const synthetic =
      typeof r.config.history === 'string'
        ? r.config.history.includes('demo-1')
        : r.config.history.length > 0 &&
          r.config.history.every((x) => x.handId.startsWith('demo-'));
    html(
      'xContext',
      chooser(
        'xHero',
        'Your hand · ' + seat(r.player),
        r.rows.map((h) => cards(h.hand)),
        active,
      ) +
        '<div>' +
        tag(synthetic ? 'Synthetic history' : 'Opponent') +
        '<strong>' +
        esc(r.opponent) +
        '</strong></div>',
    );
    onChoice('xHero', (i) => {
      active = i;
      opponent(r);
    });
    const nodes = r.nodes
      .filter((n) => n.samples > 0)
      .sort((a, b) => Number(b.active) - Number(a.active) || b.samples - a.samples);
    const evidence = nodes
      .map(
        (n) =>
          '<div class="xHeaders"><b>' +
          path(n.line) +
          '</b>' +
          tag(n.samples + ' hands · ' + (n.active ? 'Used' : 'Held out')) +
          '</div>' +
          n.actions
            .map((a, i) =>
              row(
                title(a) +
                  '<small>' +
                  n.counts[i] +
                  ' observed · 95% interval ' +
                  pct(n.intervals[i][0]) +
                  '–' +
                  pct(n.intervals[i][1]) +
                  '</small>',
                pct(n.baseline[i]) + ' → ' + pct(n.posterior[i]),
              ),
            )
            .join(''),
      )
      .join('');
    const col = (label: string, ev: number, p: number[], floor: number, style: string) =>
      stat(label, fmt(ev), mix(r.actions, p) + '<br>Range floor ' + fmt(floor), style);
    html(
      'xBody',
      header(
        'Is the read worth the risk?',
        r.historyCount +
          ' historical hands · ' +
          r.matchedNodes +
          ' adjusted decision' +
          (r.matchedNodes === 1 ? '' : 's') +
          ' · ' +
          path(r.config.line),
        '<button id="xImport">Import hands</button>',
      ) +
        '<div class="xCompare">' +
        col('Solver', h.baselineEV, h.baselineMix, s.baselineFloor, '') +
        col('Guarded', h.guardedEV, h.guardedMix, s.guardedFloor, 'good') +
        col(
          'Full response',
          h.adaptedEV,
          h.adaptedMix,
          s.adaptedFloor,
          s.adaptedFloor < s.baselineFloor - s.riskBudget ? 'warn' : '',
        ) +
        '</div>' +
        '<div class="xGrid"><section class="panel"><h2>Opponent tendencies</h2><p class="sub">Solver → fitted frequency. The model uses ' +
        r.priorWeight +
        ' prior observations and requires at least ' +
        r.minSamples +
        ' matching hands.</p>' +
        (evidence ||
          '<p class="xHint">No history matches the position and bet size. Riffle keeps the original strategy.</p>') +
        '</section><section class="panel"><h2>What if the read is wrong?</h2><p class="sub">Projected change in chips for ' +
        cards(h.hand) +
        ' at this decision.</p>' +
        row('Guarded · fitted opponent', signed(h.guardedGain)) +
        row(
          'Guarded · original opponent',
          h.guardedCostIfWrong === null ? 'Unknown' : signed(-h.guardedCostIfWrong),
        ) +
        row('Full · fitted opponent', signed(h.gain)) +
        row(
          'Full · original opponent',
          h.costIfWrong === null ? 'Unknown' : signed(-h.costIfWrong),
        ) +
        '<p class="xHint">The guarded strategy uses ' +
        pct(s.adaptationWeight) +
        ' of the full adjustment. It limits the extra worst-case loss across the starting range to ' +
        fmt(s.riskBudget) +
        ' chips.</p></section></div>' +
        '<details><summary>How to read these estimates</summary><p>Top values are this hand’s EV against the fitted model. The floor is the whole range’s starting EV against a perfect response. Those values cover different populations. Predictions depend on the historical sample. The opponent can change how they play.</p><p>Riffle learns river actions in similar bet-size bands. It shrinks raw observations toward the solved strategy and only changes a node when enough observations differ from the baseline. Intervals are for observed frequencies.</p></details>',
    );
    $('xImport').onclick = edit;
  }
  function flop(r: Report<'flop'>) {
    const d = r.decision;
    const next = (step: string) => solve({ ...r.config, line: [...r.line, step] });
    const crumb =
      '<div class="xTrail"><button data-to="0">Start</button>' +
      r.line
        .map(
          (a, i) =>
            '<span>›</span><button data-to="' + (i + 1) + '">' + esc(title(a)) + '</button>',
        )
        .join('') +
      '</div>';
    let content = '';
    if (d) {
      const h = d.rows[active],
        mass = d.rows.reduce((s, x) => s + x.mass, 0);
      html(
        'xContext',
        chooser(
          'xHero',
          'Your hand · ' + seat(d.player),
          d.rows.map((h) => cards(h.hand)),
          active,
        ),
      );
      onChoice('xHero', (i) => {
        active = i;
        flop(r);
      });
      const rootEV = fmt(r.ev[0]) + ' / ' + fmt(r.ev[1]);
      content =
        header(
          seat(d.player) + ' to act',
          'Select an action to follow the tree. Each hand has its own strategy.',
        ) +
        '<div class="xGrid"><section class="panel"><div class="row"><h2>' +
        cards(h.hand) +
        '</h2>' +
        tag('Frequency · EV in chips') +
        '</div>' +
        d.actions
          .map(
            (a, i) =>
              '<div class="xActions"><button class="main" data-play="' +
              i +
              '">' +
              title(a) +
              ' →</button><b>' +
              pct(h.mix[i]) +
              '</b><b>' +
              fmt(h.ev[i]) +
              '</b>' +
              bar(h.mix[i]) +
              '</div>',
          )
          .join('') +
        '</section>' +
        '<section class="panel"><h2>Entire ' +
        seat(d.player) +
        ' range</h2><p class="sub">' +
        d.rows.length +
        ' reachable combinations. Prior actions and card removal change the weights.</p>' +
        d.actions
          .map((a, i) =>
            row(title(a), pct(d.rows.reduce((s, x) => s + x.mass * x.mix[i], 0) / mass)),
          )
          .join('') +
        '<p class="xHint">Starting EV for OOP and IP is ' +
        rootEV +
        ' chips. The solve considers 45 legal turns and 44 legal rivers per private deal.</p></section></div>';
    } else if (r.kind === 'chance') {
      html(
        'xContext',
        '<strong>Deal the ' + (r.board.length === 3 ? 'turn' : 'river') + '</strong>',
      );
      const high = Math.max(...r.runouts.map((x) => x.ev[0])),
        low = Math.min(...r.runouts.map((x) => x.ev[0]));
      let grid = '';
      for (let s = 0; s < 4; s++)
        for (let rank = 12; rank >= 0; rank--) {
          const id = rank * 4 + s,
            row = r.runouts.find((c) => c.card === id);
          const shade = row ? (row.ev[0] - low) / (high - low || 1) : 0;
          grid += row
            ? '<button data-deal="' +
              cardName(id) +
              '" title="' +
              pct(row.probability) +
              ' · OOP ' +
              fmt(row.ev[0]) +
              ' · IP ' +
              fmt(row.ev[1]) +
              '" style="background:hsl(153 44% ' +
              (95 - shade * 29) +
              '%)"><span class="' +
              ([1, 2].includes(s) ? 'red' : '') +
              '">' +
              glyph(id) +
              '</span><small>' +
              fmt(row.ev[0]) +
              '</small></button>'
            : '<button disabled>×</button>';
        }
      content =
        '<div class="panel"><h1>Choose a ' +
        (r.board.length === 3 ? 'turn' : 'river') +
        ' card</h1><p class="sub">The numbers show OOP’s range EV in chips. Darker cards favor OOP. Hands are averaged over the entire range at this point.</p><div class="xRunouts">' +
        grid +
        '</div></div>';
    } else {
      txt('xContext', 'Hand complete');
      content =
        '<div class="panel"><h1>' +
        (r.kind === 'showdown' ? 'Showdown' : 'Fold') +
        '</h1><p class="sub">The hand is over. Select an earlier action above to try another line.</p></div>';
    }
    html(
      'xBody',
      (r.line.length ? crumb : '') +
        content +
        '<details><summary>Ranges and solve quality</summary><p>OOP starts with ' +
        esc(r.config.oop) +
        '. IP starts with ' +
        esc(r.config.ip) +
        '. The hand selector inspects one decision and does not lock a hand for the next player. Both ranges continue using the solved strategy.</p><p>Exploitability measures the mean gain from a best response over both seats at the root. A limited iteration count can leave individual decisions inaccurate. Change the ranges and iterations in Edit spot.</p></details>',
    );
    for (const b of Array.from(
      $('xBody').querySelectorAll<HTMLButtonElement>('[data-to],[data-play],[data-deal]'),
    ))
      b.onclick = () => {
        if (b.dataset.to !== undefined)
          solve({ ...r.config, line: r.line.slice(0, Number(b.dataset.to)) });
        else next(b.dataset.deal ?? d!.actions[Number(b.dataset.play)]);
      };
  }
  function fill(config: StudyRequest['config']) {
    let c = { ...config };
    $('xHistory').hidden = mode !== 'opponent';
    if ('opponent' in c) {
      const { opponent, history, riskBudget, ...rest } = c;
      input('xName').value = opponent;
      input('xBudget').value = String(riskBudget ?? c.pot * 0.01);
      input('xRecords').value =
        typeof history === 'string' ? history : JSON.stringify(history, null, 2);
      input('xFile').value = '';
      c = rest;
    }
    input('xJson').value = JSON.stringify(c, null, 2);
    txt(
      'xTitle',
      mode === 'opponent'
        ? 'Opponent history'
        : mode === 'flop'
          ? 'Edit flop'
          : mode === 'menu'
            ? 'Compare opening sizes'
            : mode === 'sizing'
              ? 'Add a river wager'
              : mode === 'arena'
                ? 'Edit arena'
                : 'Edit compression spot',
    );
    txt(
      'xHint',
      mode === 'flop'
        ? 'Bet sizes are pot fractions. Small ranges keep exact card enumeration tractable. Set line to [] to start at the flop.'
        : mode === 'opponent'
          ? 'Use completed river hands in the example format or observation CSV with handId, player, street, position, facing, facingSize, action, size.'
          : mode === 'menu'
            ? 'Seat 0 opens and seat 1 acts after a check. Set up to six distinct pot fractions for that seat. The loss budget is in chips per starting deal.'
            : mode === 'sizing'
              ? 'Use line for the actions before the new bet or raise. Total is the amount committed on this street after that action, including any earlier bets.'
              : mode === 'arena'
                ? 'Use a retention fraction between 0 and 1. Both players simplify independently. Small ranges and short menus solve faster.'
                : 'Set seat to 0 for OOP or 1 for IP. Retain is a fraction, such as 0.99.',
    );
    txt('xProblem', '');
  }
  function edit() {
    fill(reports.get(extra())?.config ?? examples[extra()]);
    editor.showModal();
  }
  $('xEdit').onclick = edit;
  $('xReset').onclick = () => fill(examples[extra()]);
  $('xCancel').onclick = () => editor.close();
  editor.onclose = () => {
    if (busy) cancel();
  };
  input('xFile').onchange = async () => {
    const file = input('xFile').files?.[0];
    if (file)
      try {
        input('xRecords').value = await file.text();
      } catch {
        txt('xProblem', 'Unable to read this file.');
      }
  };
  $('xForm').onsubmit = (event) => {
    event.preventDefault();
    try {
      const c = JSON.parse(input('xJson').value);
      if (mode === 'opponent')
        Object.assign(c, {
          opponent: input('xName').value.trim(),
          riskBudget: input('xBudget').valueAsNumber,
          history: input('xRecords').value,
        });
      solve(c);
    } catch (e) {
      txt('xProblem', (e as Error).message);
    }
  };
  $('xSave').onclick = () => {
    const report = reports.get(extra())!;
    const config = { ...report.config };
    if (report.mode === 'opponent')
      Object.assign(config, { hero: report.rows[active].hand.map(cardName).join(' ') });
    if ('history' in config) Reflect.deleteProperty(config, 'history');
    const link = document.createElement('a');
    link.download = 'riffle-' + mode + '.json';
    link.href = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify({
            ...report,
            config,
            ...(report.mode === 'opponent' ? { initial: active } : {}),
          }),
        ],
        { type: 'application/json' },
      ),
    );
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  show(initial?.mode ?? ($('tabTurn').getAttribute('aria-pressed') === 'true' ? 'turn' : 'river'));
}
