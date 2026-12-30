// Diagnostic only. Keep the original results, including all timed losses.
// Ask what the default policy would have achieved at the peer's actual count.
import { readFileSync } from 'node:fs';
import { solveWideFlop, solveWideTurn } from '../research/solver/wide.ts';
import assert from 'node:assert/strict';
for (const file of ['stable18', 'unseen18']) {
  const source = readFileSync(
    new URL('../research/solver/' + file + '.ndjson', import.meta.url),
    'utf8',
  );
  for (const x of source.trim().split('\n').map(JSON.parse)) {
    const r = x.stable ?? x.riffle;
    if ((x.mode ?? x.trial) !== 'timed' || r.exploitability <= x.peer.exploitability) continue;
    const model = (x.config.turn ? solveWideFlop : solveWideTurn)({
      ...x.config,
      backend: 'wasm',
      smallSums: r.smallSums,
      iterations: x.peer.iterations,
    });
    const replay = model.replay();
    assert.ok(Math.abs(replay.exploitability - model.exploitability) < 1e-5);
    console.log(
      JSON.stringify({
        board: x.config.board,
        steps: r.iterations,
        gap: r.exploitability,
        matchedSteps: x.peer.iterations,
        matchedGap: model.exploitability,
        peerGap: x.peer.exploitability,
        replayGap: replay.exploitability,
      }),
    );
  }
}
