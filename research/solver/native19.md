# Native flop and turn solving in 1.9

For current storage, threading and schedule defaults see the [2.0 migration and measurements](native20.md).

Riffle 1.9 runs a complete postflop solve inside one local C++17 process. It handles private ranges, weighted blockers, future boards, legal betting actions, alternating discounted CFR, best responses and policy queries. There is no JavaScript callback during training. The WebAssembly API remains available for smaller memory footprints and lazy access to arbitrary strategies after the solve.

## Run a solve

Install the [Node archive](https://github.com/richrichwang/riffle-engine/releases/tag/v1.9.0). Run this file with Node 24 and a local GCC or Clang C++17 compiler on Linux or macOS. Rebuild the executable on the target CPU. The build refuses to replace an existing file.

```js
import { buildNative, solveWideNative } from '@riffle/engine/native';

const binary = buildNative('./riffle-solve');
const sizes = { betSizes: [[0.5], [0.5]], raiseSizes: [0.5], maxRaises: 1 };
const game = {
  board: 'Js 7s 3h', oop: 'AA,JJ,AKs,98s', ip: 'QQ,77,AQs,65s:0.5',
  pot: 100, stack: 150, iterations: 32,
  ...sizes, turn: sizes, river: sizes,
  inspect: [[], ['bet 50'], ['check', 'check', '2d']]
};
const r = solveWideNative(game, { binary, threads: 1 });
console.log(r.iterations, r.ev, r.floorEV, r.exploitability);
console.log(r.policies[2].actions, r.policies[2].rows[0]);
```

For a four-card start supply only the starting menu and `river`. Set `budgetMs` to stop after the first complete update crossing the setup and training limit, or earlier at `iterations`. At least one update runs. The cumulative times in milliseconds are `setup`, `clock` through training, and `elapsed` through scoring. Process creation and strategy serialization are outside these clocks. `peakKiB` measures the native process through scoring. It excludes the Node caller and output buffers.

Use `inspect` to request one or more action paths, putting the physical card between streets. Omitting it returns the root. An empty array requests scores alone. Each decision lists its actor (0 for OOP), ordered action labels, and one row per live private hand in the format `[combo, ...probabilities]`. Stack and pot are positive integer chips. Bet sizes are pot fractions, raises are fractions of the pot after calling, and totals in action labels reset on a new street. Hands are two rank-suit pairs and suits are lowercase. Inputs accept decimal weights and percentages.

Cumulative lines are an alternative to street menus. For example, replace all three menus with `lines: [[0, 20, 20, 60, 60, 150], [20, 60, 60, 150]]`. A line lists each successive player's total investment since the start of the game. Equal totals check or call. Folds, checks and calls are always available where legal. Raises below the minimum are rejected unless they move all in. See [three runnable games](open19-games.json). Each fixture contains both a step limit and a time limit. Set `budgetMs: 0` for the fixed test, or raise `iterations` to a large ceiling for the timed test.

The Linux GCC build supports 1–64 OpenMP threads. One thread is the default. Each worker uses private scratch and trains disjoint public boards. The parent combines the returned values in a fixed order. Builds without OpenMP accept one thread. The Node wrapper bounds libgomp spin waiting in a threaded child unless the caller supplies `GOMP_SPINCOUNT` or `OMP_WAIT_POLICY`. The guard for major tracked allocations is 2 GiB. Total RSS can exceed that accounting. Native output is limited to 10,000 queries and 128 MiB through this wrapper.

## What the engine computes

- A public betting tree stores legal actions once. The deal tree maps hands between streets and removes hands blocked by each card. Two suits can be exchanged only when the public cards and both weighted ranges are invariant. The first new card stays fixed for later swaps. Set `isomorphism: false` to expand all deals.
- For each private deal, the conditional chance divisors are 45 possible turns and 44 rivers. Fold values subtract both blocked-card masses and restore the twice-subtracted identical hand. Strict weaker and stronger rank sweeps omit ties. On a forced checkdown or called all-in the engine builds a signed count matrix once per relevant board, then multiplies by opponent reach.
- Eight float32 lanes on AVX2, or four on the fallback path, carry regret updates, reach products, normalized policies and average updates. Small river subtrees pack up to four showdowns and their folds into two sweeps. A last bet followed by fold or call has a direct path. The engine normalizes the next predicted policy as it writes the regret update. Scoring uses the reach-weighted average.
- Each full iteration visits both seats. EV includes half the starting pot, and `floorEV` is each player's guarantee against a best response. Exploitability in chips per hand is half the starting pot minus half the sum of the guarantees. “Full tree” means all compatible deals and all actions in the supplied game. It does not include arbitrary bet amounts. Floating-point ordering can change learned policies, especially at decisions reached with extremely small probability.

### Default update schedules

| Tree | First policy | Prediction | Positive power | Average power | Negative ramp |
|---|---|---:|---:|---:|---:|
| Flop menus | Balanced | 0.20 | 1.50 | 5 | 16 |
| Turn menus with at least five raise sizes and raises enabled | Balanced | 0.10 | 1.50 | 5 | 32 |
| Other turn menus | Balanced | 0 | 1.40 | 5 | 32 |
| Cumulative flop lines | Uniform | 0.35 | 1.25 | 5 | 16 |
| Cumulative turn lines | Uniform | 0.25 | 1.20 | 4 | 6 |

The sparse-line defaults were tuned on the three OpenSolver games. The wide turn forecast was developed on the existing multi-size controls. These are development results. To hold the update algorithm constant across line and menu encodings, specify `openingPrior`, `prediction`, `positivePower`, `averagePower` and `retentionRamp` explicitly. Negative regret retention at step t is min(0.95, t / (t + ramp)). The two [new direct matches](cross19.md) were chosen separately.

## OpenSolver on one CPU

[Fixtures](open19-games.json) · [Controls and source verification](open19.md) · [Paired runs](native19.ndjson) · [Higher precision checks](rescore19.ndjson)

Each entry compares Riffle with OpenSolver 0.1.0 on a 60-chip starting pot. Lower gap is better. Rows give both trials in order, with engine order reversed. Both programs include setup and training through a complete iteration. Scoring and export are extra. The OpenSolver clock adds measured setup to its own solver timer. Both were pinned to the same logical CPU for each pair. Separate games ran concurrently. The host was shared.

| Board | 60-step gap R / O | 60-step seconds R / O, trial 1 | Trial 2 | Limit | Timed steps R / O | Timed gaps R / O |
|---|---:|---:|---:|---:|---|---|
| Qs 8d 7s | 0.03448 / 0.042 | 6.361 / 6.536 | 7.082 / 7.960 | 12 s | 106 / 121, 102 / 114 | 0.010817 / 0.010525, 0.011617 / 0.011973 |
| Ac Td 4h | 0.06733 / 0.096 | 9.689 / 10.848 | 9.986 / 11.625 | 12 s | 63 / 71, 71 / 60 | 0.05828 / 0.063, 0.04512 / 0.096 |
| Qs 8d 7s 2h | 0.22968 / 0.370 | 1.248 / 0.747 | 0.890 / 0.903 | 1 s | 71 / 67, 53 / 73 | 0.16014 / 0.299, 0.29600 / 0.247 |

**The original flop is effectively tied at 12 seconds.** OpenSolver prints a gap to three places. A [second build](../../scripts/rescore19.py) changed just the number of output digits and reran exactly 121 and 114 steps. This reversed the apparent winner of the first timed comparison. The mean difference is about 0.000032 chip. Across the three games Riffle had the lower gap in four of six paired clocks and three of three fixed-work games. It was faster in all four fixed flop trials and one of two turn trials.

The [1.8 default](external18.md) took 14.12 and 18.37 seconds to reach 0.057251 on Qs 8d 7s. The compute path and update schedule both changed. Turning off symmetry in OpenSolver itself added 62% on this game. Riffle now resolves 1,429 representative runouts instead of traversing all 2,352 separately. A one-step uniform control matches the starting EVs and gaps to within 0.001 chip on each tree. These scores measure best-response protection. OpenSolver's full policies were not played against Riffle.

The turn has 59 river decisions per runout. It offers fewer of the forced checkdowns and last-bet shortcuts available on the sparse flop. OpenSolver still has a throughput advantage here. Native storage is also larger. For example the Qs 8d 7s arrays and process use about 132 MiB against 86 MiB for OpenSolver. The native solver keeps float32 regret, next policy and average vectors per live hand, plus hand maps and signed equity counts. The [WebAssembly memory results](memory19.md) apply to a separate implementation.

## Four CPU threads

[Release runs](threads19.ndjson) use the same games, alternating order and two trials per limit. The fixed gaps agree across thread counts. Native Riffle took longer in five of the six fixed trials. OpenSolver completed more work on five of the six clocks. The upstream timed gaps have three decimal places, so the second Qs 8d 7s trial is unresolved at the printed precision.

| Board | 60-step seconds R / O | Timed steps R / O | Timed gap R / O |
|---|---|---|---|
| Qs 8d 7s | 2.101 / 1.873, 2.500 / 2.070 | 215 / 555, 329 / 528 | 0.00246 / 0.001, 0.00107 / 0.001 |
| Ac Td 4h | 6.469 / 8.295, 5.035 / 2.968 | 213 / 173, 177 / 269 | 0.00529 / 0.012, 0.00766 / 0.005 |
| Qs 8d 7s 2h | 0.457 / 0.244, 0.613 / 0.424 | 121 / 202, 125 / 192 | 0.05484 / 0.036, 0.05141 / 0.040 |

An [earlier run](native19.ndjson) used default worker waiting and showed a 2.426 s turn solve. A [follow-up](wait19.ndjson) saw 8.658 s in one four-thread solve, with the other three calls at 242–339 ms. We also tested passive waiting and a 500-spin limit. The passive and additional one-thread diagnostics overlapped on one logical CPU. Their timing results are excluded from the paired comparison. The limit is now the default in the Node wrapper when callers have no explicit waiting policy. It produced 320–442 ms in four diagnostic fixed runs. This does not establish the cause of every stall or a deadline guarantee. Timing is sensitive to shared-host load. The first four-thread rainbow pair overlapped the start of the test suite. Both trials remain in the table.

## poker-flopsolve and GTO Lab

The [28-game panel](match19.ndjson) uses poker-flopsolve 0.5.0's single-worker float32 DCFR WebAssembly path and Riffle's single-thread native path. Every game uses a 256-chip starting pot. Game IDs 0–9 refer to [the original configurations](stable18.ndjson), and 10–27 refer to [the additional configurations](unseen18.ndjson), in fixed-record order. Each process starts from zero regrets. The peer and Riffle ran in separate batches on the same shared EPYC 9V74 host, with individual solves pinned to one logical CPU. This is an implementation comparison. Runtime differences include the platforms and batch conditions. One observation per limit cannot establish reliable small speed differences.

| Measure | Original 10 | Additional 18 | All |
|---|---:|---:|---:|
| Lower Riffle gap at equal iterations | 9 | 18 | 27 / 28 |
| Lower Riffle gap at matched clocks | 10 | 18 | 28 / 28 |
| Faster through training at equal iterations | 10 | 18 | 28 / 28 |
| More Riffle iterations at matched clocks | 10 | 18 | 28 / 28 |

The median game used 49.4% less setup and training time at equal iterations. The median ratio of completed iterations on the clocks was 2.01×. Original flops ran 32 steps, other flops ran 20 and all turns ran 56. The original budgets were 20–45 s. Additional games used four seconds. Both solvers completed the crossing update. The two previous four-second misses on 3s 9c Kh and As Jd 9c now finish 21 vs 11 and 17 vs 9 iterations. Their gaps are 6.209 vs 21.251 and 4.721 vs 18.220.

On Ah 8d 6h 4s the 56-step gap was **8.2542 vs 8.1675**. Raising the prediction coefficient from 0.10 to 0.15 lowered it to 8.0489 but worsened the other two large raise-menu controls. On Tc 9h 8s 7d it grew from 11.2998 to 12.8582. We retained one common setting for these menus. The 20-second result on Ah 8d 6h 4s was 1.242 vs 4.118. Native peak RSS was lower in only 16 of 28 fixed comparisons, with a maximum of 971 MiB on Qh 8h 3h against roughly 502 MiB. The native measurement excludes the Node caller. Use [WebAssembly](memory19.md) if memory is tight.

The 28-game comparison measures exploitability. The [two separate cross-play games](cross19.md) replay both engines' complete strategies. Those games include all non-forced decisions, and Riffle gained chips at both limits on each. The smallest edge was 0.001655 chip on a 128-chip flop pot.

The following comparison reuses the six [archived GTO Lab Rust scores](external18.ndjson). Riffle ran again on the corresponding trees. The 56-step Jc 7c 2d Ts gap improved from 7.7249 in 1.8 to 7.1234. No commercial engine or MIT championship bot was tested.

| Board | Fixed gap Riffle / Lab | Matched budget gap Riffle / Lab |
|---|---:|---:|
| Ks Td 7s | 13.1883 / 16.1202 | 7.5954 / 60.6897 |
| Ah 8d 6h 4s | 8.2542 / 9.7190 | 1.2420 / 10.0513 |
| 5d 6d 7d | 17.5349 / 22.9408 | 10.0187 / 68.1777 |
| Tc 9h 8s 7d | 11.2998 / 11.6401 | 2.6959 / 55.7277 |
| As 9s 6s | 12.2954 / 21.6826 | 1.0903 / 14.5696 |
| Jc 7c 2d Ts | 7.1234 / 7.5691 | 2.1553 / 29.8498 |

## Reproduce on Linux

Use the [pinned OpenSolver checkout and build](open19.md) and a clean working directory. The dataset uses Node 24.24, GCC 14.2, CPU-native instructions and disabled FP contraction. Replace the CPU IDs with available logical cores.

```sh
npm ci
work=$(mktemp -d)
node --import tsx --input-type=module -e 'import {buildNative} from "./research/solver/native.ts"; buildNative(process.argv[1])' "$work/solve"
for game in edge rainbow turn; do
  taskset -c 4 node --import tsx scripts/native19.mjs "$work/solve" "$OPENSOLVER" "$game" 1
done > "$work/serial.ndjson"
taskset -c 4 python3 scripts/rescore19.py "$OPENSOLVER" "$work/serial.ndjson"
for game in edge rainbow turn; do
  taskset -c 4-7 node --import tsx scripts/native19.mjs "$work/solve" "$OPENSOLVER" "$game" 4
done > "$work/threads.ndjson"
for engine in peer riffle; do
  for id in $(seq 0 27); do
    for mode in fixed timed; do
      taskset -c 0 node --import tsx scripts/match19.mjs "$engine" "$id" "$mode" "$work/solve"
    done
  done
done > "$work/panel.ndjson"
```

[Native correctness tests](native19.test.ts) cover weighted and blocked hands, equivalent boards, all-ins, cumulative lines, invalid inputs and public policy inspection. [Archive checks](match19.test.ts) verify the comparisons and the independently replayed scores.
