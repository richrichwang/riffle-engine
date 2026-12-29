import type { RiverCase } from './shortcuts.js';

/** Adaptive study session for one hand and public betting line. Costs in
 * this quiz are conditional on the presented card. They are not an unbiased
 * estimate of the player's EV because mistakes are sampled more often. */
export function createDrill(cases: readonly RiverCase[], random: () => number = Math.random) {
  const n = cases[0]?.ev.length;
  if (
    !n ||
    cases.some(
      (r) =>
        r.ev.length !== n ||
        !r.ev.every(Number.isFinite) ||
        !Number.isInteger(r.card) ||
        r.card < 0 ||
        r.card >= 52 ||
        !(r.probability > 0 && Number.isFinite(r.probability)),
    ) ||
    new Set(cases.map((c) => c.card)).size !== cases.length
  )
    throw new Error(
      'Expected distinct rivers, positive probabilities and finite EVs for the same actions.',
    );
  const review = new Map<number, { row: RiverCase; cost: number; due: number }>();
  let pool: RiverCase[] = [];
  let current: RiverCase | undefined;
  let total = 0,
    correct = 0,
    previous = -1,
    wasReview = false;
  function next() {
    if (current) throw new Error('Answer this card first.');
    // Insert at most one review between fresh prompts. Let two other
    // decisions intervene. Revisit the most expensive eligible miss first.
    const due =
      !wasReview &&
      [...review.values()].filter((m) => m.due <= total).sort((a, b) => b.cost - a.cost)[0];
    if (due) {
      current = due.row;
      wasReview = true;
    } else {
      wasReview = false;
      if (!pool.length) pool = cases.filter((c) => !review.has(c.card));
      if (!pool.length) pool = cases.slice();
      const roll = random();
      if (!(roll >= 0 && roll < 1)) throw new Error('Expected a random number in [0, 1).');
      let i = Math.floor(roll * pool.length);
      if (pool[i].card === previous && pool.length > 1) i = (i + 1) % pool.length;
      current = pool.splice(i, 1)[0];
    }
    return { card: current.card, review: wasReview };
  }
  function grade(action: number) {
    if (!current) throw new Error('Draw a card first.');
    if (!Number.isInteger(action) || action < 0 || action >= n) throw new Error('Unknown action.');
    const { card, ev, probability } = current;
    const best = ev.indexOf(Math.max(...ev));
    const loss = ev[best] - ev[action];
    total++;
    const accepted = loss <= 0.01;
    if (accepted) {
      correct++;
      review.delete(card);
    } else review.set(card, { row: current, cost: loss * probability, due: total + 2 });
    previous = card;
    current = undefined;
    return { card, action, best, loss, accepted, total, correct, pending: review.size };
  }
  return { next, grade };
}
