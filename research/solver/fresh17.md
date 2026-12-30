# Fresh river strategies under a 50 ms budget

**All 216 default calls trained a new policy and returned it within 50 ms on the 36-game panel.** A separate experiment with a new process for each request succeeded on 23 of 24 calls. The remaining cold call timed out during setup at 52.50 ms. These are small river games on a shared machine. No wall-clock guarantee extends to a paused process, an arbitrary tree or an unmeasured device.

## Two ways to train from scratch

```js
import { solveFreshRiver, prepareFreshRiver } from '@riffle/engine';

const game = {
  board: 'Qs 8s 9h Qh As', pot: 100, stack: 250,
  oop: 'AA:0.5,KK,JJ,AKs:0.5,QJs,76s,KJo:0.25',
  ip: 'QQ,99,66,AQs,KQs:0.5,JTs:0.25,54s,KTo:0.5',
  betSizes: [[0.4, 0.75], [0.75, 1.5]], raiseSizes: [0.5, 1], maxRaises: 1,
};
const first = solveFreshRiver(game, { timeBudgetMs: 50 });
console.log(first.opening, first.solution.exploitability, first.elapsedMs);

// If the exact same game will recur, prepare just its layout.
const session = prepareFreshRiver(game);
const request = { timeBudgetMs: 50, iterations: 256, minIterations: 256 };
const next = session.solve(request);
console.log(session.setupMs, next.solution.iterations, next.overrunMs);
```

Both calls are synchronous and require WebAssembly SIMD. A numeric `RiverSpot` also works. Every result includes all decision probabilities via `solution.strategy(decision)`, self-play EV, both best-response floors and opening rows. Both paths block their calling thread. Use a separate application worker if blocking the UI is unacceptable.

- **Changing games.** `solveFreshRiver` parses ranges, builds the game, trains, scores and reads the opening inside the timer. The [WASM encoder](wasm.ts) shares board ranking and stable typed-array sorting with the wide solver. Shared private combinations are ranked once and remapped to the correct opposing row.
- **Repeated game.** `prepareFreshRiver` clones and freezes the game layout and allocates a dedicated WASM arena. Preparation performs zero training. Before every request the solver clears the policy, regrets, strategy totals, forecast and traversal scratch, then resets the kernel schedule. Each result owns its own exported policy. Release the session when done. A changed range, stack, board or menu requires a new session.
- **Previously trained strategy.** [The older service](deadline16.md) has a different purpose. Its `serve` reads an existing strategy and `solve` can return a fallback. The [fresh API](fresh17.ts) has no cached policy or deadline timer waiting on a worker.

The new API defaults to a 512-step ceiling, overridden by a text input's `iterations` or, with highest priority, the request's `iterations`. It aims to stop at the first complete update after 18 ms of a 50 ms budget once at least 125 updates have run. This leaves room for scheduling delays, best responses and export. In general the reservation is the smaller of 32 ms and 64% of the budget. A lower step cap, an explicit minimum or the outer clock can change when training stops. The clock throws `RiverTimeoutError` if it cannot complete the requested minimum (default two). Check `overrunMs` on successful returns. A completed result can still be late. Earlier checkpoints can supply the chosen strategy. Inspect `solution.policyIteration` and the measured gap.

## Paired comparison

[Raw requests](fresh17.ndjson) · [Runner](../../scripts/fresh17.mjs) · [Reporter](../../scripts/fresh17report.py)

On Node 24.24.0, one pinned logical CPU of a shared AMD EPYC 9V74 ran three requests per [weighted game](small15.ndjson), 1,026 to 2,244 padded hand-action cells. Loaded adds a busy worker on that CPU. Plain still shares the host. The six possible arm orders rotate across games. The timer includes opening retrieval and excludes process startup, imports and subsequent independent arena replay. Each solver gets the same 50 ms allowance. Preparation for a 1.6 worker costs an additional median 81.15 ms plain or 166.18 ms loaded. Other rows include game setup. Percentiles use nearest ranks.

