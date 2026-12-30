# Cold river latency in 1.9

December 29, 2026

Every fresh process finished within 50 ms in this paired run, **216 of 216 on each version**. Riffle 1.9 reduced median latency on 35 of 36 games without added load and 32 of 36 games with a busy worker on the same CPU. Both versions ran all 512 updates. The full returned strategies were identical.

| CPU load | Version | Calls below 50 ms | Median ms | p95 ms | Maximum ms |
|---|---|---:|---:|---:|---:|
| Plain | 1.8 | 108/108 | 8.25 | 11.28 | 13.27 |
| Plain | 1.9 | 108/108 | 6.74 | 11.00 | 29.14 |
| Loaded | 1.8 | 108/108 | 16.28 | 24.04 | 27.18 |
| Loaded | 1.9 | 108/108 | 15.57 | 19.98 | 23.35 |

The 1.9 plain maximum rose to 29.14 ms on game 28. Its other two trials took 9.07 and 8.60 ms. These clocks cannot isolate the cause. The [earlier 1.8 study](fresh18.md) observed a loaded call above 100 ms, even though 1.8 met the target every time here. A hard 50 ms deadline remains unproven. The test covers small river games only.

## What changed

The [small native sweep](fresh18.hpp) previously normalized the predicted regrets on a separate traversal, then repeated normalization after reading an average policy at a checkpoint. It also checked which child reaches to propagate on every traversal.

The sweep now plans those reach operations once. It normalizes each hand's next policy while updating regrets and averages, then retains that normalized policy in the forecast buffer. The checkpoint evaluator can overwrite its separate policy buffer without disrupting training. Two-, three- and four-action nodes use specialized loops. Other action counts use the same arithmetic with a variable loop bound.

Independent hands run in groups of eight doubles on AVX-512, four on AVX and two on the baseline SIMD path. Remainders use the narrower groups, with the original padding to an even hand count. The order of action sums, discount schedule, full-precision division and checkpoint selection are unchanged. No trained values carry across calls.

## How we checked

The [paired runner](../../scripts/cold19.mjs) selects all 36 weighted entries of the [small river panel](small15.ndjson), spanning 1,026–2,244 padded hand-action cells. Each load condition runs three pairs per game and alternates which version launches first. Both binaries use the 1.8 Node caller. Each timer includes process launch, text parsing, tree construction, training, scoring, complete strategy output, process exit and JSON decoding. The Node caller and OS file cache can stay warm. Each solve starts a new native process with zero regrets.

Each profile must exactly match an independent replay with the 1.8 WebAssembly path, including all hands, decisions, actions, rows, selected checkpoint, EV, best-response floors and exploitability. The 36 profiles contain 21,043 strategy rows and average 1.0193 basis points of pot exploitability. The arena independently enumerates compatible deals and checks the reference gap to within 1e-8 chips. Verification runs outside the timers. A separate set of 144 controls compares the raw CLI bytes across varying hand counts, menu sizes, checkpoint boundaries and the recursive fallback.

The [raw observations](cold19.ndjson) retain all 432 timed calls, including the largest spikes. The table uses pooled medians and nearest-rank p95. Game wins compare each game's two medians of three trials. Runs used CPU 8 on a shared AMD EPYC 9V74 with Linux, GCC 14.2 and Node 24.24.0. The loaded condition adds one continuously busy worker pinned to that CPU.

## Reproduce from the repository root

Use an available logical CPU in place of 8. Both local builds target the host CPU. Keep the archive in a separate directory to avoid overwriting any previous results.

```sh
npm ci
work=$(mktemp -d)
tar -xzf downloads/riffle-engine-1.8.0.tgz -C "$work"
node --input-type=module -e 'const {buildNative} = await import(process.argv[1]); buildNative(process.argv[2])' \
  "$work/package/research/solver/native.js" "$work/v18"
node --import tsx --input-type=module -e 'import {buildNative} from "./research/solver/native.ts"; buildNative(process.argv[1])' "$work/v19"
taskset -c 8 node scripts/cold19.mjs --edges "$work/v18" "$work/v19"
taskset -c 8 node scripts/cold19.mjs "$work/package" "$work/v18" "$work/v19" > "$work/cold.ndjson"
node scripts/cold19.mjs "$work/cold.ndjson"
```

Run `node scripts/cold19.mjs` without arguments to verify and summarize the committed archive.
