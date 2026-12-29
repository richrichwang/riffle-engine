# Where Riffle lost to GTO Lab and what fixed it

**The original deficit was concentrated in the first two decisions of a betting line.** Riffle 1.3 earned value when facing raises but gave back more than twice as much on opens and initial responses. Changing how we average the strategy only partly closed that gap. The turning point was combining longer memory for negative regrets with a short forecast of the next regret update.

At 500 iterations, Riffle 1.4 finished ahead on 24/24 original river boards and 24/24 unseen boards against [GTO Lab’s NumPy solver](https://github.com/alfredzimmer/gto-lab/blob/1a5b8bc75efbc004779bc3af0e44186a972b4d79/solver/poker_solver/postflop/solver.py). The average advantage on unseen boards was **0.00680 chips per 100-chip pot**. The sign was consistent. The size was small. These tests concern two-player river subgames with fixed menus.

## How to read the scores

All tables use basis points of the starting pot (bp). Here 1 bp equals 0.01 chips. Raw files store chip values. Each player takes both seats against the other policy, preserving the ranges at each position. **Edge** is half the sum of those two expected chip returns minus half the starting pot. Positive means Riffle earned more. A positive board is an expectation over all compatible private hands with range weights. It is different from winning a dealt hand.

**Gap** is exploitability, the average loss measured by allowing a best response from each side. Lower is better. Worst-case protection and performance against a particular policy answer different questions. On the original 24 boards, 1.3 had a slightly smaller gap than GTO Lab, 5.932 versus 6.084 bp, yet lost the direct comparison on 23 boards.

| 500 iterations | Positive vs Lab | Mean edge vs Lab | 95% board interval | Mean gap |
|---|---:|---:|---:|---:|
| 1.3, original | 1/24 | −0.62631 | −0.86329 to −0.41809 | 5.93176 |
| 1.4, original | 24/24 | +0.53554 | +0.44347 to +0.64376 | 3.21966 |
| 1.3, fresh | 3/24 | −0.37428 | −0.89316 to +0.24227 | 5.86410 |
| **1.4, fresh** | **24/24** | **+0.68007** | **+0.38508 to +1.16602** | **3.39385** |

Fresh mean gaps were 6.13240 for Lab and 7.25022 for poker-flopsolve 0.5.0 f32. On the fresh boards, 1.4 also finished ahead of f32 on 24/24 (+0.93452 bp, interval +0.79691 to +1.08762) and 1.3 directly on 24/24 (+0.92612 bp). The smallest fresh edge over Lab was +0.09728 bp. The three range means against Lab were +0.54287 (BB vs BTN), +0.22741 (3-bet), and +1.26992 (BB vs CO).

## Tracing the original 23 losses

We replayed the archived 500-step opponents. The old version's EV, both best-response floors and all common heads-up seat payoffs matched the [published 1.3 results](river13-fixed.ndjson) exactly. The [translation checks](../../scripts/river-lab-table.mjs) require matching private hands, weights, action names, player order, terminal payoffs and tree shape. Each profile’s own EV and gap must agree with the arena within 1e−8 chips (1e−5 for f32).

Start with Lab against itself. Replace one seat's actions with Riffle's from the root toward the leaves, then repeat with seats reversed. The changes sum to the entire edge, independently checked per board. The attribution depends on replacement order because early actions change how often we reach later decisions.

| Where the value came from | 1.3 original | 1.4 original | 1.3 fresh | 1.4 fresh |
|---|---:|---:|---:|---:|
| Out of position opens | −0.40049 | +0.03377 | −0.38757 | +0.12170 |
| In position faces a bet | −0.33752 | +0.05084 | −0.35416 | +0.05008 |
| In position opens after a check | −0.19717 | +0.07689 | −0.15190 | +0.09774 |
| Out of position faces a bet | −0.14326 | +0.08150 | −0.10038 | +0.07834 |
| Facing raises, all levels | +0.45214 | +0.29254 | +0.61973 | +0.33221 |

The early decisions improved by 1.321 bp on the original set. Giving up 0.160 bp in the raise branches still left a net improvement of 1.162 bp.

## Isolating the change

GTO Lab resets its cubic strategy average at powers of four. At 500 steps the most recent reset was step 256. Riffle 1.3 carries a fifth-power average from step 1 and discards 75% of each negative regret every step. Changing the average can hide weak earlier play without teaching the solver a better response.

We ran [12 configurations](river14-ablation.ndjson) on all 24 original boards. Each used 500 alternating iterations with checkpoint selection disabled. The first and final settings reproduce the shipped results on those boards. The uniform controls below build on one another up to the seventh-power row. The forecast-only and memory-only rows each change **one** parameter from that row.

| Configuration | Positive vs Lab | Edge | Gap |
|---|---:|---:|---:|
| 1.3, equity opening, power 5 | 1 | −0.62631 | 5.93176 |
| 1.3 with power 3 | 0 | −1.07020 | 5.77643 |
| 1.3 with restarts, power 5 | 7 | −0.16326 | 7.12986 |
| 1.3 with restarts, power 3 | 5 | −0.32197 | 6.57039 |
| 1.3 with uniform opening | 6 | −0.64695 | 6.29078 |
| Uniform with positive exponent 1.5 | 2 | −0.65155 | 6.34614 |
| Also use averaging power 7 | 6 | −0.51869 | 6.91751 |
| Add forecast alone | 3 | −0.67657 | 7.44520 |
| Add longer negative memory alone | 2 | −0.63742 | 7.54481 |
| **Combine forecast and memory, power 7** | **24** | **+0.53554** | **3.21966** |
| Combine both, power 5 | 24 | +0.46116 | 2.94892 |
| Lab-like discounts and restarts in Riffle | 13 | +0.06152 | 5.75778 |

The two changes interact. A negative regret is evidence that an action was worse than the current mix. After five more updates with zero new evidence, 1.3 retains about 0.10% of that signal and 1.4 retains 77.38%. This makes a recently bad action harder to revive on one favorable update. The forecast allows the next policy to react quickly when values shift. These experiments establish their joint effect on this panel. They do not uniquely identify every source of oscillation. A fifth-power joint average gave better worst-case protection on the development set. We chose power 7 for its larger direct edge there. The Lab-like control shares discount parameters but differs in numerical operations and update ordering.

### Implementation

Start uniformly. For each acting hand, let Δ be the action’s counterfactual value minus the current mix’s value. Let S = R + Δ. Store R′ = S × t^1.5 / (1 + t^1.5) when S is positive, otherwise store R′ = 0.95 × S. For the next strategy, normalize the positive parts of R′ + 0.30 × Δ, falling back to uniform if all are nonpositive. Keep the forecast separate so the hint never accumulates as earned regret. Weight the exported realization plan by own reach and t^7. No opponent table, board-specific parameters or second training solve enters the update.

This is an empirical discounted CFR variant. Related background includes [discounted CFR](https://arxiv.org/abs/1809.04040) and [predictive regret updates](https://naifeng.github.io/assets/pdf/AAAI_2026_HS.pdf). We make no theoretical rate claim. See [TypeScript](river.ts), [C++/WebAssembly](wasm/river.cpp) and [native](native.cpp). The forecast needs one extra double per hand and action, taking the main training vectors from three to four. Rebuild existing native binaries before selecting this mode.

One iteration performs one training traversal for each seat. At 64, 96, 128, 192 and subsequent doublings, and at the end, we evaluate the complete policy against best responses and return the best measured one. These extra evaluations use time. The returned `policyIteration` was 500 on all 48 primary 1.4 fixed solves. The clock tests include one earlier 1.4 selection in 72 runs.

## How robust was the result?

On [nine more boards](river14-curve.ndjson) with different stacks (475, 325, 650), five bet sizes and two raise sizes, all nine seat-swapped edges were positive at each budget. The same boards recur, so the table has nine independent board draws. At 125 iterations 1.3 had the smaller gap. Lab’s gap jumps at the 256 and 1,024 resets. The direct advantage declines to 0.028 bp by 1,250.

| Iterations | 1.4 edge vs Lab | 1.3 gap | 1.4 gap | Lab gap |
|---:|---:|---:|---:|---:|
| 125 | +3.73369 | 24.562 | 25.760 | 28.277 |
| 250 | +1.18327 | 8.758 | 6.635 | 8.475 |
| 256 | +0.40818 | 8.367 | 6.399 | 17.700 |
| 300 | +0.39718 | 6.610 | 5.059 | 8.752 |
| 375 | +0.35693 | 5.137 | 3.429 | 5.874 |
| 500 | +0.25502 | 3.410 | 2.113 | 3.466 |
| 750 | +0.14396 | 1.692 | 1.127 | 1.610 |
| 1,000 | +0.09769 | 1.041 | 0.704 | 1.059 |
| 1,024 | +0.04194 | 1.006 | 0.673 | 5.293 |
| 1,250 | +0.02764 | 0.758 | 0.497 | 1.266 |

On eight smaller [sequence-form checks](river14-lp.ndjson), mean gap **regressed** from 0.47307 to 0.49430 bp. Each version was better on four fixtures. The independent LP uses SciPy/HiGHS and shares the game definitions. Use `averaging: 'stable'` to replay the previous version. Earlier streets and adaptive playbook training keep their own settings.

## Equal clock

We repeated the 24 fresh boards three times with rotated order on one CPU, using a soft 500 ms budget. The clock starts before range processing and ends after the first complete iteration crossing the deadline. Final reporting, policy transfer, process startup, imports and cross-play are excluded. No timed policy came from cache. The budgets are matched, while realized runtimes vary with iteration length.

| Solver | Mean iterations | Median / longest ms | Mean gap | 1.4 edge against it |
|---|---:|---:|---:|---:|
| 1.4 WebAssembly | 679.3 | 500.41 / 513.91 | 4.678 | — |
| 1.3 WebAssembly | 688.5 | 500.37 / 505.69 | 7.202 | +1.237 |
| poker-flopsolve f32 | 503.8 | 500.53 / 517.84 | 12.901 | +2.523 |
| GTO Lab NumPy | 17.0 | 516.19 / 575.30 | 1,558.858 | +248.056 |

All three comparisons favored 1.4 on 24/24 board means. The NumPy result is heavily influenced by throughput in this environment. Do not extrapolate to other implementations, machines, or GTO Wizard. The fixed-step clocks include separately cached Lab runs and concurrent jobs, so use the timed experiment for runtime comparisons.

## Data and reproduction

- [Replay](river14-replay.ndjson) uses seed 133749013 and 2,365,371 legal hand pairs. We explored dozens of schedules on subsets of these and older development boards. Treat this as a development result.
- [Fresh](river14-fixed.ndjson) and [timed](river14-time.ndjson) use seed 401581249 and 2,340,533 legal pairs. We fixed the settings before scoring these boards. They use the same three stylized weighted range templates as the development set, eight boards each. These ranges were specified by hand. No hand-history fitting was involved.
- Each 100-chip pot has 675, 450 or 575 effective chips behind. Open sizes are 25%, 50%, 75%, 100%, 150% and 200% of pot. Up to three raises of 50%, 100% and 150% of pot after matching are legal, with stack caps. Fresh trees contain 82–122 public decisions and 11,029–60,024 hand-specific decision points.
- [Intervals](../../scripts/river14report.py) use 10,000 bootstrap samples of whole boards within range template. Timed repetitions are averaged within board first. Intervals describe these board draws only. They exclude uncertainty from choosing the opponent, ranges, tuning or hardware.
- Supplementary [budget sweep](../../scripts/river14curve.mjs) uses seed 935721061. Its Lab snapshots share a single trajectory and are used only for iteration comparisons. The primary panels use the hash-checked upstream implementation and compare the exported policies in the same arena.

Run `python3 scripts/river14report.py` to summarize the committed records. To regenerate them in a disposable checkout, use Node 24.24, Python 3.12, NumPy 2.3.5 and SciPy. The host was an AMD EPYC 9V74. Change CPU 0 if necessary. The Lab runner checks the four relevant source hashes.

```sh
npm ci
git clone https://github.com/alfredzimmer/gto-lab.git ../gto-lab
git -C ../gto-lab checkout 1a5b8bc75efbc004779bc3af0e44186a972b4d79
export PYTHONPATH="$PWD/../gto-lab/solver"
cache=$(mktemp -d)
curve=$(mktemp -d)
d=research/solver
bench=scripts/river12bench.mjs
RIFFLE_LAB_CACHE_OUT="$cache" taskset -c 0 node --import tsx "$bench" --predictive --fixed > "$d/river14-replay.ndjson"
node --import tsx scripts/river14ablate.mjs "$cache" > "$d/river14-ablation.ndjson"
taskset -c 0 node --import tsx "$bench" --predictive --fresh14 --fixed > "$d/river14-fixed.ndjson"
taskset -c 0 node --import tsx "$bench" --predictive --fresh14 > "$d/river14-time.ndjson"
node --import tsx scripts/river14curve.mjs "$curve" cache
node --import tsx scripts/river14curve.mjs "$curve" score > "$d/river14-curve.ndjson"
node --import tsx scripts/compare-lp.mjs > "$d/river14-lp.ndjson"
python3 scripts/river14report.py
node --import tsx --test research/solver/{predictive,river14}.test.ts
```