| Load | Solver | Median ms | p95 ms | Maximum ms | Over 50 ms | Fresh by 50 ms | Median returned steps | Mean gap, bp of pot |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Plain | 1.6 worker | 32.86 | 40.74 | 68.70 | 3 | 93/108 | 1,507 | 1.1454 |
| Plain | 1.6 direct | 48.67 | 51.90 | 68.34 | 9 | 99/108 | 2,523 | 0.0729 |
| Plain | 1.7 fresh | 10.73 | 18.45 | 29.38 | 0 | 108/108 | 512 | 1.2020 |
| Loaded | 1.6 worker | 35.56 | 51.89 | 97.45 | 9 | 29/108 | 125 | 9.8208 |
| Loaded | 1.6 direct | 49.03 | 55.35 | 76.77 | 45 | 63/108 | 1,169.5 | 0.7232 |
| Loaded | 1.7 fresh | 18.13 | 24.42 | 41.81 | 0 | 108/108 | 482.5 | 2.1348 |

The 1.6 direct arm uses `solveConfig` with a 50 ms clock and a million-step ceiling. Its extra updates bought lower exploitability on average under both loads. That option remains available. The 1.6 worker averages include 125-step fallback policies. A response counts as fresh only when the solver actually returned a new strategy. All 216 default 1.7 solves completed at least 125 steps in this test. An earlier implementation using the old hand encoder and no 512-step ceiling exceeded 50 ms twice in 216 calls, including one setup timeout. Individual stalls vary across runs.

For cold tests we started a separate process for every board, with no prior solve before the timer. Plain succeeded 12/12 with median 18.51 ms and maximum 25.84 ms. Loaded succeeded 11/12 with median 25.29 ms and maximum 52.50 ms. Process launch and imports were still outside the clock.

## Fixed-work comparison

[125 and 500 steps](fresh17fixed.ndjson) · [256 steps](fresh17standalone.ndjson) · [Fixed reporter](../../scripts/fresh17fixedreport.py)

Here the minimum equals the cap. Timeouts count as failures even when raised before 50 ms. A result after 50 ms also fails. The [125/500 runner](../../scripts/fresh17fixed.mjs) alternated first positions against the 1.6 direct implementation. In all 423 pairs where both completed the requested training, every strategy row, EV and best-response floor agreed exactly. The [256 runner](../../scripts/fresh17standalone.mjs) used separate processes per arm and replayed every successful policy after timing all calls.

| Work per request | Plain median ms | Loaded median ms | Plain on time | Loaded on time |
|---|---:|---:|---:|---:|
| 1.6 direct, 125 | 2.72 | 6.43 | 108/108 | 107/108 |
| 1.7 direct, 125 | 2.71 | 7.02 | 108/108 | 107/108 |
| 1.7 direct, 256 | 7.31 | 12.36 | 108/108 | 107/108 |
| 1.7 prepared layout, 256 | 4.87 | 9.42 | 108/108 | 108/108 |
| 1.6 direct, 500 | 10.32 | 20.44 | 106/108 | 103/108 |
| 1.7 direct, 500 | 9.93 | 17.89 | 107/108 | 105/108 |

The 256-step prepared layout cost a median 0.76 ms plain and 1.24 ms loaded per game before requests. Maximum request latencies were 33.28 and 18.85 ms. The mean gap was 3.2175 bp in both conditions, compared with 13.4776 bp for 125 steps on the full panel. Each 256-step process first solved an unrelated game. This initial solve took 20.92/35.81 ms direct or 11.84/23.76 ms prepared under plain/loaded conditions respectively. Its separate layout cost 8.98/12.85 ms. The 125-step 1.7 warm-up took 17.09/41.42 ms. Later calls can still stall. One loaded 125-step call timed out after 141.63 ms during setup.

## Reproduce

Use Node 24 on Linux with a permitted CPU ID. Start from the repository root. The reporters default to the archived results.

```sh
npm ci
npm run build
work=$(mktemp -d)
tar -xzf downloads/riffle-engine-1.6.0.tgz -C "$work"
for mode in plain loaded; do
  taskset -c 8 node scripts/fresh17.mjs "$work/package" build/river "$mode" >> "$work/paired"
  taskset -c 8 node scripts/fresh17fixed.mjs "$work/package" build/river "$mode" >> "$work/fixed"
  for arm in direct prepared; do
    taskset -c 8 node scripts/fresh17standalone.mjs build/river "$mode" "$arm" >> "$work/separate"
  done
  for game in 42 8 11 14 17 20 23 26 29 32 35 38; do
    taskset -c 8 node scripts/fresh17.mjs "$work/package" build/river "$mode" "$game" >> "$work/paired"
  done
done
python3 scripts/fresh17report.py "$work/paired"
python3 scripts/fresh17fixedreport.py "$work/fixed" "$work/separate"
node --import tsx --test research/solver/fresh17.test.ts
```
