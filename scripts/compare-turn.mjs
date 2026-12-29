// From Riffle: node --import tsx scripts/compare-turn.mjs [iterations] [--validation] [--study] [--warm]
// Optional peer: npm install --ignore-scripts --no-save --package-lock=false poker-flopsolve@0.5.0
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ActionKind,
  NodeKind,
  defineSpot,
  solve,
  evaluateCards,
  formatCard,
  parseCard,
  formatCombo,
} from 'poker-flopsolve';
import { cardId, cardName, rankHand } from '../shared/analyzer.ts';
import { rangeFromText } from '../research/solver/river.ts';
import { solveTurn } from '../research/solver/turn.ts';

const peer = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve')), 'utf8'),
);
assert.equal(peer.version, '0.5.0');
const iterations = Number(process.argv[2] ?? 100);
assert.ok(Number.isSafeInteger(iterations) && iterations > 0);
const fixtures = [
  {
    name: 'paired',
    board: 'Ks 7h 7d 4c',
    pot: 100,
    stack: 100,
    oop: 'AA,QJs,76s',
    ip: 'AKs,77,T9s',
    bets: [[0.5], [1]],
    cap: [0, 0],
  },
  {
    name: 'draws',
    board: 'Ah Jh 8d 4s',
    pot: 80,
    stack: 80,
    oop: 'AA,AKs,T9s,65s',
    ip: '88,KQs,98s,65s',
    bets: [[0.5, 1], [0.75]],
    cap: [0, 0],
  },
  {
    name: 'raises',
    board: 'Qc Js Td 6h',
    pot: 80,
    stack: 240,
    oop: 'AA,KQs,98s',
    ip: 'QQ,AKs,TT',
    bets: [[0.5], [0.75]],
    cap: [1, 1],
  },
  {
    name: 'monotone',
    board: '9s 8s 7s 2s',
    pot: 60,
    stack: 150,
    oop: 'AA,KTs,66',
    ip: 'AKs,JJ,65s',
    bets: [[0.25], [0.5, 1.5]],
    cap: [0, 1],
  },
];

// Freeze menus and range strings, then change only the public cards. The
// alternate boards were selected after the turn discount schedule was set.
const alternate = ['Ac Qh 9d 4s', 'Kd 9c 6c 3h', '8d 8h Ts 2c', '7d Kh As Th'];
fixtures.push(
  ...fixtures.map((c, i) => ({ ...c, name: c.name + '-alternate', board: alternate[i] })),
);

// Additional out-of-sample boards, keeping the original menus and stacks.
// Python Random(70281), sample 4 cards from rank-major 23456789TJQKA × shdc.
if (process.argv.includes('--validation')) {
  const boards = [
    'Td 7s 7d Jc',
    'Jc Qh 5c 9s',
    '4s 9c 9h 6c',
    '8s Tc Js Kh',
    '5h 9s As Kd',
    '2c 8s Kh Qc',
    'Ah 2d Qs 4s',
    'Kc 2c Kh 8c',
  ];
  fixtures.forEach((c, i) => {
    c.board = boards[i];
    c.name += '-validation';
  });
}

const key = (hand) => hand.map(cardName).sort().join('');
const near = (a, b) =>
  assert.ok(Math.abs(a - b) < 1e-8, Math.abs(a - b) + ' chip difference, ' + a + ' vs ' + b);

