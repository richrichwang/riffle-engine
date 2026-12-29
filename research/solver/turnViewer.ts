/// <reference types="vite/client" />
import { cardName, rankHand, categoryOf } from '../../shared/analyzer.js';
import { createDrill } from './practice.js';
import { compressRivers, simplifyRivers } from './shortcuts.js';
import type { TurnConfig, TurnReport } from './turnLab.js';
import RiverWorker from './worker?worker&inline';

const $ = (id: string) => document.getElementById(id)!;
const input = (id: string) => $(id) as HTMLInputElement;
const select = (id: string) => $(id) as HTMLSelectElement;
const say = (id: string, text: string) => ($(id).textContent = text);
const glyph = (card: number) => cardName(card)[0] + '♠♥♦♣'[card & 3];
const red = (c: number) => [1, 2].includes(c & 3);
const pretty = (s: string) => s[0].toUpperCase() + s.slice(1);
const percent = (x: number) => (100 * x).toFixed(1) + '%';
const chips = (x: number) => (Math.abs(x) < 0.005 ? '0.00' : x.toFixed(2));
const names = [
  'High card',
  'One pair',
  'Two pair',
  'Three of a kind',
  'Straight',
  'Flush',
  'Full house',
  'Four of a kind',
  'Straight flush',
];
const colors = ['#506577', '#2055c5', '#bd471c', '#804696', '#096e61', '#9b680a'];
const color = (i: number) => colors[i] ?? 'hsl(' + ((i * 137) % 360) + ' 55% 34%)';
const sorted = (hand: number[]) => [...hand].sort((a, b) => b - a);

