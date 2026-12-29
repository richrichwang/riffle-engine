import type { Hand } from './river.js';
export type Interval = [number, number];
export type Probe = {
  hand: Hand;
  actions: string[];
  /** Baseline probabilities in actions order. */
  strategy: number[];
  /** Conditional on this private hand, before and after observing the action line. */
  lineProbability: number;
  share: number;
  /** Net chip EV from here with 0% and 100% of the selected group. */
  low: number[];
  high: number[];
};

function checkShare(x: number) {
  if (!(x >= 0 && x <= 1)) throw new RangeError('Group share must be between 0 and 1');
}

/** Action values and chip cost relative to the best action at this read. */
export function atShare(p: Probe, share: number) {
  checkShare(share);
  const ev = p.low.map((v, i) => v * (1 - share) + share * p.high[i]);
  const best = Math.max(...ev);
  return { ev, best: p.actions[ev.indexOf(best)], loss: ev.map((v) => best - v) };
}

/** All and only the changes of leader on the upper envelope, without a slider grid. */
export function regions(p: Probe) {
  const cuts = [0, 1];
  p.low.forEach((v, i) => {
    for (let j = 0; j < i; j++) {
      const gap = v - p.low[j];
      const x = gap / (gap - (p.high[i] - p.high[j]));
      if (x > 0 && x < 1) cuts.push(x);
    }
  });
  cuts.sort((a, b) => a - b);
  const pieces: { from: number; to: number; action: string }[] = [];
  for (let i = 1; i < cuts.length; i++) {
    const from = cuts[i - 1],
      to = cuts[i];
    if (to === from) continue;
    const action = atShare(p, (from + to) / 2).best;
    const last = pieces.at(-1);
    if (last?.action === action) last.to = to;
    else pieces.push({ from, to, action });
  }
  return pieces;
}

function endpoints(p: Probe, [from, to]: Interval) {
  if (from > to) throw new RangeError('Lower share exceeds upper share');
  return [atShare(p, from).loss, atShare(p, to).loss];
}
const dot = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i], 0);

/**
 * Score a bot's action probabilities at a single decision. Regret is the
 * maximum of affine functions, so the worst case occurs at an endpoint.
 */
export function scorePolicy(p: Probe, mix: number[], interval: Interval) {
  if (
    mix.length !== p.actions.length ||
    !mix.every((x) => Number.isFinite(x) && x >= 0) ||
    Math.abs(mix.reduce((a, b) => a + b, 0) - 1) > 1e-8
  )
    throw new RangeError('Expected one probability per action, summing to one');
  const [left, right] = endpoints(p, interval);
  return {
    mix,
    baselineLoss: dot(mix, atShare(p, p.share).loss),
    worstLoss: Math.max(dot(mix, left), dot(mix, right)),
  };
}

/**
 * Minimax regret over a continuous interval of reads. Reachable pairs of
 * endpoint losses form a convex polygon. Its smallest max(x,y) occurs at a
 * vertex or an edge crossing x=y. Enumerating pairs includes every edge.
 */
export function robustPolicy(p: Probe, interval: Interval) {
  const [left, right] = endpoints(p, interval);
  let winner = scorePolicy(p, p.strategy, interval);
  const gap = left.map((x, i) => x - right[i]);
  function consider(i: number, j: number, t: number) {
    const mix = left.map(() => 0);
    mix[i] = t;
    mix[j] += 1 - t;
    const candidate = scorePolicy(p, mix, interval);
    if (
      candidate.worstLoss < winner.worstLoss ||
      (candidate.worstLoss === winner.worstLoss && candidate.baselineLoss < winner.baselineLoss)
    )
      winner = candidate;
  }
  for (let i = 0; i < gap.length; i++) {
    consider(i, i, 1);
    for (let j = 0; j < i; j++)
      if (gap[i] * gap[j] < 0) consider(i, j, -gap[j] / (gap[i] - gap[j]));
  }
  return winner;
}