// Read both policies over the same public tree. Disable suit folding to inspect
// all 48 river cards. The peer numbers its bets cumulatively across streets.
function exportTree(spot, ours, other) {
  const { tree: t, players, runouts, chipScale } = other.spot;
  assert.deepEqual(spot.board.map(cardName), other.spot.board.map(formatCard));
  assert.deepEqual(runouts.counts, [1, 48]);
  const rivers = Array.from({ length: 48 }, (_, i) =>
    cardId(formatCard(runouts.cards[1][i * 5 + 4])),
  );
  assert.equal(new Set([...spot.board, ...rivers]).size, 52);
  const order = players.map(({ combos, weights }, p) => {
    const indices = new Map(
      Array.from(combos, (id, i) => [formatCombo(id).match(/../g).sort().join(''), i]),
    );
    assert.equal(indices.size, spot.ranges[p].length);
    return spot.ranges[p].map(({ hand, weight }) => {
      const i = indices.get(key(hand));
      assert.equal(weight, weights[combos[i]]);
      return i;
    });
  });
  let decisions = 0;
  const deals = [];
  function visit(n, path, b, paid) {
    const edge = t.firstEdge[n];
    if (t.kind[n] === NodeKind.Chance) {
      assert.equal(t.numEdges[n], 1);
      const sunk = (t.pot[n] / chipScale - spot.pot) / 2;
      const expected = ours.runouts(path);
      assert.equal(expected.length, 48);
      const deal = {
        expected,
        totals: new Map(),
        rivers: rivers.map((card, i) =>
          visit(t.edgeChild[edge], [...path, cardName(card)], i, sunk),
        ),
      };
      deals.push(deal);
      return deal;
    }
    const river = b === undefined ? undefined : rivers[b];
    if (t.kind[n] !== NodeKind.Decision) {
      const showdown = t.kind[n] === NodeKind.TerminalShowdown;
      if (showdown) assert.notEqual(river, undefined);
      return { showdown, river, amount: t.payoff[n] / chipScale };
    }
    decisions++;
    const p = t.player[n],
      k = t.numEdges[n];
    const labels = Array.from({ length: k }, (_, a) => {
      const kind = t.edgeAction[edge + a];
      if (kind <= ActionKind.Call) return ['fold', 'check', 'call'][kind];
      return (
        (t.edgeAction[edge] === ActionKind.Fold ? 'raise to ' : 'bet ') +
        (t.edgeTarget[edge + a] / chipScale - paid)
      );
    });
    const { combos, probs } = other.strategyAt(n, b ?? 0);
    assert.deepEqual(combos, players[p].combos);
    const theirs = order[p].map((i) => probs.slice(i * k, (i + 1) * k));
    const view = ours.inspect(path);
    assert.equal(p, view.player);
    assert.deepEqual(view.actions, labels);
    const rows = new Map(view.rows.map((row) => [key(row.hand), row]));
    const oursHere = spot.ranges[p].map(({ hand }) => {
      if (hand.includes(river)) return Array(k).fill(0);
      const mix = rows.get(key(hand))?.mix;
      assert.ok(mix, 'missing ' + key(hand) + ' after ' + path.join(' '));
      near(
        mix.reduce((s, v) => s + v, 0),
        1,
      );
      return mix;
    });
    const children = labels.map((label, a) =>
      visit(t.edgeChild[edge + a], [...path, label], b, paid),
    );
    const offset = labels[0] === 'fold' ? Math.abs(children[0].amount) : t.pot[n] / (2 * chipScale);
    return { p, policies: [oursHere, theirs], children, rows, offset };
  }
  const root = visit(0, [], undefined, 0);
  assert.equal(ours.decisionCount, decisions);
  return { root, rivers, decisions, deals };
}

// Scalar exhaustive evaluation independent of training. At each own decision
// maximize only after summing over hidden opponent hands. The responder can
// condition on the river at river decisions, never at a turn decision.
function audit(spot, { root, rivers, deals }, index) {
  const average = [],
    best = [],
    riverOnly = [];
  const ranks = spot.ranges.map((range) =>
    range.map(({ hand }) => {
      const table = [];
      for (const river of rivers) {
        if (hand.includes(river)) continue;
        const cards = [...spot.board, ...hand, river];
        table[river] = rankHand(cards);
        assert.equal(table[river], evaluateCards(cards.map(cardName).map(parseCard)));
      }
      return table;
    }),
  );
  for (const p of [0, 1]) {
    const q = 1 - p,
      opp = spot.ranges[q];
    let mass = 0,
      ev = 0,
      br = 0,
      riverGain = 0;
    for (const [i, { hand, weight }] of spot.ranges[p].entries()) {
      const initial = opp.map((o) => (o.hand.some((c) => hand.includes(c)) ? 0 : o.weight));
      for (const w of initial) mass += weight * w;
      function walk(node, reach, ownWeight) {
        if (node.rivers) {
          let v = 0,
            r = 0;
          for (const [k, river] of rivers.entries()) {
            if (hand.includes(river)) continue;
            const next = reach.map((w, j) => (opp[j].hand.includes(river) ? 0 : w / 44));
            const [gain, response] = walk(node.rivers[k], next, ownWeight);
            if (index === 0 && p === 0) {
              const total = node.totals.get(river) ?? { mass: 0, value: 0 };
              total.mass += ownWeight * next.reduce((s, x) => s + x, 0);
              total.value += ownWeight * gain;
              node.totals.set(river, total);
            }
            // Let the responder optimize on the river only, keeping all
            // earlier decisions fixed. Own reach and river chance each
            // enter once. This isolates how much of the gap comes later.
            riverGain += ownWeight * (response - gain);
            v += gain;
            r += response;
          }
          return [v, r];
        }
        if (!node.children) {
          let value = 0;
          for (const [j, w] of reach.entries()) {
            if (!w) continue;
            const sign = node.showdown
              ? Math.sign(ranks[p][i][node.river] - ranks[q][j][node.river])
              : p === 0
                ? 1
                : -1;
            value += w * sign * node.amount;
          }
          return [value, value];
        }
        const own = node.p === p,
          // For a crossed profile the first index plays OOP and the second IP.
          mix = node.policies[Array.isArray(index) ? index[node.p] : index];
        let v = 0,
          r = own ? -Infinity : 0;
        for (const [a, child] of node.children.entries()) {
          const next = own ? reach : reach.map((w, j) => w * mix[j][a]);
          const [gain, response] = walk(child, next, own ? ownWeight * mix[i][a] : ownWeight);
          if (index === 0 && own) {
            const row = node.rows.get(key(hand));
            const compatible = reach.reduce((s, x) => s + x, 0);
            near(row.mass, compatible * ownWeight);
            // Compare weighted EVs so extremely rare lines don't divide by tiny numbers.
            near((row.ev[a] - node.offset) * compatible, gain);
          }
          v += own ? mix[i][a] * gain : gain;
          r = own ? Math.max(r, response) : r + response;
        }
        return [v, r];
      }
      const [value, response] = walk(root, initial, weight);
      ev += weight * value;
      br += weight * response;
    }
    riverOnly.push(riverGain / mass);
    average.push(spot.pot / 2 + ev / mass);
    best.push(spot.pot / 2 + br / mass);
    assert.ok(riverOnly[p] >= -1e-8 && best[p] + 1e-8 >= average[p] + riverOnly[p]);
  }
  if (index === 0)
    for (const { expected, totals } of deals) {
      const mass = Array.from(totals.values()).reduce((s, x) => s + x.mass, 0);
      for (const { card, probability, ev, pot } of expected) {
        const t = totals.get(card);
        near(probability, t.mass / mass);
        near((ev[0] - pot / 2) * t.mass, t.value);
        near(ev[0] + ev[1], pot);
      }
    }
  near(average[0] + average[1], spot.pot);
  // The value of the game is bounded by each opponent's best response.
  return {
    oopEv: average[0],
    riverOnlyGap: (riverOnly[0] + riverOnly[1]) / 2,
    oopDeviation: best[0] - average[0],
    ipDeviation: best[1] - average[1],
    exploitability: (best[0] + best[1] - spot.pot) / 2,
    lower: spot.pot - best[1],
    upper: best[0],
  };
}

