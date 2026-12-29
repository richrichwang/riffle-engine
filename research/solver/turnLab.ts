import { cardId, cardName } from '../../shared/analyzer.js';
import { rangeFromText } from './ranges.js';
import { solveTurn, type TurnSolution, type TurnSpot } from './turn.js';
import { compressRivers, simplifyRivers, type RiverCase } from './shortcuts.js';
import type { Hand } from './river.js';

export type TurnConfig = Omit<TurnSpot, 'board' | 'ranges'> & {
  board: string;
  oop: string;
  ip: string;
  iterations: number;
  targetExploitability?: number;
  schedule?: 'classic' | 'warm';
  /** Turn actions ending with a call or check-back. */
  line: string[];
  /** Actions taken after the public river, before the tested decision. */
  riverLine?: string[];
  hero?: string;
};

export function solveTurnConfig(c: TurnConfig) {
  const board = c.board.trim().split(/\s+/).map(cardId);
  const { pot, stack, betSizes, raiseSizes, maxRaises, river } = c;
  return solveTurn(
    {
      board,
      pot,
      stack,
      betSizes,
      raiseSizes,
      maxRaises,
      river,
      ranges: [rangeFromText(c.oop, board), rangeFromText(c.ip, board)],
    },
    c.iterations,
    { targetExploitability: c.targetExploitability, schedule: c.schedule },
  );
}

const key = (hand: number[]) => [...hand].sort((a, b) => a - b).join(',');
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Project a previously trained joint strategy onto one public betting path.
 * Card probabilities use the mass after the chosen river actions. In particular
 * conditioning on a bet changes the relative likelihood of the rivers. */
export function turnReport(config: TurnConfig, sol: TurnSolution) {
  const { line, riverLine = [] } = config;
  const { pot, stack, board } = sol.spot;
  if (!Array.isArray(line) || !Array.isArray(riverLine) || !sol.lines.some((l) => same(l, line)))
    throw new Error('Select a complete turn line. Examples include check, check or bet 50, call.');
  const chance = sol.runouts(line);
  if (!chance.length) throw new Error('The selected line has zero probability.');
  const riverPot = chance[0].pot;
  if (riverPot >= pot + 2 * stack)
    throw new Error('All in on the turn. Choose a line with chips behind for the river map.');
  const root = sol.inspect();
  const byHand = new Map<string, { hand: Hand; cases: RiverCase[] }>();
  let actions: string[] = [];
  let player: 0 | 1 = 0;
  for (const { card } of chance) {
    const decision = sol.inspect([...line, cardName(card), ...riverLine]);
    actions = decision.actions;
    player = decision.player;
    for (const { hand, ev, mix, mass } of decision.rows) {
      const k = key(hand);
      let list = byHand.get(k);
      if (!list) byHand.set(k, (list = { hand, cases: [] }));
      list.cases.push({ card, ev, mix, probability: mass });
    }
  }
  const lookup = new Map(sol.spot.ranges[player].map((entry, i) => [key(entry.hand), i]));
  const hands = [...byHand.values()]
    .map(({ hand, cases }) => {
      const mass = cases.reduce((s, x) => s + x.probability, 0);
      for (const row of cases) row.probability /= mass;
      const weight = sol.spot.ranges[player][lookup.get(key(hand))!].weight;
      const prior = sol.spot.ranges[1 - player].reduce(
        (s, o) => (o.hand.some((c) => hand.includes(c)) ? s : s + o.weight * weight),
        0,
      );
      return { hand, cases, mass, reachProbability: Math.min(1, mass / prior) };
    })
    .sort((a, b) => lookup.get(key(a.hand))! - lookup.get(key(b.hand))!);
  if (!hands.length) throw new Error('No hands reached that decision. Try a different line.');
  const requested = config.hero ? key(config.hero.trim().split(/\s+/).map(cardId)) : null;
  const initial = requested ? hands.findIndex((x) => key(x.hand) === requested) : 0;
  if (initial < 0)
    throw new Error(
      'That hand cannot reach this decision. Check the range or leave your hand blank.',
    );
  const { iterations, exploitability, ev, decisionCount, lines } = sol;
  const focus = hands[initial];
  return {
    config,
    board,
    root,
    lines,
    playableLines: sol.playableLines,
    player,
    actions,
    riverPot,
    iterations,
    exploitability,
    ev,
    decisionCount,
    hands,
    initial,
    compression: compressRivers(board, focus.hand, focus.cases),
    shortcut: simplifyRivers(board, focus.hand, focus.cases),
  };
}

export function runTurnLab(config: TurnConfig) {
  return turnReport(config, solveTurnConfig(config));
}

export type TurnReport = ReturnType<typeof runTurnLab>;
