import { distillPlaybook } from './playbook.js';
import { runMenuSearch, type MenuConfig } from './menu.js';
import { runArena, type ArenaConfig } from './arena.js';
import { runSizingAudit, type SizingConfig } from './offTree.js';
import { solveFlopConfig, type FlopConfig, type FlopSolution } from './flop.js';
import { runOpponentLab, type OpponentConfig } from './opponent.js';
import { compressStrategy, type CompressionOptions } from './compression.js';
import { riverBackend, solveRiverAuto } from './backend.js';
import { toSpot, type LabConfig } from './lab.js';

export type CompressionConfig = Omit<LabConfig, 'hero' | 'group' | 'line' | 'interval'> &
  CompressionOptions;
export type FlopStudyConfig = FlopConfig & { line?: string[] };
export type StudyRequest =
  | { mode: 'menu'; config: MenuConfig }
  | { mode: 'arena'; config: ArenaConfig }
  | { mode: 'sizing'; config: SizingConfig }
  | { mode: 'compress'; config: CompressionConfig }
  | { mode: 'opponent'; config: OpponentConfig }
  | { mode: 'flop'; config: FlopStudyConfig };
export function runCompression(c: CompressionConfig) {
  const sol = solveRiverAuto(toSpot(c), c.iterations, {
    averaging: 'adaptive',
    targetExploitability: c.targetExploitability,
  });
  const original = compressStrategy(sol, c);
  return {
    mode: 'compress' as const,
    config: c,
    backend: riverBackend(),
    board: sol.spot.board,
    iterations: sol.iterations,
    exploitability: sol.exploitability,
    ...original,
    portable: distillPlaybook(sol, c, original),
  };
}
export function runOpponentStudy(c: OpponentConfig) {
  const report = runOpponentLab(c, solveRiverAuto);
  return {
    mode: 'opponent' as const,
    config: c,
    backend: riverBackend(),
    board: toSpot(c).board,
    ...report,
  };
}
/** Keep a trained tree in memory to navigate new paths without retraining.
 * Reports only contain serializable numbers, actions and card identifiers. */
export function createStudySession() {
  let cached: { key: string; game: FlopSolution } | undefined;
  return function study(request: StudyRequest) {
    if (request.mode === 'menu') return { mode: 'menu' as const, ...runMenuSearch(request.config) };
    if (request.mode === 'arena') return { mode: 'arena' as const, ...runArena(request.config) };
    if (request.mode === 'sizing') {
      const report = runSizingAudit(request.config);
      return {
        mode: 'sizing' as const,
        ...report,
        backend: riverBackend(),
        board: toSpot(request.config).board,
        iterations: report.exact.iterations,
        exploitability: report.exact.exploitability,
      };
    }
    if (request.mode === 'compress') return runCompression(request.config);
    if (request.mode === 'opponent') return runOpponentStudy(request.config);
    const { line = [], ...tree } = request.config;
    if (!Array.isArray(line) || !line.every((x) => typeof x === 'string'))
      throw new Error('Use an array of actions and card names.');
    const key = JSON.stringify(tree);
    if (!cached || key !== cached.key) {
      cached = undefined;
      cached = { key, game: solveFlopConfig(tree) };
    }
    const { game } = cached;
    const { kind, board, pot, next } = game.describe(line);
    const decision = kind === 'action' ? game.inspect(line) : null;
    const runouts = kind === 'chance' ? game.runouts(line) : [];
    if ((decision && !decision.rows.length) || (kind === 'chance' && !runouts.length))
      throw new Error('No hands reach this path. Try another action.');
    return {
      mode: 'flop' as const,
      config: request.config,
      line,
      board,
      pot,
      kind,
      next,
      decision,
      runouts,
      iterations: game.iterations,
      decisionCount: game.decisionCount,
      storedDecisionCount: game.storedDecisionCount,
      exploitability: game.exploitability,
      ev: game.ev,
    };
  };
}
export type StudyReport = ReturnType<ReturnType<typeof createStudySession>>;
