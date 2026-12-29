// Run from Riffle: node --import tsx scripts/compare-river.mjs [iterations] [repeats] [--wasm] [--validation] [--target]
// Optional peer: npm install --ignore-scripts --no-save poker-flopsolve@0.5.0
import assert from 'node:assert/strict';
import { cpus } from 'node:os';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import {
  defineSpot,
  solve,
  ActionKind,
  NodeKind,
  formatCombo,
  formatCard,
  evaluateCards,
  parseCard,
} from 'poker-flopsolve';
import { cardId, cardName, rankHand } from '../shared/analyzer.ts';
import { rangeFromText, solveRiver } from '../research/solver/river.ts';
import { solveRiverWasm } from '../research/solver/wasm.ts';

const peer = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.resolve('poker-flopsolve')), 'utf8'),
);
assert.equal(peer.version, '0.5.0');
const spots = [
  {
    name: 'example',
    board: 'Ks 7h 7d 4c 2s',
    pot: 100,
    stack: 200,
    oop: 'AA,KK,AK,KQ,KJ,QQ,JJ,TT,99,A7s,76s,QJs,JTs,T9s',
    ip: 'KK,AK,KQ,KJ,KT,77,44,A7s,87s,QQ,JJ,TT,98s,65s',
    bets: [0.5, 1],
    raises: [1],
    cap: 1,
  },
  {
    name: 'flush',
    board: 'Ah Jh 8d 4s 2h',
    pot: 80,
    stack: 60,
    oop: '88+,A5s+,K9s+,QTs+,JTs,T9s,98s,ATo+,KJo+',
    ip: '22+,A2s+,K7s+,Q9s+,J9s+,T9s,98s,87s,76s,65s,A9o+,KTo+,QJo',
    bets: [0.25, 0.75],
    raises: [1],
    cap: 0,
  },
  {
    name: 'deep',
    board: 'Qc Js Td 6h 3c',
    pot: 100,
    stack: 600,
    oop: 'AA,KK,AK,KQ,KJ,QQ,JJ,TT,99,A7s,76s,QJs,JTs,T9s',
    ip: '22+,A4s+,K8s+,Q9s+,J9s+,T9s,98s,87s,76s,65s,ATo+,KJo+',
    bets: [0.5, 1],
    raises: [0.5, 1],
    cap: 2,
  },
  {
    name: 'wide',
    board: 'As 9s 5d 5c 2d',
    pot: 60,
    stack: 180,
    oop: '22+,A2s+,K4s+,Q6s+,J8s+,T7s+,97s+,86s+,75s+,65s,54s,A6o+,K9o+,QTo+,JTo',
    ip: '22+,A2s+,K2s+,Q2s+,J4s+,T6s+,96s+,85s+,74s+,64s+,53s+,43s,A2o+,K8o+,Q9o+,J9o+,T8o+,98o',
    bets: [0.5, 1, 1.5],
    raises: [1],
    cap: 1,
  },
];

// Hold the four trees and ranges fixed and change the runouts for a second panel.
const runouts = ['Ac 9h 8h 6d 2s', 'Ts 9s 8s 7d 2h', 'Kd 7c 6h 5s 4h', 'Qh Qc 6s 6h Tc'];
spots.push(...spots.map((s, i) => ({ ...s, name: s.name + '-alternate', board: runouts[i] })));

function riffle(c, iterations, backend = solveRiver) {
  const { pot, stack, bets, raises, cap } = c;
  const board = c.board.split(' ').map(cardId);
  const ranges = [rangeFromText(c.oop, board), rangeFromText(c.ip, board)];
  const sol = backend(
    { board, ranges, pot, stack, betSizes: [bets, bets], raiseSizes: raises, maxRaises: cap },
    iterations,
    { averaging: 'adaptive' },
  );
  return { sol, ev: sol.ev[0], gap: sol.exploitability };
}

function flopsolve(c, iterations, precision) {
  const { board, pot, stack, oop, ip, bets, raises, cap } = c;
  // The external solver counts the opening bet as its first aggressive action.
  const spot = defineSpot({
    board,
    pot,
    stack,
    oop,
    ip,
    betSizes: [bets],
    raiseSizes: raises,
    maxRaises: cap + 1,
    allowAllIn: false,
  });
  const sol = solve(spot, { iterations, workers: 1, algorithm: 'dcfr', precision });
  // solve() defers both passes, include their cost in the timing.
  return { sol, ev: (sol.ev(0) * pot) / 100, gap: sol.exploitability() };
}

