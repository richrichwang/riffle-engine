# Short river clocks

For an immediate strategy on a previously prepared game, use [the 1.6 service API](deadline16.md). The worker timings on this page describe the 1.6 preview. The one-off solver API is unchanged.

The 1.5 benchmark stopped at the first complete update after 50 ms. On Q♠ 8♠ 9♥ Q♥ A♠ one call reached that check after 101.70 ms, giving an opening policy with a 62.7348-chip gap. Two repeats took thousands of steps. That benchmark recorded no phase times, so it cannot tell us why the pause happened.

We reproduced the failure on another game in the [instrumented pilot](clock16-pilot.ndjson), board 20 in round 4. Of 122.409 ms wall time, setup took 97.549 ms, one update 3.850 ms and final evaluation and return 21.011 ms. The calling thread consumed 33.637 CPU ms. This is consistent with substantial time off CPU. It does not distinguish scheduling, runtime pauses or other waiting. Reusing a cleared WebAssembly arena alone did not eliminate rare stalls.

## Choose a clock

**One-off solve.** Use a soft budget. The clock starts before range parsing in `solveConfig` and includes backend selection, setup, complete alternating updates, intervening checkpoints and final EV, best responses and policy materialization. The outer benchmark also times the function return. Process startup, imports, CLI serialization, later strategy reads and independent replay are separate. The clock reserves up to a quarter of the budget for the next iteration and scoring. Its estimate uses four times the moving average of inter-update time and a floor of 3% of the budget capped at 2 ms.

```js
import { solveConfig, RiverTimeoutError } from '@riffle/engine';
import config from '@riffle/engine/example.json' with { type: 'json' };

try {
  const result = solveConfig({
    ...config, iterations: 100000, timeBudgetMs: 50, minIterations: 64
  });
  console.log(result.iterations, result.exploitability, result.timingMs);
} catch (err) {
  if (!(err instanceof RiverTimeoutError)) throw err;
  console.log(err.stage, err.elapsedMs, err.iterations);
}
```

The same options work in `solveRiver`, `solveRiverAuto`, `solveRiverWasm`, `--solve` and Python's `solve_river`. Numeric APIs start with parsed ranges. Native batch and portfolio modes require fixed work. The clock leaves fixed-iteration behavior unchanged. With a clock, the default minimum is two updates or the iteration cap if lower. The first update starts from the opening prior. When setup exhausts the budget or training runs out of time before the minimum, the solver throws `RiverTimeoutError` instead of returning that initial strategy. A requested target or explicit stop callback can end a solve early. Setting `minIterations: 1` explicitly allows a one-step diagnostic even after setup has consumed the entire budget. Check `timingMs.firstUpdateOnly`, `timingMs.overrun` and especially the measured exploitability. A minimum update count alone cannot certify quality.

**Repeated requests for an identical game.** The optional Node worker prepares a strategy before accepting requests. This is useful if training may be interrupted and a policy must be available. It requires a separate session for each game. Preparation has real cost.

```js
import { toSpot } from '@riffle/engine';
import { prepareRiverDeadline } from '@riffle/engine/deadline';
import config from '@riffle/engine/example.json' with { type: 'json' };

const session = await prepareRiverDeadline(toSpot(config), 125);
try {
  console.log(session.setupMs, session.baselineGap);
  const reply = await session.solve(50);
  console.log(reply.source, reply.elapsedMs, reply.solution.exploitability);
} finally {
  await session.close();
}
```

The worker prepares a 125-update baseline by default and sends a copy to the caller. Total preparation is reported as `setupMs`, including `baselineMs`. A separate caller timer runs while the worker attempts one fresh solve. `worker` means an on-time reply improved the baseline gap. Otherwise the caller returns the baseline with `deadline`, `busy` (prior request still running) or `safer-baseline`. Late worker results are discarded and overlapping requests do not queue. There is no automatic retry. The deadline cannot preempt a paused caller, a running update, scoring or message handling. Use `elapsedMs` for the caller and check `source` before attributing iterations to a request.

## Preview measurements

The [preview comparison](clock16.ndjson) used Node 24.24.0, one pinned CPU on a shared AMD EPYC 9V74, the same 36 weighted games and six rotations per game. Each arm also ran in twelve fresh processes on the original adverse board. A warm-up on a separate board preceded warm measurements. Each returned policy was replayed through the independent arena outside the clock. Times are milliseconds, including final scoring. Percentiles use nearest ranks.

| Warm arm, 216 requests each | Median updates | Minimum | Median total | p95 | p99 | Maximum | Over 50 ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1.5.0 callback | 2,526.5 | 1 | 50.12 | 53.31 | 58.88 | 445.05 | 216 |
| Reuse with same callback | 2,561.5 | 1 | 50.11 | 52.06 | 63.39 | 111.13 | 216 |
| 1.6 inclusive | 2,453.5 | 66 | 48.65 | 52.22 | 65.83 | 123.25 | 14 |

Both callback arms intentionally train to at least 50 ms before final scoring. The inclusive arm reserved time for scoring. All 216 inclusive runs returned policies. The worst took 79.18 ms in the final scoring and return interval alone. Its p99 total was worse than 1.5. The cold inclusive arm took a median 49.17 ms, maximum 50.022 ms and completed at least 928 updates. The pilot used a 1% scoring reserve floor capped at 1 ms and permitted one-step results. Deterministic tests replay the observed setup and training pauses against the final guard.

The [preview worker test](clock16-worker.ndjson) induced a 110 ms worker pause on the original adverse game. The caller returned the 0.07097-chip baseline in 49.75 ms and discarded the stale reply. Preparing that game took 138.20 ms. In a separate run across 36 games with three calls each, median preparation was 94.46 ms, including 4.02 ms for the baseline. The 108 requests returned 81 fresh policies and 27 baselines (14 deadline and 13 busy). Median caller time was 46.15 ms, p99 54.94 ms and maximum 56.13 ms, with eight overruns. Preparation is excluded from those request latencies. Mean gap was 2.393 basis points versus 0.427 for the synchronous inclusive panel. These are different trials. Neither is a hard real-time guarantee.

The [original three-way callback rerun](clock16-peer.ndjson) retained all 108 timed results per solver. Tapered Riffle completed at least 479 updates, with a 51.16 ms p99 and 53.93 ms maximum training clock. The original adverse game reached 1,787, 2,442 and 2,584 updates. This time poker-flopsolve had a one-step 205.63 ms stall. Win counts and mean chip edges under these clocks are sensitive to rare interruptions.

## Reproduce

Use Node 24 on Linux. Substitute a permitted core for CPU 8. The worker requires the built JavaScript files. Use the [preview commit](https://github.com/richrichwang/riffle-engine/tree/5b490165102cb1ebb013202aaf0cf1de42550147) for the historical worker. The [release study](deadline16.md) compares both builds. The benchmark records every request, including timeouts with a null gap. Setup is unavailable for the historical callback arms. The pilot records are retained separately.

```sh
npm ci
npm run build
old=$(mktemp -d)
tar -xzf downloads/riffle-engine-1.5.0.tgz -C "$old"
taskset -c 8 node scripts/clock16.mjs "$old/package" build/river
taskset -c 8 node --import tsx scripts/small15clock.mjs 50
taskset -c 8 node --import ./scripts/clock16-stall.mjs scripts/clock16-worker.mjs build/river --stall
taskset -c 8 node scripts/clock16-worker.mjs build/river
python3 scripts/clock16report.py
node --import tsx --test research/solver/clock16.test.ts
```
