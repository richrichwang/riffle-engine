import { cardName, categoryOf, rankHand, RANKS } from '../../shared/analyzer.js';
import { minimumEV } from './compression.js';
import type { Hand } from './river.js';

export type RiverCase = {
  card: number;
  /** Positive mass conditional on the hand and all selected actions. */
  probability: number;
  /** Net action values in chips, including the solved continuation. */
  ev: number[];
  mix: number[];
};

export type Rule = {
  condition: string;
  yes: number;
  no: number;
  /** River card IDs for which the condition is true. */
  matches: number[];
  /** Mean chip shortfall against choosing the best EV for each individual card. */
  loss: number;
};

const bestIndex = (values: number[]) => values.indexOf(Math.max(...values));
const suits = ['spade', 'heart', 'diamond', 'club'];

/**
 * Learn a single human-readable split from the complete conditional distribution.
 * Maximize expected chips, not agreement with the most frequent solver action.
 * No private opponent information is included in the available features.
 */
export function simplifyRivers(board: number[], hand: Hand, cases: RiverCase[]) {
  if (
    board.length !== 4 ||
    hand.length !== 2 ||
    new Set([...board, ...hand]).size !== 6 ||
    ![...board, ...hand].every((c) => Number.isInteger(c) && c >= 0 && c < 52)
  )
    throw new Error('Expected four turn cards and two distinct hole cards.');
  if (!cases.length) throw new Error('No reachable rivers for this hand.');
  const count = cases[0].ev.length;
  const seen = new Set([...board, ...hand]);
  let mass = 0;
  const sums = Array<number>(count).fill(0);
  let perfectEV = 0,
    solverEV = 0;
  for (const { card, probability: w, ev, mix } of cases) {
    if (seen.has(card) || !Number.isInteger(card) || card < 0 || card >= 52)
      throw new Error('Blocked or duplicate river card.');
    seen.add(card);
    if (
      !count ||
      ev.length !== count ||
      mix.length !== count ||
      !ev.every(Number.isFinite) ||
      !mix.every((p) => Number.isFinite(p) && p >= 0) ||
      Math.abs(mix.reduce((a, b) => a + b, 0) - 1) > 1e-7 ||
      !Number.isFinite(w) ||
      w <= 0
    )
      throw new Error('Expected finite EVs, positive weights and a strategy per card.');
    mass += w;
    perfectEV += w * Math.max(...ev);
    ev.forEach((v, i) => {
      sums[i] += v * w;
      solverEV += v * w * mix[i];
    });
  }
  if (!Number.isFinite(mass)) throw new Error('Invalid probability sum.');
  const constant = bestIndex(sums);
  const staticLoss = Math.max(0, (perfectEV - sums[constant]) / mass);
  const fixed: Rule = {
    condition: 'Always',
    yes: constant,
    no: constant,
    matches: [],
    loss: staticLoss,
  };
  const candidates: Rule[] = [fixed];
  const partitions = new Set<string>();
  function split(condition: string, test: (card: number) => boolean) {
    const matches: number[] = [];
    const yes = sums.map(() => 0),
      no = sums.map(() => 0);
    for (const row of cases) {
      const inGroup = test(row.card);
      if (inGroup) matches.push(row.card);
      const totals = inGroup ? yes : no;
      row.ev.forEach((v, i) => (totals[i] += row.probability * v));
    }
    if (!matches.length || matches.length === cases.length || partitions.has(matches.join()))
      return;
    partitions.add(matches.join());
    const a = bestIndex(yes),
      b = bestIndex(no);
    if (a === b) return;
    const loss = Math.max(0, (perfectEV - yes[a] - no[b]) / mass);
    if (loss + 1e-9 < staticLoss) candidates.push({ condition, yes: a, no: b, matches, loss });
  }
  predicates(board, hand, cases, split);
  candidates.sort((a, b) => a.loss - b.loss);
  const rule = candidates[0];
  const exceptions = cases
    .map(({ ev, probability, card }) => {
      const action = rule.matches.includes(card) ? rule.yes : rule.no;
      const best = bestIndex(ev),
        loss = ev[best] - ev[action];
      return { card, name: cardName(card), best, action, loss, cost: (loss * probability) / mass };
    })
    .sort((a, b) => b.cost - a.cost);
  return { fixed, rule, exceptions, perfectEV: perfectEV / mass, solverEV: solverEV / mass };
}

