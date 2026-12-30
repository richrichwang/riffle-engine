# Why short turn and flop solves were slow

The [preview benchmark](wide16.md#short-runs) showed that Riffle often finished its training steps quickly yet lost the race after setup. On K♦ 9♦ 5♣, Riffle used 599 ms less training time than poker-flopsolve but spent 898 ms more in setup. Removing a second of setup matters more on a three-second job than a 45-second one.

In the new [paired test](setup16.ndjson), the median reduction in setup time across the ten games was **54.5%**. The five flops fell by a median of **60.9%** and the five turns by **48.0%**. These measurements hold the preview's training code fixed. They describe the cost before the first update.

## Where the work went

A CPU profile of the preview's K♦ 9♦ 5♣ solve showed repeated calls to the hand evaluator, hand sorting, building lookup tables and filtering ranges. The input has 176 and 179 live hands and 1,429 suit representatives for 2,352 ordered public runouts. Even though the solver reuses ranks for reversed runouts, creating separate card-count arrays, callbacks and maps for many thousands of hands added work before training. The source loader also adds function naming code inside nested helpers. The compiled control below checks how much of the improvement survives without that loader.

- [Showdown preparation](river.ts) computes rank and suit masks once per board, then adds the two private cards. When both players have the same combination, its score is computed once. An integer lookup table connects the two players' hand indices, even if the private cards are reversed.
- Each hand's sort key combines its exact rank with the original row in the low eleven bits. This lets a typed array sort the keys directly while keeping ties in their original order. The solver relies on this order for consistent floating-point sums.
- [Public boards](wide.ts) build each child range and its mapping back to the parent in one pass. Frames share a lookup method. Reversing the final two public cards shares matchup data and retains separate strategies. [Suit remapping](symmetry.ts) now fills typed indices directly.

## Measurements

Each entry is the median of four setup times per version in milliseconds. The final column compares the two medians. The overall result above takes the median of the ten per-board reductions. Each run started a fresh Node process with one solver worker on a pinned CPU. The code alternated which version went first. The shared AMD EPYC 9V74 was running other jobs, and outliers are included in the data.

| Board | Preview (ms) | New setup (ms) | Reduction (%) |
|---|---:|---:|---:|
| Qh 7h 4s 9s | 121.1 | 62.9 | 48.0 |
| Kd 9d 5c | 1030.1 | 358.8 | 65.2 |
| Jc 7c 2d Ts | 167.8 | 71.9 | 57.1 |
| As 9s 6s | 315.3 | 141.7 | 55.0 |
| Th 9d 4h Qd | 121.0 | 78.3 | 35.3 |
| Qh 8h 3h | 810.0 | 266.7 | 67.1 |
| Ks Td 7s | 436.5 | 170.7 | 60.9 |
| Ah 8d 6h 4s | 90.3 | 50.0 | 44.7 |
| 5d 6d 7d | 333.6 | 153.3 | 54.0 |
| Tc 9h 8s 7d | 133.1 | 66.8 | 49.8 |

The table uses Node 24.24.0 with `tsx` to match the [short-run script](../../scripts/wide16speed.mjs). We repeated K♦ 9♦ 5♣ separately using JavaScript compiled with the same TypeScript project as the package. Its setup took **696.9 ms in the preview and 283.3 ms with the changes**, down 59.3%. This additional control has eight fresh processes, excluded from the ten-board calculation.

The [runner](../../scripts/setup16pairs.py) copies the [preview](https://github.com/richrichwang/riffle-engine/tree/5b490165102cb1ebb013202aaf0cf1de42550147) into two temporary directories. One copy gets just the new board, matchup and suit code. Both use the preview's compact training schedule and WebAssembly. The [per-process script](../../scripts/setup16.mjs) reads the solver's setup clock, including range parsing, tree construction, matchup preparation and initializing WebAssembly buffers. Process startup, imports, actual training, scoring and export are separate. All pairs returned identical seat EVs, best-response floors and representative counts after one full update. A [separate check](setup16.test.ts) compares every legal hand on 60 boards with the original evaluator, covering all nine categories and tied ranks. These checks isolate setup work. They cannot predict how much time the final training schedule saves or how accurately it converges.

## Reproduce

Run in a checkout with the preview commit available, Linux, Python 3 and Node 24. Substitute permitted CPU IDs. The two source groups ran concurrently. The compiled check ran on CPU 5 once its source group finished.

```sh
npm ci
preview=$(mktemp -d)
git archive 5b490165102cb1ebb013202aaf0cf1de42550147 | tar -x -C "$preview"
taskset -c 6 python3 scripts/setup16pairs.py "$preview" deep-flop rust-turn rust-a-flop deep-turn rust-b-turn > "$preview/six.ndjson" &
other=$!
taskset -c 5 python3 scripts/setup16pairs.py "$preview" flop rust-flop rust-a-turn rust-b-flop turn > "$preview/five.ndjson"
taskset -c 5 python3 scripts/setup16pairs.py --compiled "$preview" flop > "$preview/compiled.ndjson"
wait "$other"
cat "$preview/five.ndjson" "$preview/six.ndjson" "$preview/compiled.ndjson"
node --import tsx --test research/solver/setup16.test.ts
```