export function installMap(
  initial: TurnReport | null,
  example: TurnConfig,
  paint: (id: string, cards: string[]) => void,
) {
  const pick = select('tPick'),
    line = select('tLine');
  const editor = $('tEditor') as HTMLDialogElement;
  let worker: Worker | undefined;
  let busy = false;
  let report: TurnReport;
  let focus: TurnReport['hands'][number];
  let plan: ReturnType<typeof simplifyRivers>;
  let selected = 0;
  let drilling = false,
    answered = false;
  let session: ReturnType<typeof createDrill>;
  let total = 0,
    correct = 0;

  function page(turn: boolean) {
    $('turnPage').hidden = !turn;
    $('riverPage').hidden = turn;
    for (const id of ['tSave', 'tEdit']) $(id).hidden = !turn;
    for (const id of ['save', 'edit']) $(id).hidden = turn;
    $('tabTurn').setAttribute('aria-pressed', String(turn));
    $('tabRiver').setAttribute('aria-pressed', String(!turn));
    if (turn && !report && !busy) solve(example);
  }

  function load(r: TurnReport) {
    report = r;
    const { config: c } = report;
    $('tOverview').hidden = false;
    paint('tBoard', report.board.map(cardName));
    pick.replaceChildren(
      ...r.hands.map((h, i) => new Option(sorted(h.hand).map(glyph).join(' '), String(i))),
    );
    pick.selectedIndex = r.initial;
    line.replaceChildren(
      ...r.playableLines.map((l, i) => new Option(l.map(pretty).join(' → '), String(i))),
    );
    restoreLine();
    say('tPot', String(r.riverPot));
    say('tStack', String(c.stack - (r.riverPot - c.pot) / 2));
    say(
      'tStats',
      r.iterations.toLocaleString() +
        ' iterations · ' +
        r.decisionCount.toLocaleString() +
        ' decision nodes · ' +
        r.exploitability.toPrecision(3) +
        ' chips exploitability',
    );
    say(
      'tInfo',
      'Starting pot ' +
        c.pot +
        ' with ' +
        c.stack +
        ' behind. Out of position (OOP) holds ' +
        c.oop +
        '. In position (IP) holds ' +
        c.ip +
        '. The two starting EVs are ' +
        r.ev.map(chips).join(' and ') +
        ' chips.',
    );
    choose();
  }
  function restoreLine() {
    if (report)
      line.selectedIndex = report.playableLines.findIndex(
        (l) => l.join() === report.config.line.join(),
      );
  }
  function choose() {
    focus = report.hands[pick.selectedIndex];
    plan = simplifyRivers(report.board, focus.hand, focus.cases);
    paint('tCards', sorted(focus.hand).map(cardName));
    const root =
      report.player === 0 && report.root.rows.find((r) => r.hand.join() === focus.hand.join());
    say(
      'tRoot',
      root
        ? 'Turn strategy  ·  ' +
            report.root.actions
              .map((a, i) => pretty(a) + ' ' + percent(root.mix[i]))
              .join('   /   ')
        : 'In position · OOP acts first on the turn',
    );
    const reach = focus.reachProbability;
    $('tReach').classList.toggle('rare', reach < 0.001);
    say(
      'tReach',
      reach < 0.001
        ? 'Rare line for this hand (<0.1%). Treat values with caution.'
        : percent(reach) + ' reach with this hand · ' + focus.cases.length + ' rivers',
    );
    const { rule, fixed, exceptions } = plan;
    const acts = report.actions;
    const c = compressRivers(report.board, focus.hand, focus.cases);
    const parts = c.overrides.map((o) => glyph(o.card) + ' → ' + acts[o.action]);
    if (c.condition) parts.push('If ' + c.condition + ', ' + acts[c.yes]);
    parts.push((parts.length ? 'Otherwise, ' : 'Always ') + acts[c.no]);
    say('tCompact', parts.join('. ') + '.');
    say(
      'tRetention',
      c.ruleCount +
        ' clauses · ' +
        chips(c.ev) +
        ' of ' +
        chips(c.solverEV) +
        ' chips' +
        (c.retention === null ? '' : ' · ' + (c.retention * 100).toFixed(2) + '%'),
    );
    say(
      'tRule',
      rule.yes === rule.no
        ? 'Always ' + acts[rule.yes] + '.'
        : pretty(acts[rule.yes]) + ' if ' + rule.condition + '. Otherwise, ' + acts[rule.no] + '.',
    );
    const misses = exceptions.filter((m) => m.loss >= 0.01).slice(0, 3);
    say('tFixedLabel', 'Always ' + acts[fixed.yes]);
    say('tFixed', chips(fixed.loss));
    say('tLoss', chips(rule.loss));
    say('tPlusLabel', 'Rule + ' + misses.length + ' ' + (misses.length === 1 ? 'card' : 'cards'));
    say('tPlus', chips(Math.max(0, rule.loss - misses.reduce((s, m) => s + m.cost, 0))));
    say(
      'tBaseline',
      'Average chips lost versus choosing the highest EV on every river. Lower is better.',
    );
    $('tMisses').replaceChildren();
    for (const m of misses) {
      const b = document.createElement('button');
      b.innerHTML =
        '<b class="' +
        (red(m.card) ? 'red' : '') +
        '">' +
        glyph(m.card) +
        '</b><span>' +
        pretty(acts[m.action]) +
        ' → ' +
        pretty(acts[m.best]) +
        '</span><b>' +
        chips(m.loss) +
        '</b>';
      b.onclick = () => {
        inspect(m.card);
        if (window.innerWidth <= 740) $('tDecision').scrollIntoView({ block: 'nearest' });
      };
      $('tMisses').append(b);
    }
    if (!misses.length) say('tMisses', 'Every card is within 0.01 chips of the best action.');
    $('tLegend').innerHTML = acts
      .map((a, i) => '<span><i style="background:' + color(i) + '"></i>' + pretty(a) + '</span>')
      .join('');
    $('tGrid').replaceChildren();
    for (let s = 0; s < 4; s++) {
      const tag = document.createElement('span');
      tag.className = 'suit' + (red(s) ? ' red' : '');
      tag.textContent = '♠♥♦♣'[s];
      $('tGrid').append(tag);
      for (let rank = 12; rank >= 0; rank--) {
        const id = rank * 4 + s,
          m = exceptions.find((x) => x.card === id);
        const b = document.createElement('button');
        b.textContent = m ? cardName(id)[0] : '×';
        b.title = glyph(id) + ' · ' + (m ? pretty(acts[m.best]) : 'Blocked or unreachable');
        b.setAttribute('aria-label', b.title);
        b.dataset.card = cardName(id);
        if (m) {
          b.style.setProperty('--cell', color(m.best));
          b.classList.toggle('miss', m.loss >= 0.01);
          b.onclick = () => inspect(id);
        } else b.disabled = true;
        $('tGrid').append(b);
      }
    }
    drill(false);
    inspect(exceptions[0].card);
  }
  function inspect(card: number) {
    selected = card;
    const row = focus.cases.find((x) => x.card === card)!;
    const m = plan.exceptions.find((x) => x.card === card)!;
    const acts = report.actions;
    for (const b of Array.from($('tGrid').querySelectorAll('button:enabled')))
      b.setAttribute('aria-pressed', String(b.getAttribute('data-card') === cardName(card)));
    $('tCard').innerHTML =
      '<span class="' +
      (red(card) ? 'red' : '') +
      '">' +
      glyph(card) +
      '</span> · ' +
      pretty(acts[m.best]);
    say('tProb', (row.probability * 100).toFixed(2) + '% chance');
    say(
      'tMade',
      names[categoryOf(rankHand([...report.board, ...focus.hand, card]))] +
        ' · Solver mix and EV in chips',
    );
    $('tValues').innerHTML = acts
      .map(
        (a, i) =>
          '<div class="row"><span>' +
          pretty(a) +
          ' &nbsp;<small>' +
          percent(row.mix[i]) +
          '</small></span><b>' +
          chips(row.ev[i]) +
          '</b></div><div class="track"><div style="width:' +
          percent(row.mix[i]) +
          ';background:' +
          color(i) +
          '"></div></div>',
      )
      .join('');
    say(
      'tComment',
      m.loss < 0.01
        ? 'The rule says ' + acts[m.action] + '. That’s within 0.01 chips of the best action.'
        : 'The rule says ' +
            acts[m.action] +
            '. Choosing ' +
            acts[m.best] +
            ' instead gains ' +
            chips(m.loss) +
            ' chips on this card.',
    );
  }

  function drill(on: boolean) {
    drilling = on;
    $('tCompactPanel').hidden = $('tExplore').hidden = $('tRuleArea').hidden = on;
    $('tExercise').hidden = !on;
    say('tDrill', on ? 'Show map' : 'Quiz me');
    const path = (report.config.riverLine ?? [])
      .map(pretty)
      .concat((report.player ? 'IP' : 'OOP') + ' to act');
    say(
      'tLineInfo',
      path.join(' → ') +
        (on ? ' · Missed cards return for review.' : ' · Select a card to inspect the best play.'),
    );
    if (on) {
      session = createDrill(focus.cases);
      correct = total = 0;
      deal();
    } else $('tDecision').hidden = false;
  }
  function deal() {
    const row = session.next();
    say('tDrillLabel', row.review ? 'Review a miss' : 'River drill');
    paint('tTrialCard', [cardName(row.card)]);
    answered = false;
    $('tNext').hidden = true;
    $('tDecision').hidden = true;
    say('tRecord', correct + ' / ' + total + ' correct');
    say('tResult', 'Which action earns the most chips?');
    $('tOptions').replaceChildren(
      ...report.actions.map((a, i) => {
        const b = document.createElement('button');
        b.textContent = pretty(a);
        b.onclick = () => {
          if (answered) return;
          answered = true;
          const result = session.grade(i);
          const { loss } = result;
          total = result.total;
          correct = result.correct;
          say(
            'tResult',
            loss <= 0.01
              ? 'Correct · Within 0.01 chips of best.'
              : chips(loss) + ' chips below best. We’ll revisit this card.',
          );
          say('tRecord', correct + ' / ' + total + ' correct');
          b.className = 'main';
          $('tNext').hidden = $('tDecision').hidden = false;
          inspect(row.card);
        };
        return b;
      }),
    );
  }
  $('tDrill').onclick = () => drill(!drilling);
  $('tNext').onclick = deal;
  pick.onchange = choose;
  line.onchange = () =>
    solve({
      ...report.config,
      line: report.playableLines[line.selectedIndex],
      hero: focus.hand.map(cardName).join(' '),
    });
  $('tSave').onclick = () => {
    const state = {
      ...report,
      initial: pick.selectedIndex,
      config: { ...report.config, hero: focus.hand.map(cardName).join(' ') },
      shortcut: plan,
      compression: compressRivers(report.board, focus.hand, focus.cases),
      selected: cardName(selected),
    };
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(state)], { type: 'application/json' }),
    );
    link.download = 'riffle-turn.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  let draft: TurnConfig;
  function fill(c: TurnConfig) {
    draft = c;
    const fields = {
      b: c.board,
      h: c.hero ?? '',
      p: c.pot,
      s: c.stack,
      o: c.oop,
      i: c.ip,
      bo: c.betSizes[0],
      bi: c.betSizes[1],
      ro: c.river.betSizes[0],
      ri: c.river.betSizes[1],
      l: c.line,
      a: c.riverLine ?? [],
      n: c.iterations,
      g: c.targetExploitability ?? '',
    };
    for (const [k, v] of Object.entries(fields))
      input('t' + k).value = Array.isArray(v) ? v.join(', ') : String(v);
    say('tError', '');
  }
  $('tEdit').onclick = () => {
    fill(report ? { ...report.config, hero: sorted(focus.hand).map(cardName).join(' ') } : example);
    editor.showModal();
  };
  $('tReset').onclick = () => fill(example);
  $('tCancel').onclick = () => editor.close();
  editor.onclose = () => {
    if (busy) {
      worker?.terminate();
      worker = undefined;
      pending(false);
    }
  };
  function pending(on: boolean) {
    busy = on;
    for (const id of ['tEdit', 'tSolve', 'tReset', 'tLine', 'tPick']) input(id).disabled = on;
    input('tSave').disabled = on || !report;
    for (const el of Array.from(editor.querySelectorAll<HTMLInputElement>('input,textarea')))
      el.disabled = on;
    say('tWait', on ? 'Solving locally…' : '');
    say('tState', on ? 'Solving turn and rivers locally…' : '');
  }
  function fail(message: string) {
    pending(false);
    restoreLine();
    say(editor.open ? 'tError' : 'tState', message);
  }
  function solve(c: TurnConfig) {
    if (busy) return;
    pending(true);
    say('tError', '');
    try {
      worker ??= new RiverWorker();
      worker.onmessage = ({ data }) => {
        if (data.error) {
          fail(data.error);
          return;
        }
        load(data.report);
        pending(false);
        if (editor.open) editor.close();
      };
      worker.onerror = () => {
        worker?.terminate();
        worker = undefined;
        fail('Could not run the worker. Open this file in a browser with local scripts enabled.');
      };
      worker.postMessage({ mode: 'turn', config: c });
    } catch (e) {
      fail((e as Error).message);
    }
  }
  $('tForm').onsubmit = (e) => {
    e.preventDefault();
    const f = (key: string) => input('t' + key).value.trim();
    const list = (key: string) =>
      f(key)
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
    const bets = (key: string) => list(key).map(Number);
    solve({
      ...draft,
      board: f('b'),
      hero: f('h'),
      pot: +f('p'),
      stack: +f('s'),
      oop: f('o'),
      ip: f('i'),
      betSizes: [bets('bo'), bets('bi')],
      river: { ...draft.river, betSizes: [bets('ro'), bets('ri')] },
      line: list('l'),
      riverLine: list('a'),
      iterations: +f('n'),
      targetExploitability: f('g') ? +f('g') : undefined,
    });
  };
  $('tOverview').hidden = true;
  if (initial) load(initial);
  page(!!initial);
  return page;
}
