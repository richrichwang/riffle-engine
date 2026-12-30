# What makes OpenSolver fast on the Qs 8d 7s benchmark?

29 December 2026 • CPU reference measurements for Riffle 1.9

**The biggest measured saving came from solving fewer equivalent deals.** With suit reduction disabled, OpenSolver took 62% longer and used 59% more peak memory on this flop. Disabling explicit vector kernels alone added 8% on average. The solver still produced the same 0.042-chip gap to three decimals in all eight 60-step controls.

This helps explain the [1.8 result](external18.md). Riffle then trained all 2,352 turn–river sequences on this fixture. OpenSolver trained 1,429 representatives. Across the two archived fixed trials the mean elapsed difference was 8.07 s, of which only 0.45 s was setup. The remaining difference was in training. The controls below isolate costs *inside OpenSolver*. They cannot assign each millisecond of the old inter-engine difference to an individual cause.

## One change at a time

We used the [same source revision](https://github.com/weston/OpenSolver/tree/91580f6b6b0b536d4e92b95d886576ac9a35b680) and [upstream game](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/tests/pio_compare/bench_flop.txt) as in 1.8. Each row used one CPU, the same 60 alternating iterations and a fresh process. We reversed the order on the second pass. Changes are relative to the mean of the two control defaults. Memory is the larger of the two peaks.

| OpenSolver control | First run, s | Second run, s | Time change | Peak MiB |
|---|---:|---:|---:|---:|
| Default | 7.557 | 6.996 | — | 86.2 |
| Expand all suits | 12.188 | 11.382 | +62% | 137.1 |
| Disable explicit AVX kernels | 7.895 | 7.778 | +8% | 86.2 |
| Also disable GCC tree vectorization | 9.538 | 8.968 | +27% | 86.2 |

- **Deal count.** The flop contains spades and diamonds. Swapping hearts and clubs preserves this board and the two ranges. Of the 36 representative turns, 23 leave those suits interchangeable and need 35 distinct rivers. The remaining 13 need all 48. This gives 23 × 35 + 13 × 48 = 1,429 ordered representatives. The UPI reports 61,114 nodes with symmetry and 100,270 without it. Each count includes the protocol's separate root. The physical game still covers every legal deal.
- **Where CPU time goes.** A separate [flat profile](open19-gprof.txt) of the default fixture put 386 of 685 samples (56.4%) in the one- and two-job AVX-512 showdown kernels. River descent and backup accounted for 22.5% and computing the current strategy for 12.4%. These are self samples across the process, including setup and result reporting. Inlining and sampling error limit precision.
- **What those kernels save.** [OpenSolver's CPU implementation](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/src/solver.cpp) groups terminal jobs by public board. It reuses compatible opponent mass for adjacent folds and calls and skips single-action choices. Larger bundles can run several jobs in SIMD lanes. The two sampled small kernels dominate this particular tree. Their CPU share and the saving from explicit SIMD measure different things. The fallback still uses sorted showdown sweeps and compiler vectorization.
- **What changes convergence.** The [standard discount schedule](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/src/solver.hpp) uses positive exponent 1.3, negative exponent 0 through step 50 then 0.5, and strategy exponent 4. The UPI average accumulates from step one and restarts at 33. We kept these settings throughout the controls.

The expanded run changes only the suit setting. The last two rows keep symmetry and rebuild only `src/solver.cpp`. The third row disables handwritten AVX-512 and AVX2 lane paths. The last also disables GCC tree vectorization in that file. Neither configuration forces the entire process to use scalar instructions. [Raw controls](open19-profile.ndjson) include compilation-specific executable hashes. Two trials on a shared machine give a rough estimate, especially for the smaller effect.

## Fresh one-CPU reference panel

All games have a 60-chip pot, 940 chips behind and the upstream wide ranges before removing blocked cards. [The three inputs](open19-games.json) include cumulative wager lines. The rainbow game changes just the flop. The separate turn tree has 20 lines with two opening sizes, raises and river reraises. Each pair below is trial 1 / trial 2, in execution order for that game. Gap is half the sum of each seat's best-response EV less the starting pot, in chips per hand. Lower is better.

| Board | OOP × IP hands | 60-step s | 60-step gap | Target | Timed steps | Timed gap |
|---|---:|---:|---:|---:|---:|---:|
| Qs 8d 7s | 498 × 322 | 6.829 / 6.910 | 0.042 | 12 s | 127 / 104 | 0.010 / 0.014 |
| Ac Td 4h | 472 × 308 | 11.217 / 13.226 | 0.096 | 12 s | 59 / 69 | 0.100 / 0.067 |
| Qs 8d 7s 2h | 490 × 318 | 0.707 / 0.652 | 0.370 | 1 s | 94 / 58 | 0.151 / 0.406 |

[Raw runs](open19-peer.ndjson) include the single-step controls. The runner waits for process readiness, clocks range parsing and tree setup, and deducts that time from the requested budget. It adds setup back to OpenSolver's training time, rounded to milliseconds. Solves finish the iteration crossing the deadline. The clock excludes startup, final scoring and export. The largest overshoot was 90.4 ms on a 12-second target. The 58–94 step spread on the short turn shows why a single timing can mislead. The two passes used opposite game and mode order. These reference passes ran separately from Riffle. They measure convergence and throughput. No opposing policies played one another here.

A separate [four-thread check](open19-threaded.ndjson) took 2.083 s, 3.140 s and 0.462 s in table order for 60 steps. All three gaps agreed with the one-CPU runs at UPI precision. This was one observation per game with a different compute budget.

## Matching the game

The [runner](../../scripts/open19.py) verifies the upstream source fingerprint and compares the first game's commands with the upstream input. The [audit](open19-audit.ndjson) reads both active ranges through UPI and checks the action and child types at every decision on a fixed public-card sequence. That covers 45 menus per flop and 69 on the turn. It also scores each untouched tree. [Tests](open19.test.ts) compare the sorted hand sets to Riffle's parser, check node counts on every street, verify scoring identities and match the untrained EV and both best responses to the one-step average. The menu audit samples one sequence per game. It does not reconstruct a complete OpenSolver strategy.

## Reproduction

Use a reviewed Linux checkout, Python 3, Node 24, g++ 14.2, zlib headers and GNU binutils. The recorded host was an AMD EPYC 9V74 with AVX2 and AVX-512. Select CPUs available on your machine. Run from the Riffle source root. The script expects an independent local OpenSolver build.

```sh
work=$(mktemp -d)
src="$work/OpenSolver"
git clone https://github.com/weston/OpenSolver.git "$src"
git -C "$src" checkout 91580f6b6b0b536d4e92b95d886576ac9a35b680
make -C "$src" -j1 CXX=g++ solver
taskset -c 4 python3 scripts/open19.py "$src" audit > "$work/audit.ndjson"
taskset -c 4 python3 scripts/open19.py "$src" uniform > "$work/peer.ndjson"
taskset -c 4 python3 scripts/open19.py "$src" study >> "$work/peer.ndjson"
taskset -c 4 bash scripts/open19-controls.sh "$src" "$work"
taskset -c 4 python3 scripts/open19.py "$src" profile --controls "$work" > "$work/profile.ndjson"
taskset -c 4-7 python3 scripts/open19.py "$src" fixed --threads 4 > "$work/threaded.ndjson"
node --import tsx --test research/solver/open19.test.ts
```

The Node tests check the committed data. For a single fresh trial, substitute `fixed --game edge` or `timed --game edge` for `study`. Other IDs are `rainbow` and `turn`. For the sampled profile, relink the original objects with sampling enabled at link time. Keep the timing panel on the unmodified upstream executable.

```sh
g++ -pg -o "$work/profiled" "$src"/build/*.o -lz -lpthread -ldl
(cd "$work" && taskset -c 4 ./profiled < "$src/tests/pio_compare/bench_flop.txt" > report)
gprof --flat-profile --brief "$work/profiled" "$work/gmon.out"
```
