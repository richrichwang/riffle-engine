# Riffle 2.0 native postflop engine

Riffle solves a heads-up no-limit Hold’em flop or turn to the river for specified ranges, stacks and betting actions. Every update evaluates both seats, including all legal future cards. Riffle uses suit symmetry when both weighted ranges and the board allow it. A finite run gives an approximate strategy and its best-response gap for that game.

[Memory and parallelism diagnosis](diagnosis20.md) · [New OpenSolver games](blind20.md) · [Three-pass scaling](scaling20.md) · [Worker settings](spin20.md) · [New poker-flopsolve games](menu20.md) · [Shark](peer20.md) · [kfg021](kfg20.md)

## Upgrade from 1.9

Rebuild the optional executable. Use a fresh output path on the machine where it will run. Run Node 24 with a C++17 compiler, preferably Linux GCC for OpenMP. The Node package contains source and the wrapper. The Python wheel and browser interface continue to use their existing WebAssembly engines.

```js
import { buildNative, solveWideNative } from '@riffle/engine/native';
const binary = buildNative('./riffle-2');
const sizes = { betSizes: [[0.5], [0.5]], raiseSizes: [0.5], maxRaises: 1 };
const turn = {
  ...sizes, river: sizes, board: 'Ah 8d 6h 4s',
  oop: 'TT+,AKs,AQs:0.5', ip: '88+,KQs,AJs',
  pot: 100, stack: 200, iterations: 56,
  inspect: [[], ['check', 'check', 'Tc']]
};
const r = solveWideNative(turn, { binary, threads: 4 });
console.log(r.exploitability, r.floorEV, r.clock, r.peakKiB / 1024);
console.log(r.policies[1].actions, r.policies[1].rows[0]);
```