function equivalent(a, b) {
  const { tree, chipScale, players, board } = b.spot;
  assert.equal(b.workers, 1);
  assert.deepEqual(a.spot.board.map(cardName).sort(), board.map(formatCard).sort());
  assert.equal(a.decisions.length, tree.decisionNodes.length);
  const rows = [];
  const order = players.map(({ combos, weights }, p) => {
    const lookup = new Map(
      Array.from(combos, (id, i) => [formatCombo(id).match(/../g).sort().join(''), i]),
    );
    assert.equal(lookup.size, a.spot.ranges[p].length);
    return a.spot.ranges[p].map(({ hand, weight }) => {
      const i = lookup.get(hand.map(cardName).sort().join(''));
      assert.ok(i !== undefined);
      assert.equal(weight, weights[combos[i]]);
      return i;
    });
  });
  function visit(node, n) {
    if (node.kind !== 'decision') {
      const fold = node.kind === 'fold';
      assert.equal(tree.kind[n], fold ? NodeKind.TerminalFold : NodeKind.TerminalShowdown);
      const payoff = fold ? node.loss * (node.folder ? 1 : -1) : node.amount;
      assert.equal(tree.payoff[n] / chipScale, payoff);
      return;
    }
    assert.equal(tree.kind[n], NodeKind.Decision);
    assert.equal(tree.player[n], node.player);
    assert.equal(tree.numEdges[n], node.actions.length);
    const { combos, probs } = b.strategyAt(n, 0);
    assert.deepEqual(combos, players[node.player].combos);
    const count = node.actions.length;
    rows[node.id] = order[node.player].map((i) => probs.slice(i * count, (i + 1) * count));
    const from = tree.firstEdge[n];
    const facing = tree.edgeAction[from] === ActionKind.Fold;
    node.actions.forEach((label, i) => {
      const edge = from + i,
        kind = tree.edgeAction[edge],
        target = tree.edgeTarget[edge] / chipScale;
      let name = ['fold', 'check', 'call'][kind];
      if (kind === ActionKind.Bet || kind === ActionKind.Raise || kind === ActionKind.AllIn)
        name = (facing ? 'raise to ' : 'bet ') + target;
      assert.equal(label, name);
      visit(node.children[i], tree.edgeChild[edge]);
    });
  }
  visit(a.root, 0);
  return rows;
}

// Independent pair-by-pair evaluation of both exported average strategies. No
// regret tables, hand bucketing, or solver-specific showdown passes are read.
function audit({ spot, root }, rows) {
  const ranks = spot.ranges.map((range) =>
    range.map(({ hand }) => {
      const cards = [...spot.board, ...hand];
      const rank = rankHand(cards);
      assert.equal(rank, evaluateCards(cards.map(cardName).map(parseCard)));
      return rank;
    }),
  );
  let gap = 0,
    ev = 0;
  for (const p of [0, 1]) {
    const q = 1 - p,
      opp = spot.ranges[q];
    let average = 0,
      best = 0,
      mass = 0;
    for (const [i, { hand, weight }] of spot.ranges[p].entries()) {
      const initial = Float64Array.from(opp, (o) =>
        o.hand.some((c) => hand.includes(c)) ? 0 : o.weight,
      );
      const signs = Int8Array.from(opp, (_, j) => Math.sign(ranks[p][i] - ranks[q][j]));
      for (const w of initial) mass += w * weight;
      function walk(node, reach) {
        if (node.kind !== 'decision') {
          let value = 0;
          for (let j = 0; j < reach.length; j++) {
            const payout =
              node.kind === 'showdown'
                ? node.amount * signs[j]
                : node.folder === p
                  ? -node.loss
                  : node.loss;
            value += reach[j] * payout;
          }
          return [value, value];
        }
        const own = node.player === p,
          strategy = rows[node.id];
        let avg = 0,
          br = own ? -Infinity : 0;
        for (const [a, child] of node.children.entries()) {
          const next = own ? reach : reach.map((w, j) => w * strategy[j][a]);
          const [value, response] = walk(child, next);
          avg += own ? strategy[i][a] * value : value;
          // One action per own hand, after summing over hidden opponent cards.
          br = own ? Math.max(br, response) : br + response;
        }
        return [avg, br];
      }
      const [value, response] = walk(root, initial);
      average += weight * value;
      best += weight * response;
    }
    if (p === 0) ev = average / mass + spot.pot / 2;
    gap += (best - average) / (2 * mass);
  }
  return { ev, gap };
}

export { spots, riffle, flopsolve, equivalent, audit };

