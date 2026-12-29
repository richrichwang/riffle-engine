import {
  adaptRiver,
  parseOpponentHistory,
  type Observation,
  type OpponentHistory,
  type OpponentOptions,
  type OpponentConfig,
} from './opponent.js';
import { solveRiverAuto } from './backend.js';
import { toSpot } from './lab.js';
import { sizeBand } from './opponentHistory.js';
import type { Solution } from './river.js';

export type TrackerOptions = Omit<OpponentOptions, 'history'> & {
  /** Maximum distinct completed river hands for this alias, in arrival order. */
  windowHands?: number;
};
export type TrackerSnapshot = {
  format: 'riffle-track-1';
  opponent: string;
  windowHands: number;
  records: Observation[];
};

/** Incremental analysis of completed hands. Never reads game clients or deals.
 * A sliding window prevents ancient observations from dominating after a shift.
 * The underlying game is solved once for the whole session. */
export function createTracker(sol: Solution, options: TrackerOptions, saved?: TrackerSnapshot) {
  const { windowHands = 200 } = options;
  if (!Number.isSafeInteger(windowHands) || windowHands < 1 || windowHands > 100000)
    throw new Error('Choose a window from 1 to 100000 hands.');
  const { opponent, line, hero, priorWeight, minSamples, riskBudget } = options;
  const params = {
    opponent: opponent.trim(),
    line: [...line],
    hero,
    priorWeight,
    minSamples,
    riskBudget,
  };
  if (
    saved &&
    (saved.format !== 'riffle-track-1' ||
      saved.opponent !== params.opponent ||
      saved.windowHands !== windowHands)
  )
    throw new Error('Tracker snapshot does not match this alias and window.');
  let recent = new Map<string, Observation[]>();
  const records = () =>
    Array.from(recent.values())
      .flat()
      .map((r) => ({ ...r }));
  const context = (x: Observation) => [x.position, x.facing, sizeBand(x.facingSize)].join('/');
  function append(input: OpponentHistory) {
    const observations = parseOpponentHistory(input);
    const batch = new Map<string, Observation[]>();
    for (const x of observations) {
      if (x.player !== params.opponent || x.street !== 'river' || recent.has(x.handId)) continue;
      let hand = batch.get(x.handId);
      if (!hand) batch.set(x.handId, (hand = []));
      if (!hand.some((r) => context(r) === context(x))) hand.push(x);
    }
    const next = new Map(recent);
    for (const [id, rows] of batch) next.set(id, rows);
    for (const id of next.keys()) {
      if (next.size <= windowHands) break;
      next.delete(id);
    }
    recent = next;
    return { accepted: batch.size, retained: recent.size };
  }
  if (saved) append(saved.records);
  function snapshot(): TrackerSnapshot {
    return { format: 'riffle-track-1', windowHands, opponent: params.opponent, records: records() };
  }
  function report() {
    return adaptRiver(sol, { ...params, history: records() });
  }
  return { append, snapshot, report };
}
export type TrackingConfig = Omit<OpponentConfig, 'history'> & {
  windowHands?: number;
  batches: OpponentHistory[];
  snapshot?: TrackerSnapshot;
};
export function runTracker(c: TrackingConfig) {
  if (!Array.isArray(c.batches))
    throw new Error('Supply chronological batches of completed hands.');
  const sol = solveRiverAuto(toSpot(c), c.iterations, {
    averaging: 'adaptive',
    targetExploitability: c.targetExploitability,
  });
  const tracker = createTracker(sol, c, c.snapshot);
  const checkpoints = c.batches.map((batch) => {
    const counts = tracker.append(batch);
    const { nodes, safety, matchedNodes } = tracker.report();
    return { ...counts, nodes, safety, matchedNodes };
  });
  const report = tracker.report();
  return {
    iterations: sol.iterations,
    exploitability: sol.exploitability,
    report,
    checkpoints,
    snapshot: tracker.snapshot(),
  };
}