function predicates(
  board: number[],
  hand: Hand,
  cases: RiverCase[],
  split: (condition: string, test: (card: number) => boolean) => void,
) {
  const boardRanks = new Set(board.map((c) => c >> 2));
  split('the river pairs the board', (c) => boardRanks.has(c >> 2));
  split('the river pairs a hole card', (c) => hand.some((h) => h >> 2 === c >> 2));
  const ranks = new Map(
    cases.map((r) => [r.card, categoryOf(rankHand([...board, ...hand, r.card]))]),
  );
  const categories = [
    'high card',
    'a pair',
    'two pair',
    'three of a kind',
    'a straight',
    'a flush',
    'a full house',
    'four of a kind',
    'a straight flush',
  ];
  for (let i = 1; i < categories.length; i++)
    if ([...ranks.values()].includes(i))
      split('you have ' + categories[i] + ' or better', (c) => ranks.get(c)! >= i);
  suits.forEach((s, i) => split('the river is a ' + s, (c) => (c & 3) === i));
  for (let r = 1; r < 12; r++)
    if (cases.some((x) => x.card >> 2 === r))
      split('the river is ' + RANKS[r] + ' or higher', (c) => c >> 2 >= r);
  for (let r = 0; r < 13; r++) split('the river rank is ' + RANKS[r], (c) => c >> 2 === r);
}

/** Minimum clause count within the following language: a default action,
 * optionally one named predicate, plus exact-card overrides. We search all
 * action pairs, not just the best pair before exceptions. Given a base rule
 * each override is independent, so the largest weighted gains come first. */
export function compressRivers(board: number[], hand: Hand, cases: RiverCase[], retain = 0.99) {
  const { solverEV, perfectEV } = simplifyRivers(board, hand, cases);
  const targetEV = minimumEV(solverEV, retain);
  const mass = cases.reduce((s, c) => s + c.probability, 0);
  const tol = 1e-10 * Math.max(1, Math.abs(perfectEV));
  const count = cases[0].ev.length;
  const best = cases.map((row) => bestIndex(row.ev));
  type Candidate = {
    condition: string | null;
    matches: number[];
    yes: number;
    no: number;
    overrides: { card: number; action: number; gain: number }[];
    ruleCount: number;
    ev: number;
  };
  let result: Candidate | undefined;
  function evaluate(condition: string | null, mask: boolean[], yes: number, no: number) {
    const size = condition ? 2 : 1;
    if (result && size > result.ruleCount) return;
    let ev = 0;
    const gains: Candidate['overrides'] = [];
    for (let i = 0; i < cases.length; i++) {
      const row = cases[i];
      const v = row.ev[mask[i] ? yes : no];
      ev += (v * row.probability) / mass;
      const gain = ((row.ev[best[i]] - v) * row.probability) / mass;
      if (gain > 0) gains.push({ card: row.card, action: best[i], gain });
    }
    let j = 0;
    if (ev + tol < targetEV) {
      gains.sort((a, b) => b.gain - a.gain);
      while (ev + tol < targetEV && j < gains.length) ev += gains[j++].gain;
    }
    const ruleCount = size + j;
    if (
      ev + tol < targetEV ||
      (result &&
        (ruleCount > result.ruleCount || (ruleCount === result.ruleCount && ev <= result.ev + tol)))
    )
      return;
    result = {
      condition,
      matches: cases.filter((_, i) => mask[i]).map((c) => c.card),
      yes,
      no,
      overrides: gains.slice(0, j),
      ruleCount,
      ev,
    };
  }
  for (let a = 0; a < count; a++) evaluate(null, [], a, a);
  const seen = new Set<string>();
  predicates(board, hand, cases, (condition, test) => {
    const mask = cases.map((c) => test(c.card));
    const key = mask.map((v) => Number(v === mask[0])).join('');
    if (!key.includes('0') || seen.has(key)) return;
    seen.add(key);
    for (let a = 0; a < count; a++)
      for (let b = 0; b < count; b++) if (a !== b) evaluate(condition, mask, a, b);
  });
  if (!result) throw new Error('Unable to meet the target with the supplied cases');
  const plan = result;
  const replay = cases.reduce((s, c) => {
    const a =
      plan.overrides.find((o) => o.card === c.card)?.action ??
      (plan.matches.includes(c.card) ? plan.yes : plan.no);
    return s + (c.probability * c.ev[a]) / mass;
  }, 0);
  if (!Number.isFinite(replay) || replay + tol < targetEV || Math.abs(replay - plan.ev) > tol)
    throw new Error('Invalid compression replay.');
  return {
    ...plan,
    ev: replay,
    solverEV,
    targetEV,
    perfectEV,
    retain,
    retention: solverEV > tol ? replay / solverEV : null,
  };
}
