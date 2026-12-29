export type MenuCandidate = {
  mask: number;
  chips: number[];
  fractions: number[];
  iterations: number;
  exploitability: number;
  decisions: number;
  ev: number;
  floor: number;
  ceiling: number;
  /** Lower bound on the loss even with optimal play in this menu. */
  minLoss: number;
  /** Upper bound on the loss of this particular returned strategy. */
  maxLoss: number;
  frequencies: Record<string, number>;
};

export function checkBudget(budget: number) {
  if (!Number.isFinite(budget) || budget < 0)
    throw new RangeError('Use a nonnegative chip budget.');
}

/** Re-select from an already evaluated frontier without solving again. */
export function chooseMenu(
  { rows, full }: { rows: MenuCandidate[]; full: MenuCandidate },
  budget: number,
) {
  checkBudget(budget);
  const masks = new Set(rows.map((x) => x.mask));
  const count = 2 ** full.chips.length;
  if (
    count > 64 ||
    full.mask !== count - 1 ||
    rows.length !== count ||
    masks.size !== count ||
    rows.some(
      (r) =>
        !Number.isSafeInteger(r.mask) ||
        r.mask < 0 ||
        r.mask >= count ||
        r.chips.join(' ') !== full.chips.filter((_, i) => r.mask & (1 << i)).join(' ') ||
        r.minLoss !== Math.max(0, full.floor - r.ceiling) ||
        r.maxLoss !== Math.max(0, full.ceiling - r.floor),
    )
  )
    throw new Error('Pass the complete, unmodified menu search result.');
  const choices = rows.filter((r) => r.maxLoss <= budget);
  choices.sort((a, b) => a.chips.length - b.chips.length || b.floor - a.floor || a.mask - b.mask);
  const chosen = choices[0] ?? full;
  const unresolved = rows.filter(
    (r) => r.chips.length < chosen.chips.length && r.minLoss <= budget,
  );
  return {
    chosen,
    certified: choices.length > 0,
    minimal: choices.length > 0 && unresolved.length === 0,
    unresolved: unresolved.length,
  };
}
