import { startRiverClock } from './riverClock.js';
import { solveRiverPortfolio } from './portfolio.js';
import { runSafeExploit } from './exploit13.js';
import { solveRiverEnsemble } from './ensemble.js';
import { cardName, rankHand } from '../../shared/analyzer.js';
import { solveRiverAuto, riverBackend } from './backend.js';
import { toSpot } from './lab.js';
import { solveWideFlop, solveWideTurn } from './wide.js';
import { solvePreflop, compressPreflop } from './preflop.js';
import { runTracker } from './tracker.js';
import { runPlaybook, auditPlaybook } from './playbook.js';
import type { CompressionConfig } from './study.js';
import type { SolveOptions } from './river.js';

export const modes = [
  'solve',
  'wide',
  'wide-turn',
  'preflop',
  'chart',
  'playbook',
  'verify',
  'track',
  'model',
  'exploit',
] as const;
type Mode = (typeof modes)[number];
export function solveConfig(
  c: CompressionConfig & SolveOptions & { ensemble?: boolean; portfolio?: boolean },
) {
  if (c.portfolio && c.ensemble) throw new Error('Choose either portfolio or ensemble.');
  if (c.ensemble || c.portfolio) {
    if (
      c.averaging !== undefined ||
      c.recencyBudget !== undefined ||
      c.targetExploitability !== undefined ||
      c.checkEvery !== undefined ||
      c.timeBudgetMs !== undefined ||
      c.minIterations !== undefined
    )
      throw new Error('Use an iteration budget alone with ensemble or portfolio.');
    if (c.portfolio) return solveRiverPortfolio(toSpot(c), c.iterations);
    return solveRiverEnsemble(toSpot(c), c.iterations);
  }
  const options = startRiverClock<SolveOptions>({
    timeBudgetMs: c.timeBudgetMs,
    minIterations: c.minIterations,
    averaging: c.averaging ?? (c.recencyBudget === undefined ? 'tapered' : 'adaptive'),
    targetExploitability: c.targetExploitability,
    checkEvery: c.checkEvery,
    recencyBudget: c.recencyBudget,
  });
  return solveRiverAuto(toSpot(c), c.iterations, options);
}
export function engineRequest(mode: Mode, input: unknown) {
  switch (mode) {
    case 'preflop':
      return solvePreflop(input as Parameters<typeof solvePreflop>[0]);
    case 'chart':
      return compressPreflop(input as Parameters<typeof compressPreflop>[0]);
    case 'wide-turn': {
      const c = input as Parameters<typeof solveWideTurn>[0] & { line?: string[] };
      const g = solveWideTurn(c);
      return { ...g, selected: g.inspect(c.line ?? []) };
    }
    case 'wide': {
      const c = input as Parameters<typeof solveWideFlop>[0] & { line?: string[] };
      const g = solveWideFlop(c);
      return { ...g, selected: g.inspect(c.line ?? []) };
    }
    case 'exploit':
      return runSafeExploit(input as Parameters<typeof runSafeExploit>[0]);
    case 'track':
      return runTracker(input as Parameters<typeof runTracker>[0]);
    case 'playbook':
      return runPlaybook(input as CompressionConfig);
    case 'verify': {
      const { config, book } = input as {
        config: CompressionConfig;
        book: Parameters<typeof auditPlaybook>[1];
      };
      if (config.seat !== undefined && config.seat !== book.seat)
        throw new Error('Playbook seat does not match the selected seat.');
      return auditPlaybook(solveConfig({ ...config, averaging: 'adaptive' }), book, config.retain);
    }
    case 'model':
    case 'solve': {
      const c = input as CompressionConfig &
        SolveOptions & { ensemble?: boolean; portfolio?: boolean };
      const sol = solveConfig(mode === 'model' ? { ...c, averaging: 'adaptive' } : c);
      const { ev, floorEV, exploitability, iterations, averageExponents, spot, root, decisions } =
        sol;
      const ranges = spot.ranges.map((r) =>
        r.map(({ hand, weight }) => ({
          hand: hand
            .slice()
            .sort((a, b) => b - a)
            .map(cardName)
            .join(''),
          weight,
          rank: rankHand([...spot.board, ...hand]),
          code: Math.min(...hand) * 52 + Math.max(...hand),
        })),
      );
      const data = {
        ...('portfolio' in sol ? { portfolio: sol.portfolio } : {}),
        ...('selected' in sol && 'components' in sol
          ? { selected: sol.selected, components: sol.components }
          : {}),
        ev,
        floorEV,
        exploitability,
        iterations,
        averageExponents,
        ...(sol.policyIteration === undefined ? {} : { policyIteration: sol.policyIteration }),
        ...('timingMs' in sol && sol.timingMs ? { timingMs: sol.timingMs } : {}),
        backend: riverBackend(),
        board: spot.board.map(cardName),
        pot: spot.pot,
        stack: spot.stack,
        ranges,
        root,
      };
      if (mode === 'model') return { ...data, strategies: decisions.map((d) => sol.strategy(d)) };
      return {
        ...data,
        strategies: decisions.map((d) => ({
          id: d.id,
          player: d.player,
          actions: d.actions,
          rows: sol.strategy(d),
        })),
      };
    }
    default:
      throw new Error('Unknown engine request.');
  }
}
