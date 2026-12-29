import { cardId, cardName } from '../../shared/analyzer.js';
import { solveRiverAuto, riverBackend } from './backend.js';
import { rangeFromText, type RiverSpot, type Hand } from './river.js';
import { probeRiver, type Interval } from './sensitivity.js';

export type LabConfig = Omit<RiverSpot, 'board' | 'ranges' | 'addWagers'> & {
  board: string;
  oop: string;
  ip: string;
  iterations: number;
  targetExploitability?: number;
  line: string[];
  /** Opponent range subset to vary, expressed in hand classes. */
  group: string;
  interval: Interval;
  hero?: string;
};

export function toSpot(c: Omit<LabConfig, 'group' | 'interval' | 'line'>): RiverSpot {
  if ('addWagers' in c && c.addWagers !== undefined)
    throw new Error('Use a numeric river spot for addWagers or run a sizing audit.');
  const board = c.board.trim().split(/\s+/).map(cardId);
  const { pot, stack, betSizes, raiseSizes, maxRaises } = c;
  return {
    board,
    pot,
    stack,
    betSizes,
    raiseSizes,
    maxRaises,
    ranges: [rangeFromText(c.oop, board), rangeFromText(c.ip, board)],
  };
}

const key = (hand: number[]) => [...hand].sort((a, b) => a - b).join(',');

/** Produce a portable report. No history, private player data or network access. */
export function runLab(c: LabConfig) {
  if (
    !Array.isArray(c.interval) ||
    c.interval.length !== 2 ||
    !c.interval.every(Number.isFinite) ||
    !(0 <= c.interval[0] && c.interval[0] <= c.interval[1] && c.interval[1] <= 1)
  )
    throw new Error('Use an interval from 0 to 1, lower bound first.');
  if (!Array.isArray(c.line) || !c.line.every((x) => typeof x === 'string'))
    throw new Error('Use an array of action names.');
  const spot = toSpot(c);
  if (c.group.includes(':'))
    throw new Error('Group membership is binary. Put weights in starting ranges only.');
  const selected = new Set(rangeFromText(c.group, spot.board).map((x) => key(x.hand)));
  if (!spot.ranges.some((range) => range.some((h) => selected.has(key(h.hand)))))
    throw new Error('No selected hands can appear on this board in these ranges.');
  const solution = solveRiverAuto(spot, c.iterations, {
    averaging: 'adaptive',
    targetExploitability: c.targetExploitability,
  });
  const { player, probes, excluded } = probeRiver(solution, c.line, (h: Hand) =>
    selected.has(key(h)),
  );
  if (!probes.length)
    throw new Error('This line needs reachable opponent hands both inside and outside your group.');
  const requested = c.hero ? key(c.hero.trim().split(/\s+/).map(cardId)) : null;
  const initial = requested ? probes.findIndex((p) => key(p.hand) === requested) : 0;
  if (initial < 0)
    throw new Error('Choose a hero hand in range with support for both groups, or leave it empty.');
  const { iterations, ev, exploitability, averageExponents } = solution;
  return {
    config: c,
    backend: riverBackend(),
    player,
    initial,
    board: spot.board.map(cardName),
    probes,
    excluded,
    iterations,
    ev,
    exploitability,
    averageExponents,
    decisions: solution.decisions.length,
  };
}

export type LabReport = ReturnType<typeof runLab>;
