# Serving a prepared river policy in 50 ms

For repeated requests on one exact river game, `session.serve(50)` returns a complete policy synchronously. The 50 ms parameter is a soft budget for a background attempt to improve **later** requests. The caller already has the opening decision when the method returns. A new board, range, stack, pot or action menu needs a separate session.

Use `session.solve(50)` if a request should wait for new training. A 50 ms timer cannot wake the caller while its thread is paused. The [single-call solver](clock16.md) has a separate clock and minimum-work guard.

## Node example

```js
import { toSpot } from '@riffle/engine';
import { prepareRiverDeadline } from '@riffle/engine/deadline';
import game from '@riffle/engine/example.json' with { type: 'json' };

const session = await prepareRiverDeadline(toSpot(game), 2048);
try {
  console.log('Preparation ms', session.setupMs);
  const first = session.serve(50);
  console.log(first.source, first.elapsedMs, first.solution.exploitability);
  console.log(first.solution.hands[0][0], first.solution.root.actions, first.opening[0]);

  // The policy above is ready. Inspect the refresh separately.
  const update = await first.refreshDone;
  console.log(update.source, update.iterations, update.accepted, update.error);
  const next = session.best();
  console.log(next.exploitability);
} finally {
  await session.close();
}
```

- `prepareRiverDeadline(spot, iterations)` starts one Node worker and prepares a complete strategy. The default is 125 updates. Use 2,048 when higher first-request quality warrants longer preparation. `setupMs` includes thread startup, compilation, solving, transfer and constructing the prepared view. `baselineMs` measures solving and formatting inside the worker.
- `serve(refreshBudgetMs, iterations)` serves a frozen view. `source` is `baseline` or `cached` and `solution.iterations` belongs to the previous solve. The opening matrix follows the root player's hand order. Other actions are available from `solution.strategy(decision)` as independent arrays. `best()` returns a mutable copy of the best complete policy without triggering work.
- `refresh` is `started`, `busy`, `skipped` or `error`. Only one solve can run per session. Overlapping requests skip training and never queue. `refreshDone` resolves separately, including on close or worker error. The receipt shows the scored candidate's iteration count and exploitability, zero iterations for skipped work, or null for unobserved work. A candidate can beat the baseline yet fail to beat the cache. Only `accepted: true` replaces the cache. Late results are discarded. No averaging across snapshots occurs.
- `await session.solve(50)` attempts a fresh strategy and compares it with the original baseline. It still returns that baseline on a missed cutoff, busy worker or worse result. Successful improvements can also update the cache. If training fails, this method rejects. A subsequent `serve` can still return the last good policy and report a refresh error. Close the worker when finished.
- Callers can be preempted even during a memory read. If a host pause would be unacceptable, retain the returned opening before entering the time-critical part of the application.

## Why the preview missed 50 ms

On the original 108 calls, seven of eight late returns were deadline fallbacks. Six of the eight occurred on the first request. The preview set its timer for about 49 ms and cloned the game on the return path. Delayed timer wakeup or a pause while copying could exhaust that last millisecond.

In 1.6 the worker trains the baseline, warming the same execution path used for subsequent requests. One transferable float64 buffer carries the probabilities. The caller freezes each accepted view with its opening matrix once. A pilot that still copied the game on every immediate call saw a 71.70 ms busy return despite skipping training. That observation motivated moving the copy out of service entirely. The pilot did not identify the cause of the thread delay.

At 50 ms, `solve` requests worker completion at 33 ms and schedules a fallback around 36 ms. That leaves 3 ms for transfer and 14 ms for timer or scheduling delays. With budget B in milliseconds, the reserves are min(3, 0.06 B) and min(14, 0.28 B). The worker also allows time for scoring inside its allocation. The same limits govern background refreshes. When the caller sleeps past the cutoff, an existing policy is still available. Waiting for the timer can still take longer than B.

## Immediate service

Each row covers 36 [weighted river games](small15.ndjson), three requests per game. The [service benchmark](../../scripts/deadline16serve.mjs) measures the complete synchronous call, including refresh dispatch and retrieval of the already materialized opening. It waits for the refresh receipt **outside** the service clock before the next observation. Requests sent closer together may reuse the same strategy more often. The independent arena checks every served policy after that receipt. All [service records](deadline16serve.ndjson) include both times.

| CPU load | Prep updates | Setup ms | Median ms | p95 ms | p99 ms | Max ms | Responses >50 ms | Refresh receipts >50 ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Plain | 125 | 87.78 | 0.045 | 0.23 | 4.66 | 7.13 | 0/108 | 2/108 |
| Plain | 2,048 | 116.75 | 0.045 | 0.43 | 6.08 | 6.36 | 0/108 | 2/108 |
| Loaded | 125 | 164.78 | 0.047 | 0.46 | 14.25 | 17.76 | 0/108 | 8/108 |
| Loaded | 2,048 | 241.83 | 0.037 | 0.33 | 4.04 | 6.55 | 0/108 | 5/108 |

