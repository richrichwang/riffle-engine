// node --import tsx scripts/compare-flop.mjs [iterations] [--study] [--only=name] [--peer=N] [--no-sharing] [--trace-turn] [--adaptive]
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
import { solveFlopConfig } from '../research/solver/flop.ts';
import example from '../research/solver/flop-example.json' with { type: 'json' };

const peer = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve')), 'utf8'),
);
assert.equal(peer.version, '0.5.0');
const iterations = Number(process.argv[2] ?? 40);
assert.ok(Number.isSafeInteger(iterations) && iterations > 0);
const peerIterations = Number(
  process.argv.find((x) => x.startsWith('--peer='))?.slice(7) ?? iterations,
);
assert.ok(Number.isSafeInteger(peerIterations) && peerIterations > 0);
const suitIsomorphism = !process.argv.includes('--no-sharing');
const fixtures = [
  ['sample', example],
  [
    'paired',
    {
      ...example,
      board: 'Ks 7h 7d',
      stack: 100,
      oop: 'KcKh,AsQh,8h8c,4s3s',
      ip: 'AdKd,7s6s,QsQd,9hTh',
      maxRaises: 1,
      raiseSizes: [1],
    },
  ],
];
// Additional cases vary texture, stack, blocker overlap, weights and suit reuse.
// Preserve both original examples in every full panel.
if (process.argv.includes('--study'))
  fixtures.push(
    [
      'monotone',
      { ...example, board: 'Ah 8h 4h', stack: 150, oop: 'KQs,76s:50%', ip: 'QJs:25%,T9s' },
    ],
    [
      'connected',
      {
        ...example,
        board: '9s 8d 7c',
        stack: 100,
        oop: 'ThJh,AsAd,7h7d,6d6h',
        ip: 'AhAc,TdTc,9c7s,Ts6s',
      },
    ],
    [
      'dry',
      {
        ...example,
        board: 'Ac 6d 2s',
        stack: 100,
        oop: 'AhQh,As9s:50%,5d4d,KdKs',
        ip: 'AhJh,AdTc,6s6c:25%,5s4s',
      },
    ],
    [
      'broadway',
      {
        ...example,
        board: 'Kd Qc Js',
        stack: 250,
        oop: 'AsTd,KcKh,QdJd,4c4h',
        ip: 'AhTh,JcJh,9s8s,KsTc',
      },
    ],
    [
      'low',
      {
        ...example,
        board: '5s 4s 3d',
        stack: 150,
        oop: 'AcAs,7h6h,Ad2d,5h5d',
        ip: 'AsQs,6c6d,4h4c,9s8s',
      },
    ],
    [
      'wider',
      { ...example, board: 'Jh 8h 5h', stack: 150, oop: 'AA,KK,QQ,TT,AKs', ip: 'QQ,99,77,66,AQs' },
    ],
    [
      'shallow',
      { ...example, board: 'Ah 8h 4h', stack: 50, oop: 'KQs,76s:50%', ip: 'QJs:25%,T9s' },
    ],
    [
      'trips',
      {
        ...example,
        board: '7d 7c 7h',
        stack: 75,
        oop: '7s6s,ThTd,KcKs,AcQs',
        ip: 'AsAd,8h8c,KhJd,7s5s',
      },
    ],
  );
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
if (only)
  assert.ok(
    fixtures.some(([name]) => name === only),
    'Unknown fixture name',
  );
const key = (hand) => hand.map(cardName).sort().join('');
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-8, x + ' vs ' + y);

