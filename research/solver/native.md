# Parallel river batches

For native multi-street games see [the flop and turn API](native19.md). The same executable handles all three streets.

Riffle can train independent river spots on CPU threads. It uses the same two-lane C++ discounted CFR kernel as WebAssembly. A batch returns all decision rows, best-response floors, self-play EV and exploitability in input order. An individual tree stays on one thread. For a single small solve the native process startup may cost more than the solve itself.

## Use the optional Node module

Install the engine archive, then save this as `batch.mjs`. Run it with Node 24 in a writable directory on Linux or macOS with a recent GCC or Clang C++17 compiler. Set `CXX` to a compiler executable if needed. The example creates a fresh binary in a temporary directory, runs it and removes the directory.

```js
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toSpot } from '@riffle/engine';
import { buildNative, solveRiverBatchNative } from '@riffle/engine/native';
import input from '@riffle/engine/arena-example.json' with { type: 'json' };

const dir = mkdtempSync(join(tmpdir(), 'riffle-'));
try {
  const binary = buildNative(join(dir, 'solve'));
  const boards = ['Ks 7h 7d 4c 2s', 'As 9s 5d 5c 2d', 'Jh 6h Th 9s Ts', '9c 3c Th 5s 6h'];
  const spots = boards.map(board => toSpot({ ...input, board }));
  const solutions = solveRiverBatchNative(spots, 500, {
    binary, threads: 4, averaging: 'balanced',
  });
  console.table(solutions.map((s, i) => ({
    board: boards[i], oop: s.ev[0], ip: s.ev[1], gap: s.exploitability,
  })));
  console.log(solutions[0].strategy(solutions[0].root)[0]);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
```

For repeated runs, call `buildNative` once with a permanent output path and reuse that trusted executable. Its parent directory must exist. Builds never replace an existing file. Rebuild when upgrading the engine. Installation alone runs no compiler. The native module uses a synchronous process with local pipes, so call it from a worker for a responsive UI. Keep the executable and compiler path under your control.

The C++ pool picks up queued tasks dynamically. Training state belongs to each task. The wrapper validates the numeric spots, builds the betting trees and computes the card strengths and discount factors once. The native kernel sorts hands, applies card removal and runs the training and best-response passes. The tests compare every row to WebAssembly for uneven, weighted and full ranges, additional wagers, early stopping and every averaging schedule.

The thread count defaults to the smaller of eight and the available parallelism. It accepts 1–64 and uses at most one per job. Batch limits are 1,024 jobs, one million nodes and 128 MiB of results. Each job allows one million iterations, 128 levels, 4,096 choices at a decision and a conservative 256 MiB training-vector budget. Peak memory includes simultaneous jobs, the trees and several copies of the result data. Split large requests into smaller batches.

## Measured throughput

[Raw samples and ranges](native-results.ndjson) cover eight seeded boards with two weighted range templates on each board. The 16 river spots span 210–580 live combinations per seat and 2,350,091 compatible hand pairs counted across spots. Each pot starts at 100 chips. Both players can bet 50, 100 or 150 with a single pot-sized raise capped by the stack. The medium template uses 350 behind and the wide template uses 650. These are synthetic ranges for relatively quiet prior streets. They do not estimate how often players reach these spots.

| Engine | Threads | Iterations per spot | Median ms per 16 spots |
| --- | ---: | ---: | ---: |
| Riffle native adaptive | 1 | 500 | 938.63 |
| Riffle native adaptive | 4 | 500 | 305.21 |
| Riffle WebAssembly adaptive | 1 | 500 | 1,094.54 |
| poker-flopsolve 0.5.0 f64 | 1 | 500 | 4,116.48 |
| Riffle native adaptive, extra work | 1 | 2,000 | 3,602.07 |

Four threads yielded **3.08× the one-thread native throughput**. One warm-up preceded five timed batches per configuration, rotating the order. Times include fresh range parsing, tree construction, solving and EV plus best-response calculation. Native times include process startup and full strategy transfer. Compilation, peer policy extraction, parity checks and the cross-play arena are outside the timer. Hardware was a shared AMD EPYC 9V74 environment reporting nine available CPUs with Node 24.24.0 and GCC 14.2.0. This tests the installed JS peer at one worker. Hardware, background load, precision, solver settings and target gap can all change the ordering.

## Does more throughput buy a better strategy?

Both policies play each seat once with the ranges fixed to their seats. The arena sums the weighted EV over all compatible hands. Edge is average EV across seats minus half the pot. Gap is exploitability, the average gain available to each seat's exact best response. Values below are chips per 100-chip pot, averaged equally over spots. The opponent is always poker-flopsolve f64 at 500 iterations. The harness verifies identical cards, range weights, actions, terminal payoffs and peer EV. Riffle's two native thread counts reproduced every adaptive WebAssembly probability at 500 iterations.

| Riffle setting | Mean gap | Lower gap than peer | Mean paired edge | Positive edges |
| --- | ---: | ---: | ---: | ---: |
| Peer reference | 0.016639 | — | — | — |
| Adaptive, 500 | 0.016132 | 8/16 | −0.001560 | 1/16 |
| Balanced, 500 | 0.012425 | 16/16 | +0.002140 | 16/16 |
| Adaptive, 2,000 vs peer 500 | 0.001600 | 16/16 | +0.002873 | 16/16 |

Adaptive at 500 lost all eight medium matchups and seven wide ones. A lower mean gap by itself says little about head-to-head EV. The balanced schedule changed both the positive regret exponent and the averaging weights. It improved paired EV on this panel. That comparison is an untimed follow-up, with all prior strategy results reproduced exactly. The 2,000-iteration row is an exploratory **unequal-work** check motivated by the observed timing difference. It does not enforce an equal wall clock. The board samples repeat across templates, and the small absolute edges do not establish broader dominance.

Run the following from the source checkout after `npm ci`. Add `--quick` for a single correctness pass without warm-up.

```sh
node --import tsx scripts/native-bench.mjs > rerun.ndjson
node --import tsx --test research/solver/native.test.ts
```

See [the published bot challenge](native-bot.md) for what happens when a compressed policy faces a different style of play.