Preparation and refresh times are separate costs. The setup column gives the median for a new game. A background receipt later than 50 ms does not change a strategy already returned. Mean gaps below are exploitability in basis points of a 100-chip pot, measured on the actual served strategy.

| CPU load | Prep updates | First request | Second | Third | Updates accepted | Reads using an improved policy |
|---|---:|---:|---:|---:|---:|---:|
| Plain | 125 | 13.47763 | 1.94067 | 1.71822 | 54/108 | 68/108 |
| Plain | 2,048 | 0.07978 | 0.07771 | 0.07674 | 15/108 | 21/108 |
| Loaded | 125 | 13.47763 | 5.61930 | 5.48750 | 34/108 | 42/108 |
| Loaded | 2,048 | 0.07978 | 0.07978 | 0.07978 | 0/108 | 0/108 |

**All 432 immediate requests finished within 50 ms.** The worst took 17.76 ms. Seventeen refresh receipts exceeded 50 ms. No update from a given request counts toward its own returned strategy. At 2,048 initial updates under contention every request used the preparation result. Consider `best()` alone when that quality is sufficient and background compute would be wasted.

We also [blocked the worker](../../scripts/clock16-stall.mjs) for 110 ms on the original adverse board. The caller had the opening in 0.299 ms, from a 125-step policy prepared in 106.48 ms. The first refresh timed out, the next improved the cached gap, and the third call used that improvement. These three additional observations are excluded from the 432.

## Waiting for fresh work

The [paired comparison](../../scripts/deadline16.mjs) uses the [1.6 preview](https://github.com/richrichwang/riffle-engine/tree/5b490165102cb1ebb013202aaf0cf1de42550147) and release, alternating which engine runs first by game. Both use 125 preparation steps and three 50 ms requests per game. The timer surrounds the awaited call including the returned strategy. The separate `best()` read and arena replay fall outside it. Every [paired result](deadline16.ndjson) includes fallbacks and misses.

| CPU load | Engine | Setup ms | Median ms | p95 ms | p99 ms | Max ms | >50 ms | Fresh returns | Mean gap bp |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Plain | Preview | 88.24 | 46.17 | 58.29 | 89.00 | 92.50 | 19/108 | 65/108 | 5.2012 |
| Plain | Release | 94.92 | 32.86 | 46.51 | 53.43 | 66.15 | 3/108 | 68/108 | 5.3977 |
| Loaded | Preview | 166.87 | 47.01 | 61.72 | 77.21 | 97.49 | 21/108 | 25/108 | 10.5658 |
| Loaded | Release | 180.77 | 35.09 | 51.15 | 58.53 | 108.55 | 8/108 | 28/108 | 10.4751 |

Misses fell from 40 to 11 across 216 requests per engine. All 11 release misses occurred on deadline replies. The worst loaded return was slower in the release. Median returned iterations on plain runs fell from 1,015 to 725.5, and mean exploitability worsened slightly. Both loaded medians were 125. These costs matter when fresh training is the goal.

A separate injected 110 ms worker pause triggered the 125-step fallback in 36.46 ms after 122.99 ms of setup. During development, one unpaired test had zero misses and another had three, the worst taking 193.78 ms. The original preview observed eight misses on a different run. The paired study includes every request and avoids treating a favorable earlier run as typical.

Both studies used Node 24.24.0 on a shared AMD EPYC 9V74. All process threads were pinned to one logical CPU. The loaded arm added one compute-bound worker on that same CPU. Plain means no artificial contender, with other host activity still possible. Percentiles use nearest ranks. The two tests use separate runs and measure different operations. These are observed latencies, with no hard real-time guarantee.

## Reproduce

Use Node 24 and Linux in the checkout. Replace CPU 8 with one allowed by your system. Extract the preview package from the pinned public commit. Run the following at the repository root. The reporter reads the archived data by default.

```sh
npm ci
npm run build
work=$(mktemp -d)
git show 5b490165102cb1ebb013202aaf0cf1de42550147:downloads/riffle-engine-1.6.0.tgz | tar -xz -C "$work"
taskset -c 8 node --import ./scripts/clock16-stall.mjs scripts/deadline16serve.mjs build/river stall 125 > "$work/serve"
for pair in '125 plain' '2048 plain' '2048 loaded' '125 loaded'; do
  set -- $pair
  taskset -c 8 node scripts/deadline16serve.mjs build/river "$2" "$1" >> "$work/serve"
done
taskset -c 8 node --import ./scripts/clock16-stall.mjs scripts/deadline16.mjs "$work/package" build/river stall > "$work/pairs"
for mode in plain loaded; do
  taskset -c 8 node scripts/deadline16.mjs "$work/package" build/river "$mode" >> "$work/pairs"
done
python3 scripts/deadline16report.py "$work/pairs" "$work/serve"
node --import tsx --test research/solver/deadline16.test.ts
```