// Inspect every policy on one common betting tree. For each solver and
// seat, propagate both on-policy EV and best-response EV by private hand.
// Enumerate compatible deals directly, outside either training algorithm.
function audit(ours, other) {
  const { spot } = ours;
  const { tree: t, runouts, players, chipScale } = other.spot;
  assert.deepEqual(spot.board.map(cardName), other.spot.board.map(formatCard));
  assert.deepEqual(runouts.counts, [1, 49, 2352]);
  const order = players.map(({ combos, weights }, p) => {
    const lookup = new Map(
      Array.from(combos, (id, i) => [formatCombo(id).match(/../g).sort().join(''), i]),
    );
    assert.equal(lookup.size, spot.ranges[p].length);
    return spot.ranges[p].map(({ hand, weight }) => {
      const i = lookup.get(key(hand));
      assert.equal(weights[combos[i]], weight);
      return i;
    });
  });
  const boards = runouts.cards.map((cards, s) =>
    Array.from({ length: runouts.counts[s] }, (_, b) =>
      Array.from(cards.slice(b * (3 + s), (b + 1) * (3 + s)), (c) => cardId(formatCard(c))),
    ),
  );
  const weights = spot.ranges.map((r) => r.map((x) => x.weight));
  const ranks = boards[2].map((board) =>
    spot.ranges.map((r) =>
      r.map(({ hand }) => {
        if (hand.some((c) => board.includes(c))) return null;
        const cards = [...hand, ...board];
        const v = rankHand(cards);
        assert.equal(v, evaluateCards(cards.map(cardName).map(parseCard)));
        return v;
      }),
    ),
  );
  const deals = [];
  let mass = 0;
  spot.ranges[0].forEach((a, i) =>
    spot.ranges[1].forEach((b, j) => {
      const cards = new Set([...a.hand, ...b.hand]);
      if (cards.size !== 4) return;
      deals.push({ i, j, cards });
      mass += a.weight * b.weight;
      assert.equal(boards[2].filter((board) => !board.some((c) => cards.has(c))).length, 45 * 44);
    }),
  );
  // Four independent score rows, ordered by solver and then by seat.
  const initial = [...weights, ...weights];
  const trace = process.argv.includes('--trace-turn') ? new Map() : null;
  // At the peer's own reaches on both seats, price replacing this turn
  // decision alone, keeping Riffle's continuation. Later replacements act
  // first. This telescopes to the peer-to-Riffle turn policy difference.
  function traceTurn(path, board, labels, policies, reach, p) {
    const line = path.map((a) => (a === cardName(board[3]) ? 'TURN' : a)).join(' / ');
    let row = trace.get(line);
    if (!row) {
      row = {
        line,
        player: p,
        labels,
        weight: 0,
        ours: labels.map(() => 0),
        peer: labels.map(() => 0),
        contribution: 0,
      };
      trace.set(line, row);
    }
    const q = 1 - p;
    for (const { i, j, cards } of deals) {
      if (cards.has(board[3])) continue;
      const own = p === 0 ? i : j;
      const opp = p === 0 ? j : i;
      const w = (reach[p + 2][own] * reach[q + 2][opp]) / (45 * mass);
      row.weight += w;
      for (let a = 0; a < labels.length; a++) {
        row.ours[a] += w * policies[0][own][a];
        row.peer[a] += w * policies[1][own][a];
      }
    }
    return row;
  }
  let decisions = 0;
  function visit(n, s, b, path, paid, reach) {
    const board = boards[s][b],
      edge = t.firstEdge[n],
      count = t.numEdges[n];
    const rows = reach.map((w) => ({
      ev: new Float64Array(w.length),
      best: new Float64Array(w.length),
      // Starting on the indicated street, a responder switches from its
      // own fixed policy to an exact best response against its training peer.
      turn: new Float64Array(w.length),
      river: new Float64Array(w.length),
      // Same own policy, opposite solver as opponent.
      cross: new Float64Array(w.length),
      switchTurn: new Float64Array(w.length),
      switchRiver: new Float64Array(w.length),
    }));
    if (t.kind[n] === NodeKind.Chance) {
      const view = ours.describe(path);
      const pot = t.pot[n] / chipScale;
      assert.equal(view.kind, 'chance');
      assert.equal(view.pot, pot);
      const start = runouts.childStart[s + 1];
      assert.equal(start[b + 1] - start[b], 49 - s);
      const seen = new Set(board);
      for (let c = start[b]; c < start[b + 1]; c++) {
        const next = boards[s + 1][c];
        assert.deepEqual(next.slice(0, -1), board);
        const card = next.at(-1);
        seen.add(card);
        const child = visit(
          t.edgeChild[edge],
          s + 1,
          c,
          [...path, cardName(card)],
          (pot - spot.pot) / 2,
          reach,
        );
        for (let r = 0; r < 4; r++)
          for (let i = 0; i < rows[r].ev.length; i++) {
            rows[r].ev[i] += child[r].ev[i] / (45 - s);
            rows[r].best[i] += child[r].best[i] / (45 - s);
            rows[r].turn[i] += child[r].turn[i] / (45 - s);
            rows[r].river[i] += child[r].river[i] / (45 - s);
            rows[r].cross[i] += child[r].cross[i] / (45 - s);
            rows[r].switchTurn[i] += child[r].switchTurn[i] / (45 - s);
            rows[r].switchRiver[i] += child[r].switchRiver[i] / (45 - s);
          }
      }
      assert.equal(seen.size, 52);
    } else if (t.kind[n] === NodeKind.Decision) {
      decisions++;
      const p = t.player[n],
        view = ours.inspect(path);
      assert.equal(view.player, p);
      assert.deepEqual(view.board, board);
      // Peer target sizes are cumulative over all previous streets.
      const labels = Array.from({ length: count }, (_, a) => {
        const kind = t.edgeAction[edge + a];
        if (kind <= ActionKind.Call) return ['fold', 'check', 'call'][kind];
        return (
          (t.edgeAction[edge] === ActionKind.Fold ? 'raise to ' : 'bet ') +
          (t.edgeTarget[edge + a] / chipScale - paid)
        );
      });
      assert.deepEqual(view.actions, labels);
      const { probs, combos } = other.strategyAt(n, b);
      assert.deepEqual(combos, players[p].combos);
      const byHand = new Map(view.rows.map((r) => [key(r.hand), r.mix]));
      const policies = [
        spot.ranges[p].map(({ hand }) => {
          if (hand.some((c) => board.includes(c))) return Array(count).fill(0);
          const mix = byHand.get(key(hand));
          assert.ok(mix, 'Unreachable ' + key(hand) + ' on ' + path.join(' '));
          near(
            mix.reduce((s, x) => s + x, 0),
            1,
          );
          return mix;
        }),
        order[p].map((i) => probs.slice(i * count, (i + 1) * count)),
      ];
      const traceRow = trace && s === 1 ? traceTurn(path, board, labels, policies, reach, p) : null;
      for (let r = p; r < 4; r += 2) {
        rows[r].best.fill(-Infinity);
        if (s >= 1) rows[r].turn.fill(-Infinity);
        if (s === 2) rows[r].river.fill(-Infinity);
      }
      for (let a = 0; a < count; a++) {
        const after = reach.slice();
        for (let r = p; r < 4; r += 2)
          after[r] = reach[r].map((w, i) => w * policies[r >> 1][i][a]);
        const child = visit(t.edgeChild[edge + a], s, b, [...path, labels[a]], paid, after);
        // Hidden opposing hands have already been summed at the leaves.
        // Choose a response per own hand only after summing future cards.
        for (let r = 0; r < 4; r++)
          for (let i = 0; i < rows[r].ev.length; i++) {
            if ((r & 1) === p) {
              const prob = policies[r >> 1][i][a];
              rows[r].ev[i] += child[r].ev[i] * prob;
              rows[r].cross[i] += child[r].cross[i] * prob;
              // Hold the opponent fixed. Start from its own self-play baseline,
              // then replace our strategy from a designated street onward.
              const baseline = policies[(r >> 1) ^ 1][i][a];
              if (traceRow && r < 2)
                traceRow.contribution +=
                  (reach[p + 2][i] * (prob - baseline) * child[r].cross[i]) / (2 * 45 * mass);
              rows[r].switchTurn[i] += child[r].switchTurn[i] * (s >= 1 ? prob : baseline);
              rows[r].switchRiver[i] += child[r].switchRiver[i] * (s === 2 ? prob : baseline);
              if (s >= 1) rows[r].turn[i] = Math.max(rows[r].turn[i], child[r].turn[i]);
              else rows[r].turn[i] += child[r].turn[i] * prob;
              if (s === 2) rows[r].river[i] = Math.max(rows[r].river[i], child[r].river[i]);
              else rows[r].river[i] += child[r].river[i] * prob;
              rows[r].best[i] = Math.max(rows[r].best[i], child[r].best[i]);
            } else {
              rows[r].ev[i] += child[r].ev[i];
              rows[r].best[i] += child[r].best[i];
              rows[r].turn[i] += child[r].turn[i];
              rows[r].river[i] += child[r].river[i];
              rows[r].cross[i] += child[r].cross[i];
              rows[r].switchTurn[i] += child[r].switchTurn[i];
              rows[r].switchRiver[i] += child[r].switchRiver[i];
            }
          }
      }
    } else {
      const showdown = t.kind[n] === NodeKind.TerminalShowdown;
      if (showdown) assert.equal(s, 2);
      const amount = t.payoff[n] / chipScale;
      const leaf = ours.describe(path);
      assert.equal(leaf.kind, showdown ? 'showdown' : 'fold');
      if (showdown) assert.equal(leaf.pot, 2 * amount);
      for (const { i, j, cards } of deals) {
        if (board.some((c) => cards.has(c))) continue;
        const v = showdown ? amount * Math.sign(ranks[b][0][i] - ranks[b][1][j]) : amount;
        for (const r of [0, 2]) {
          rows[r].ev[i] += v * reach[r + 1][j];
          rows[r + 1].ev[j] -= v * reach[r][i];
        }
      }
      rows.forEach((row, r) => {
        row.best.set(row.ev);
        row.turn.set(row.ev);
        row.river.set(row.ev);
        // Terminal vectors use only opponent reaches. Swapping the opponent
        // at every leaf accounts for all of their choices along this line.
        row.cross.set(rows[r ^ 2].ev);
        row.switchTurn.set(row.cross);
        row.switchRiver.set(row.cross);
      });
    }
    return rows;
  }
  const rows = visit(0, 0, 0, [], 0, initial);
  assert.equal(decisions, ours.decisionCount);
  const score = (r, field) =>
    spot.pot / 2 + initial[r].reduce((s, w, i) => s + w * rows[r][field][i], 0) / mass;
  function summarize(r) {
    const oopEv = score(r, 'ev'),
      lower = spot.pot - score(r + 1, 'best'),
      upper = score(r, 'best');
    near(oopEv + score(r + 1, 'ev'), spot.pot);
    assert.ok(lower <= oopEv + 1e-8 && oopEv <= upper + 1e-8);
    const exploitability = (upper - lower) / 2;
    const gapFrom = (field) => (score(r, field) + score(r + 1, field) - spot.pot) / 2;
    const turn = gapFrom('turn'),
      river = gapFrom('river');
    const losses = [exploitability - turn, turn - river, river];
    assert.ok(
      losses.every((x) => x >= -1e-8),
      'Nested best response values must be monotone.',
    );
    const vsOther = [score(r, 'cross'), score(r + 1, 'cross')];
    const edge = (vsOther[0] + vsOther[1] - spot.pot) / 2;
    assert.ok(vsOther[0] >= lower - 1e-8 && vsOther[1] >= spot.pot - upper - 1e-8);
    assert.ok(edge >= -exploitability - 1e-8);
    const switchTurn = gapFrom('switchTurn'),
      switchRiver = gapFrom('switchRiver');
    const edges = [edge - switchTurn, switchTurn - switchRiver, switchRiver];
    near(
      edges.reduce((a, b) => a + b, 0),
      edge,
    );
    return { oopEv, exploitability, lower, upper, losses, vsOther, edge, edges };
  }
  const riffle = summarize(0),
    flopsolve = summarize(2);
  if (trace) {
    near(
      riffle.edges[1],
      [...trace.values()].reduce((sum, x) => sum + x.contribution, 0),
    );
    riffle.turnTrace = [...trace.values()]
      .map((x) => ({
        ...x,
        ours: x.ours.map((v) => (x.weight > 0 ? v / x.weight : null)),
        peer: x.peer.map((v) => (x.weight > 0 ? v / x.weight : null)),
      }))
      .sort((a, b) => a.contribution - b.contribution);
  }
  near(riffle.edge, -flopsolve.edge);
  near(riffle.vsOther[0] + flopsolve.vsOther[1], spot.pot);
  near(riffle.vsOther[1] + flopsolve.vsOther[0], spot.pot);
  near(riffle.oopEv, ours.ev[0]);
  near(riffle.exploitability, ours.exploitability);
  near(flopsolve.oopEv, other.evChips(0) + spot.pot / 2);
  near(flopsolve.exploitability, other.exploitability());
  assert.ok(
    Math.max(riffle.lower, flopsolve.lower) <= Math.min(riffle.upper, flopsolve.upper) + 1e-8,
  );
  return {
    decisions,
    hands: spot.ranges.map((r) => r.length),
    deals: deals.length,
    riffle,
    flopsolve,
  };
}

