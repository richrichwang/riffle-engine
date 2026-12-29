// Run against compiled JS. Pass --import ./scripts/clock16-stall.mjs to Node
// and --stall to this script for an isolated 110 ms worker pause.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
const root = resolve(process.argv[2] ?? 'build/river', 'research/solver');
const { prepareRiverDeadline } = await import(pathToFileURL(resolve(root, 'clock16-worker.js')));
const { toSpot, evaluateArena } = await import(pathToFileURL(resolve(root, 'index.js')));
const stall = process.argv.includes('--stall');
const rows = readFileSync(new URL('../research/solver/small15.ndjson', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s))
  .filter((r) => r.seed !== null && (!stall || r.i === 42));
for (const { i, spot, deals, budgets } of rows) {
  const { board, oop, ip, pot, stack, bets, raises, cap } = spot;
  const s = toSpot({
    board,
    oop,
    ip,
    pot,
    stack,
    betSizes: [bets, bets],
    raiseSizes: raises,
    maxRaises: cap,
    iterations: 125,
  });
  const session = await prepareRiverDeadline(s, 125);
  const scores = [];
  try {
    assert.ok(
      Math.abs(
        session.baselineGap - budgets.find((x) => x.iterations === 125).scores[2].exploitability,
      ) < 1e-8,
    );
    for (let j = 0; j < 3; j++) {
      const start = performance.now();
      const r = await session.solve(50);
      const elapsed = performance.now() - start;
      const { source, solution: g } = r;
      assert.ok(g.exploitability <= session.baselineGap);
      if (source !== 'worker') assert.equal(g.iterations, 125);
      const arena = evaluateArena(g, [{ name: 'returned', strategy: g.strategy }]);
      assert.equal(arena.deals, deals);
      assert.ok(Math.abs(arena.profiles[0].exploitability - g.exploitability) < 1e-8);
      scores.push({ source, elapsed, iterations: g.iterations, gap: g.exploitability });
      if (stall && j === 0) {
        assert.equal(source, 'deadline');
        assert.equal((await session.solve(50)).source, 'busy');
        g.spot.board.length = 0;
        await delay(130);
      }
    }
    console.log(
      JSON.stringify({
        i,
        stall,
        baselineMs: session.baselineMs,
        setupMs: session.setupMs,
        baselineGap: session.baselineGap,
        scores,
      }),
    );
  } finally {
    await session.close();
  }
  await assert.rejects(session.solve(50), /closed/);
}
