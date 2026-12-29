import { Matchups, type Hand, type Solution, type TreeNode } from './river.js';

import type { Probe } from './decision.js';
export * from './decision.js';

/**
 * Partition the opponent's posterior at any decision into two buckets, e.g.
 * missed draws and everything else. Within each bucket preserve relative
 * combo weights. Hold both future policies fixed, varying only the current mix.
 * Two vectorized traversals suffice for every private hand and every mixture.
 */
export function probeRiver(
  solution: Solution,
  line: readonly string[],
  selected: (opponent: Hand) => boolean,
) {
  const { spot, hands, decisions } = solution;
  const rows = decisions.map(solution.strategy);
  const reach = spot.ranges.map((range) => Float64Array.from(range, (h) => h.weight));
  let node: TreeNode = solution.root;
  for (const action of line) {
    if (node.kind !== 'decision') throw new Error('The line continues past the end of the hand');
    const a = node.actions.indexOf(action);
    if (a < 0) throw new Error('Unknown action ' + action + '. Choose ' + node.actions.join(', '));
    const strategy = rows[node.id];
    const mass = reach[node.player];
    for (let j = 0; j < mass.length; j++) mass[j] *= strategy[j][a];
    node = node.children[a];
  }
  if (node.kind !== 'decision') throw new Error('Choose a decision before the end of the hand');
  const hero = node.player;
  const { children } = node;
  const opp = 1 - hero;
  const match = new Matchups(spot.board, hands);
  const prior = match.compatible(
    hero,
    Float64Array.from(spot.ranges[opp], (h) => h.weight),
  );
  // River terminal payoffs are centered at half the starting pot. Rebase to
  // the decision so folding is worth zero even if we already put chips in.
  const fold = node.children.find((c) => c.kind === 'fold');
  const offset = fold ? fold.loss : spot.pot / 2;

  function evaluate(child: TreeNode, weights: Float64Array): Float64Array {
    if (child.kind === 'showdown')
      return match.showdown(hero, weights).map((x) => x * child.amount);
    if (child.kind === 'fold') {
      const payoff = child.folder === hero ? -child.loss : child.loss;
      return match.compatible(hero, weights).map((x) => x * payoff);
    }
    const policy = rows[child.id];
    const result = new Float64Array(hands[hero].length);
    child.children.forEach((next, a) => {
      const values = evaluate(
        next,
        child.player === hero ? weights : weights.map((w, j) => w * policy[j][a]),
      );
      for (let k = 0; k < result.length; k++)
        result[k] += values[k] * (child.player === hero ? policy[k][a] : 1);
    });
    return result;
  }

  const mask = hands[opp].map((h) => selected(h));
  function bucket(inGroup: boolean) {
    const weights = reach[opp].map((w, j) => (mask[j] === inGroup ? w : 0));
    const mass = match.compatible(hero, weights);
    const values = children.map((child) => evaluate(child, weights));
    return {
      mass,
      at: (k: number) => values.map((v) => v[k] / mass[k] + offset),
    };
  }

  const rest = bucket(false),
    group = bucket(true);
  const probes: Probe[] = [];
  const excluded: Hand[] = [];
  for (const [k, hand] of hands[hero].entries()) {
    const total = rest.mass[k] + group.mass[k];
    // Do not fabricate counterfactual distributions when all the hands in
    // either group are blocked, or the line has effectively zero support.
    const lineProbability = ((total / prior[k]) * reach[hero][k]) / spot.ranges[hero][k].weight;
    if (!(
      prior[k] > 0 &&
      lineProbability > 1e-10 &&
      Math.min(rest.mass[k], group.mass[k]) > prior[k] * 1e-12
    )) {
      excluded.push(hand);
      continue;
    }
    probes.push({
      hand,
      actions: node.actions,
      strategy: rows[node.id][k],
      lineProbability,
      share: group.mass[k] / total,
      low: rest.at(k),
      high: group.at(k),
    });
  }
  return { player: hero, probes, excluded };
}