For a flop supply three public cards and a `turn` menu as well. [Input formats and action paths](native19.md#run-a-solve) still apply. Give `budgetMs` and a large iteration cap for a time limit. Riffle completes the current update even if that exceeds the budget. `setup`, `clock` and `elapsed` are cumulative milliseconds through setup, training and scoring respectively. Launch, export and Node startup are extra.

| Setting or result | Meaning in 2.0 |
|---|---|
| `storage: 'compact'` | Default. River regret values and accumulated reach-weighted action sums use float32. The next policy uses a 16-bit cumulative distribution. |
| `storage: 'float32'` | Keeps full action vectors and avoids prediction quantization. Costs more memory. |
| `retentionRamp` | Default 12 for menu-based turn starts with raising enabled and at least five configured raise sizes. Use 32 with float32 for the previous wide-turn settings. Other schedules are unchanged. |
| `strategyBytes` | Allocated action and forecast elements, including hand padding. |
| `trackedBytes` | Major tracked allocations including strategy, hand maps and scratch. A 2 GiB guard applies. Allocator overhead and some temporary storage are extra. |
| `sharedRunouts` | Ordered representatives reusing a final showdown table. Their actions and visitation probabilities stay distinct. |
| `peakKiB` | Native process peak resident memory through scoring, excluding the Node caller. |

One worker is the default. The v2.0 Linux GCC build supports 1–64 requested workers. The experimental training branch supports 1–256 when the native executable is rebuilt. Other builds without OpenMP accept one. For a dedicated CPU try `GOMP_SPINCOUNT=100000 node solve.mjs`. The shared-worker default is 500 spins unless the caller sets `GOMP_SPINCOUNT` or `OMP_WAIT_POLICY`. Longer spinning can waste CPU if other programs need those cores.

## What changed inside the solver

The [1.9 diagnosis](diagnosis20.md) attributed 29.13 MiB of the original difference to three float arrays versus two. In a river decision with A actions, 2.0 keeps A regrets, A−1 float sums and A−1 unsigned 16-bit cumulative probabilities per padded hand. A binary choice drops from 24 to 14 bytes. Taking differences of the rounded cumulative probabilities gives a nonnegative distribution. The last average sum is the incoming accumulated realization mass less the other actions. After training, a traversal restores that column using space previously occupied by regrets.

The solver also shares read-only rank and blocker rows when two ordered deals lead to exactly the same final board. Q♠ 8♦ 7♠ has 1,429 ordered representative runouts and 799 rank tables. This leaves 630 tables unallocated. The strategy remains conditional on the full betting and card history. Turn starts use signed bytes for final all-in counts, bounded by 44 legal rivers after private cards. Flop starts retain wider counts.

Previously every transition to the next street caused a separate parallel loop. Now Riffle first collects reach probabilities for all eligible histories, schedules public cards dynamically, then combines results in a fixed order. On the [original flop and turn](open19-games.json), the number of parallel joins for 60 complete steps fell from 600 and 1,080 respectively to 118 each. The first iteration is serial. Groups of up to eight river terminal histories can share a showdown sweep on the benchmark CPU. The eight-way path transposes eight hands and eight histories to keep rank traversal contiguous. Smaller groups use narrower batches. If staging the root would need over 64 MiB, the solver falls back to ordered traversal. Large river menus can also bypass batching.

## Original controls

[Raw observations](rematch20.ndjson) include one single-thread and two four-thread trials, plus a one-step Riffle check for each configuration. These are development games. The four-thread run reverses engine order on the second trial. Each cell lists Riffle first. Times at 60 steps include setup. Memory is the peak in the first fixed trial. The timed trials use 12 s for each flop and 1 s for the turn.

| Game | Threads | Gap at 60 | Seconds for 60, trial 1 | Peak MiB | Timed steps, trial 1 | Timed steps, trial 2 |
|---|---:|---:|---:|---:|---:|---:|
| Qs 8d 7s | 1 | 0.034475 / 0.042 | 4.702 / 7.148 | 77.5 / 86.1 | 161 / 111 | — |
| Ac Td 4h | 1 | 0.067967 / 0.096 | 6.558 / 13.222 | 115.8 / 130.8 | 102 / 44 | — |
| Qs 8d 7s 2h | 1 | 0.226126 / 0.370 | 0.905 / 0.906 | 23.0 / 25.6 | 79 / 67 | — |
| Qs 8d 7s | 4 | 0.034475 / 0.042 | 1.990 / 2.101 | 79.0 / 87.3 | 467 / 427 | 537 / 558 |
| Ac Td 4h | 4 | 0.067967 / 0.096 | 2.280 / 4.066 | 117.0 / 132.6 | 368 / 250 | 363 / 272 |
| Qs 8d 7s 2h | 4 | 0.226126 / 0.370 | 0.241 / 0.254 | 24.4 / 27.5 | 261 / 238 | 269 / 238 |

The old four-thread tally changed from one to five throughput wins in six trials. The original flop remained close. OpenSolver printed its gap as 0.001 on both four-thread clocks, too coarse to separate a small difference reliably. The unseen tests use higher precision. The old turn’s second fixed four-thread run also finished faster in OpenSolver. Across all six new OpenSolver games, Riffle finished the fixed work faster at four threads by the [three-pass medians](scaling20.md). The median ratio of one- to four-thread speedups still favored OpenSolver with standard settings.

## Independent checks and their limits

- [Direct cross-play](cross20.ndjson) reuses two [small 1.9 games](cross19.md). We exported complete strategies, checked the private hands and actions and independently replayed both seats. Riffle’s edge over poker-flopsolve was +0.01136 chips on the flop and +1.02658 on the turn after 32 steps. At 500 ms the edges were +0.00935 and +0.05574. A single pair per limit supports only these games. Gap comparisons on the larger panels measure vulnerability to a best response, a different quantity.
- [Reconstruction check](sums20.ndjson) uses a separate build that stores every action while keeping the same forecast encoding. Across 1, 2, 3, 10 and 32 steps, the largest change to either EV, either best-response floor or the gap was below 0.000006 chips. On this asymmetric 100-chip test, changing the forecast itself to float32 shifted self-play EV by 0.121 chips after three steps. The 32-step gaps were 3.24147 compact and 3.23471 float32. The compact mode can lose accuracy. This check quantifies the difference between arithmetic reconstruction and diverging training paths.
- [Averaging experiment](reset20.ndjson) tests an idea from [b-inary/postflop-solver](https://github.com/b-inary/postflop-solver). We held Riffle’s regret algorithm fixed, tried cubic averaging, then restarted that average at power-of-four boundaries in the zero-based iteration index. At 60 updates on the old turn, the default gap was 0.226126 and the restarted gap was 0.226159. Immediately after a reset at 65 updates the respective gaps were 0.19255 and 1.90550. Our default led at all five checkpoints. We kept continuous averaging. This experiment measures one borrowed idea inside Riffle. It says nothing about relative speed or accuracy of the full Rust solver.

## Reproduction

Use the [OpenSolver build instructions](open19.md#reproduction) for revision `91580f6b6b0b536d4e92b95d886576ac9a35b680`. In a source checkout with Node 24, GCC 14, Python 3 and `npm ci`, set `src` to that checkout and choose available CPUs. The [freeze record](freeze20.sha256) lists the source and two initial fixture digests taken before testing. Its binary digest identifies the measurement host build. Local builds may differ.

```sh
node --import tsx --input-type=module -e 'import { buildNative } from "./research/solver/native.ts"; buildNative("./riffle-2")'
bin="$PWD/riffle-2"
for game in edge rainbow turn; do
  taskset -c 3 node --import tsx scripts/native19.mjs "$bin" "$src" "$game" 1 1
  taskset -c 4-7 node --import tsx scripts/native19.mjs "$bin" "$src" "$game" 4 2
done
for game in turn flop; do
  for limit in fixed timed; do
    taskset -c 3 node --import tsx scripts/cross19.mjs "$game" "$limit" "$bin"
  done
done
node --import tsx scripts/sums20.mjs "$bin"
node --import tsx scripts/reset20.mjs "$bin"
```

The [unseen OpenSolver](blind20.md), [scaling](scaling20.md), [spin](spin20.md), [poker-flopsolve](menu20.md) and other competitor reports link their own inputs and runners. The eight-thread extension uses `taskset -c 0-7 python3 scripts/eight20.py "$bin" "$work/precise"` with the precision build in the first report.

## Thread-count sensitivity

On the original Q♠ 8♦ 7♠ flop at 60 steps and Q♠ 8♦ 7♠ 2♥ turn at 180, we varied workers from one to eight with `GOMP_SPINCOUNT=100000`. The second pass reversed job and engine order. The table lists Riffle / OpenSolver. Ratios divide the two-trial mean single-worker time by the corresponding mean including setup. CPU affinity started at logical CPU 0 for this sweep. Other studies used different subsets of the shared machine.

| Game | Workers | Trial 1 ms | Trial 2 ms | Speedup vs one worker |
|---|---:|---:|---:|---:|
| Flop | 1 | 4722 / 7483 | 4184 / 6277 | 1.00× / 1.00× |
| Flop | 2 | 2449 / 3702 | 5397 / 7085 | 1.14× / 1.28× |
| Flop | 4 | 1541 / 1941 | 2432 / 2769 | 2.24× / 2.92× |
| Flop | 8 | 1588 / 1587 | 1705 / 1395 | 2.70× / 4.61× |
| Turn | 1 | 2419 / 2617 | 2170 / 2097 | 1.00× / 1.00× |
| Turn | 2 | 1351 / 1829 | 1455 / 1749 | 1.63× / 1.32× |
| Turn | 4 | 856 / 930 | 2753 / 1320 | 1.27× / 2.10× |
| Turn | 8 | 2336 / 689 | 2490 / 826 | 0.95× / 3.11× |

These longer [control runs](cores20.ndjson) showed high variation, including substantial stalls on the turn. The first eight-worker turn took Riffle 2.34 s versus 0.69 s. A worker delayed at a barrier can still slow an entire pass. Measure target workloads before increasing thread counts or spin waiting. Reproduce with `taskset -c 0-7 python3 scripts/cores20.py "$bin" "$work/precise"`. The [separate eight-thread extension](eight20.ndjson) on the six standard unseen games used default waiting. Riffle led all six fixed clocks and all six timed gaps there. OpenSolver finished more steps on Tc Ah 2d 3s, 931 versus 821.