if (import.meta.main) {
  const iterations = Number(process.argv[2] ?? 500);
  const repeats = Number(process.argv[3] ?? 7);
  const targetPct = process.argv.includes('--target') ? 0.01 : undefined;
  const grid =
    targetPct === undefined
      ? [iterations]
      : [
          ...new Set(
            [125, 250, 500, 750, 1000, 1500, 2000, 3000, 4000, iterations].filter(
              (n) => n <= iterations,
            ),
          ),
        ];
  assert.ok(
    Number.isSafeInteger(iterations) &&
      iterations > 0 &&
      Number.isSafeInteger(repeats) &&
      repeats > 0,
  );
  // A separate panel drawn before timing the 0.4 changes. Python 3 Random(417),
  // sample 5 cards per board from rank-major 23456789TJQKA, suit order shdc.
  // Keep the original menu, stack and range templates for a matched audit.
  if (process.argv.includes('--validation')) {
    const boards = [
      'Jd Ac Kd 3h 2d',
      'Kc 8s 6d Qd 2d',
      '7d 2s Qh 9h Ah',
      '8s 3h 2h 7s 2s',
      '6s 3h 7d 2s 7h',
      '8d 3d 9d 9c 2h',
      'Jd Jh 8d Ks 3c',
      'Ts 8c 6s Kh 7c',
    ];
    spots.forEach((spot, i) => {
      spot.name += '-validation';
      spot.board = boards[i];
    });
  }

  const solvers = {
    riffle,
    ...(process.argv.includes('--wasm') ? { wasm: (c, n) => riffle(c, n, solveRiverWasm) } : {}),
    'poker-flopsolve-f32': (c, n) => flopsolve(c, n, 'f32'),
    'poker-flopsolve-f64': (c, n) => flopsolve(c, n, 'f64'),
  };
  const names = Object.keys(solvers);
  const median = (a) => {
    const sorted = [...a].sort((x, y) => x - y),
      mid = sorted.length >> 1;
    return (sorted[mid] + sorted[sorted.length - 1 - mid]) / 2;
  };
  console.log(
    JSON.stringify({
      node: process.version,
      peer: peer.version,
      cpu: cpus()[0].model,
      iterations,
      repeats,
      warmups: 2,
      targetPct,
      grid,
    }),
  );
  for (const c of spots) {
    const samples = Object.fromEntries(names.map((key) => [key, []]));
    const last = {};
    for (let rep = -2; rep < repeats; rep++) {
      for (let k = 0; k < names.length; k++) {
        const name = names[(rep + names.length + k) % names.length];
        const t = performance.now();
        // Same external stopping rule for engines with different checkpoint
        // interfaces. Time all fresh solves, including unsuccessful attempts.
        let res;
        for (const n of grid) {
          res = solvers[name](c, n);
          assert.equal(res.sol.iterations, n);
          if (targetPct === undefined || (100 * res.gap) / c.pot <= targetPct) break;
        }
        const elapsed = performance.now() - t;
        if (rep >= 0) samples[name].push(elapsed);
        last[name] = res;
      }
    }
    const r = last.riffle;
    if (targetPct === undefined) {
      for (const name of names) assert.equal(last[name].sol.iterations, r.sol.iterations);
    }
    if (last.wasm) {
      const accelerated = last.wasm.sol;
      assert.deepEqual(accelerated.ev, r.sol.ev);
      assert.deepEqual(accelerated.floorEV, r.sol.floorEV);
      assert.equal(accelerated.exploitability, r.sol.exploitability);
      assert.deepEqual(accelerated.averageExponents, r.sol.averageExponents);
      for (const node of r.sol.decisions)
        assert.deepEqual(accelerated.strategy(node), r.sol.strategy(node));
    }
    const report = {
      name: c.name,
      board: c.board,
      pot: c.pot,
      hands: r.sol.hands.map((x) => x.length),
      decisions: r.sol.decisions.length,
    };
    for (const name of names) {
      const { sol, ev, gap } = last[name];
      const rows =
        name === 'riffle' || name === 'wasm'
          ? sol.decisions.map((node) => sol.strategy(node))
          : equivalent(r.sol, sol);
      const audited = audit(r.sol, rows);
      const error = Math.max(Math.abs(audited.ev - ev), Math.abs(audited.gap - gap));
      assert.ok(error < 1e-8, `${name} EV or BR gap off by ${error} chips`);
      assert.ok(Number.isFinite(gap) && gap >= -1e-8);
      // Each profile's deviation from game value is at most the sum of both best-response gains.
      assert.ok(Math.abs(ev - r.ev) <= 2 * (gap + r.gap) + 1e-8);
      report[name] = {
        medianMs: median(samples[name]),
        iterations: sol.iterations,
        reached: targetPct === undefined ? undefined : (100 * gap) / c.pot <= targetPct,
        oopEvChips: ev,
        exploitabilityPct: (100 * gap) / c.pot,
        auditErrorChips: error,
        timesMs: samples[name],
      };
    }
    console.log(JSON.stringify(report));
  }
}