for (const [name, c] of fixtures) {
  if (only && name !== only) continue;
  const { board, pot, stack, oop, ip } = c;
  const menus = [c, c.turn, c.river];
  const ref = defineSpot({
    board,
    pot,
    stack,
    oop,
    ip,
    betSizes: menus.map((m) => m.betSizes[0]),
    raiseSizes: [1],
    maxRaises: menus.map((m) => m.maxRaises + 1),
    allowAllIn: false,
    isomorphism: false,
  });
  const averaging = process.argv.includes('--adaptive') ? 'adaptive' : 'standard';
  const ours = solveFlopConfig({ ...c, iterations, suitIsomorphism, averaging });
  const other = solve(ref, {
    iterations: peerIterations,
    workers: 1,
    precision: 'f64',
    algorithm: 'dcfr',
  });
  assert.equal(ours.iterations, iterations);
  assert.equal(other.iterations, peerIterations);
  console.log(
    JSON.stringify({
      name,
      board,
      pot,
      stack,
      iterations,
      ...(peerIterations !== iterations ? { peerIterations } : {}),
      ...(!suitIsomorphism ? { suitIsomorphism } : {}),
      ...(averaging === 'adaptive' ? { averaging, averageExponents: ours.averageExponents } : {}),
      ...audit(ours, other),
    }),
  );
}
