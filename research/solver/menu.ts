import { actionFrequencies, validateSpot, type RiverSpot } from './river.js';
import { riverBackend, solveRiverAuto } from './backend.js';
import { toSpot, type LabConfig } from './lab.js';

import { checkBudget, chooseMenu, type MenuCandidate } from './menuChoice.js';
export { chooseMenu, type MenuCandidate } from './menuChoice.js';

export type MenuConfig = Omit<LabConfig, 'line' | 'hero' | 'interval' | 'group' | 'addWagers'> & {
  /** 0 controls opening bets, 1 controls bets after a check. */
  seat: 0 | 1;
  /** Maximal loss relative to the full game's value in chips per starting deal. */
  budget: number;
};

/**
 * Only one seat loses actions. Consequently its reduced policy can also play
 * in the original tree (zero probability on removed actions) against every
 * original opponent. This does not hold if both menus shrink simultaneously.
 */
export function runMenuSearch(config: MenuConfig) {
  const { seat, budget, iterations, targetExploitability } = config;
  if (seat !== 0 && seat !== 1) throw new RangeError('Expected seat 0 or 1.');
  if ('addWagers' in config && config.addWagers !== undefined)
    throw new Error('Search a regular bet menu. Use the sizing audit for extra wagers.');
  checkBudget(budget);
  const spot = toSpot(config);
  validateSpot(spot, iterations);
  const sizes = new Map<number, number>();
  for (const f of spot.betSizes[seat]) {
    const chips = Math.min(spot.stack, Math.round(f * spot.pot));
    if (chips > 0 && !sizes.has(chips)) sizes.set(chips, f);
  }
  if (sizes.size > 6) throw new RangeError('Choose up to six distinct bet sizes (64 trees).');
  const menu = [...sizes].sort((a, b) => a[0] - b[0]);
  const fullMask = (1 << menu.length) - 1;
  function evaluate(mask: number): MenuCandidate {
    const bets = menu.filter((_, i) => mask & (1 << i));
    const fractions = bets.map((x) => x[1]);
    const betSizes: RiverSpot['betSizes'] = [...spot.betSizes];
    betSizes[seat] = fractions;
    const sol = solveRiverAuto({ ...spot, betSizes }, iterations, {
      averaging: 'adaptive',
      targetExploitability,
    });
    const node = seat === 0 ? sol.root : sol.root.children[0];
    if (node.kind !== 'decision' || node.player !== seat)
      throw new Error('Missing opening decision.');
    const floor = sol.floorEV[seat],
      ceiling = spot.pot - sol.floorEV[1 - seat];
    if (!Number.isFinite(floor + ceiling) || ceiling < floor - 1e-9 * spot.pot)
      throw new Error('Unreliable payoffs. Rescale the ranges or chip amounts.');
    return {
      mask,
      chips: bets.map((x) => x[0]),
      fractions,
      iterations: sol.iterations,
      exploitability: sol.exploitability,
      decisions: sol.decisions.length,
      ev: sol.ev[seat],
      floor,
      ceiling,
      minLoss: 0,
      maxLoss: 0,
      frequencies: actionFrequencies(sol, node),
    };
  }
  const full = evaluate(fullMask);
  const rows = [full];
  for (let mask = 0; mask < fullMask; mask++) rows.push(evaluate(mask));
  for (const r of rows) {
    r.maxLoss = Math.max(0, full.ceiling - r.floor);
    r.minLoss = Math.max(0, full.floor - r.ceiling);
  }
  rows.sort((a, b) => a.chips.length - b.chips.length || b.floor - a.floor || a.mask - b.mask);
  const result = chooseMenu({ rows, full }, budget);
  return {
    config,
    seat,
    budget,
    board: spot.board,
    backend: riverBackend(),
    iterations: full.iterations,
    exploitability: full.exploitability,
    full,
    rows,
    ...result,
  };
}
export type MenuReport = ReturnType<typeof runMenuSearch>;

/** Reproduce the chosen tree, including all defending actions and raise menus. */
export function solveSelectedMenu(report: MenuReport, budget = report.budget) {
  const { chosen } = chooseMenu(report, budget);
  const spot = toSpot(report.config);
  const betSizes: RiverSpot['betSizes'] = [...spot.betSizes];
  betSizes[report.seat] = chosen.fractions;
  return solveRiverAuto({ ...spot, betSizes }, report.config.iterations, {
    averaging: 'adaptive',
    targetExploitability: report.config.targetExploitability,
  });
}