for (const { name, board, pot, stack, oop, ip, bets, cap } of fixtures) {
  const cards = board.split(' ').map(cardId);
  const menu = (i) => ({ betSizes: [bets[i], bets[i]], raiseSizes: [1], maxRaises: cap[i] });
  const spot = {
    board: cards,
    pot,
    stack,
    ranges: [rangeFromText(oop, cards), rangeFromText(ip, cards)],
    ...menu(0),
    river: menu(1),
  };
  const reference = defineSpot({
    board,
    pot,
    stack,
    oop,
    ip,
    betSizes: bets,
    raiseSizes: [1],
    maxRaises: cap.map((x) => x + 1),
    allowAllIn: false,
    isomorphism: false,
  });
  const other = solve(reference, { iterations, workers: 1, precision: 'f64', algorithm: 'dcfr' });
  const schedules = process.argv.includes('--study')
    ? ['classic', 'warm']
    : [process.argv.includes('--warm') ? 'warm' : 'classic'];
  for (const schedule of schedules) {
    const ours = solveTurn(spot, iterations, { schedule });
    assert.equal(ours.iterations, iterations);
    assert.equal(other.iterations, iterations);
    assert.equal(other.workers, 1);
    const exported = exportTree(spot, ours, other);
    const riffle = audit(spot, exported, 0),
      flopsolve = audit(spot, exported, 1);
    near(riffle.lower, ours.floorEV[0]);
    near(pot - riffle.upper, ours.floorEV[1]);
    near(riffle.oopEv, ours.ev[0]);
    near(pot - riffle.oopEv, ours.ev[1]);
    near(riffle.exploitability, ours.exploitability);
    near(flopsolve.oopEv, other.evChips(0) + pot / 2);
    near(flopsolve.exploitability, other.exploitability());
    assert.ok(
      Math.max(riffle.lower, flopsolve.lower) <= Math.min(riffle.upper, flopsolve.upper) + 1e-8,
    );
    // Both agents take each seat against the other. Duplicate every
    // compatible weighted deal rather than sampling two different runs.
    const asOop = audit(spot, exported, [0, 1]).oopEv;
    const asIp = pot - audit(spot, exported, [1, 0]).oopEv;
    const paired = { oop: asOop, ip: asIp, edge: (asOop + asIp - pot) / 2 };
    assert.ok(
      paired.edge >= -riffle.exploitability - 1e-8 &&
        paired.edge <= flopsolve.exploitability + 1e-8,
    );
    console.log(
      JSON.stringify({
        paired,
        schedule,
        panel: process.argv.includes('--validation') ? 'validation' : 'development',
        name,
        board,
        iterations,
        pot,
        decisions: exported.decisions,
        combos: spot.ranges.map((r) => r.length),
        riffle,
        flopsolve,
      }),
    );
  }
}
