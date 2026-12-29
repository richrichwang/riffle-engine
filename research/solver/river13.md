# River strategy in Riffle 1.3

**Use one long solve when you have the time.** On 18 more boards at 1,000 iterations, Riffle earned a positive seat-swapped edge on 16 against poker-flopsolve f32. The edge averaged 0.14227 basis points of the pot. The previous version earned −0.13571 on the same games. At 500 iterations on a separate 24-board panel, Riffle was effectively tied with f32 and behind GTO Lab. The tables below include the losses.

A basis point (bp) is 0.01 chips in the 100-chip pot here. “Edge” measures play against a specific policy. For each board, Riffle plays both seats, keeping ranges tied to position. Add its two expected payoffs, subtract the pot and divide by two. “Gap” measures exploitability, the mean loss to a perfect response over both seats. Every legal pair of private hands is evaluated with its range weights. A lower gap limits worst-case loss but cannot ensure a win against a particular solver.

## Why the previous schedule sometimes failed

With six opening sizes a uniform strategy bets 6/7 of the time, whether the private hand is weak, medium or strong. Add another bet and the initial checking rate falls again. Against a large opening, equal weights for fold, call and three raises allocate 60% to raising. These extreme starting frequencies influence which regrets build up first. In v1.2 the first best-response checkpoint came at 1,024 updates, beyond many practical solve budgets.

The new `stable` mode estimates each private hand's win share against the opponent's weighted range, excluding collisions and splitting ties. The initial policy favors betting strong hands and some bluffs, checking medium-strength hands more often, and folding weak hands more often when facing a bet. Total aggression is split across the legal sizes. This affects only the opening strategy. Regret and average accumulators start at zero. The ordinary alternating updates immediately take over. The same constants apply to all boards and depths. The first player’s updated regrets are visible to the second player. All actions remain available.

The average still weights own reach by the fifth power of iteration, with positive regret exponent 1.4 and negative retention 0.25. At 64, 96, 128, 192, 256, 384 and subsequent doublings of each series the solver computes both best responses, preserving the best complete policy. The final average competes with that policy. `iterations` counts work and `policyIteration` identifies the selected strategy. An intervening best-response read does not change the regret trajectory. See the [C++ kernel](wasm/river.cpp) and [reference implementation](river.ts).

### Development and old failures

We tested discount schedules, average weights, and opening probabilities on earlier boards. These results describe development cases. Some rows reuse the same board at several training budgets.

| Test | v1.2 positive | v1.3 positive | Mean gap v1.2 → v1.3 | Worst gap v1.2 → v1.3 |
|---|---:|---:|---:|---:|
| 12 deliberately difficult cases | 6/12 | 11/12 | 5.341 → 2.290 | 35.656 → 6.733 |
| 16 stops on the two v1.2 stress boards | 4/16 | 16/16 | 9.227 → 3.933 | 35.656 → 9.220 |

The stress rows overlap the first set. On 2♣ 2♥ 3♠ 7♣ 5♠ at 448 iterations the edge against f32 went from −7.469 bp to +0.919. Disabling earlier checkpoints reproduced the new scores on both diagnostic sets. This isolates the change to the opening policy on these cases. On the separate clock test below, four solves actually used a saved policy. See the [ablation](river13-stress.ndjson).

On all 12 [previous large games](river13-replay.ndjson), at 1,000 iterations Riffle’s edge against f32 rose from +0.08137 to +0.20568 bp, with 10 positive boards. Against NumPy it rose from +0.20939 to +0.33788, with six positive boards. The mean gap fell from 2.48619 to 2.04112. Against v1.2 directly, v1.3 earned +0.11653 despite only five positive boards.

## Fresh comparison on 24 boards

The locked [panel](../../scripts/river13-panel.mjs) uses seed 133749013 and three stylized weighted ranges, BB versus BTN, a three-bet pot and BB versus CO. Each gets eight boards. The stacks are 675, 450 and 575. Each seat can open 25%, 50%, 75%, 100%, 150% or 200% pot. Each opening permits up to three raises of 50%, 100% or 150% pot after calling. Stack caps merge duplicate jams. This yields 82–122 public decisions, 12,669–57,096 information sets and 2,365,371 legal private deals overall. These are synthetic conditional ranges. They do not estimate the true frequencies of reaching each river.

Each cell compares one solver directly to the listed rival. The fixed and clock tests use identical boards. The last column is a descriptive 95% bootstrap interval for the v1.3 mean, resampling boards within each range 10,000 times. We average the three timed runs per board before resampling. The two precision settings of poker-flopsolve are one solver family.

| Budget | Rival | v1.2 edge | v1.3 edge | Positive boards | 95% interval |
|---|---|---:|---:|---:|---:|
| 500 iterations | poker-flopsolve f32 | −0.06780 | +0.00297 | 14/24 | −0.32116 to +0.26456 |
| 500 iterations | poker-flopsolve f64 | −0.01642 | +0.05969 | 15/24 | −0.26379 to +0.32067 |
| 500 iterations | GTO Lab NumPy | −0.64695 | −0.62631 | 1/24 | −0.86329 to −0.41809 |
| 500 ms | poker-flopsolve f32 | +2.22806 | +2.00638 | 21/24 | +1.63232 to +2.37290 |
| 500 ms | poker-flopsolve f64 | +18.37726 | +18.65755 | 24/24 | +17.13495 to +20.18182 |
| 500 ms | GTO Lab NumPy | +227.15059 | +229.69546 | 24/24 | +214.74298 to +242.86128 |

| Metric | v1.2 | v1.3 | f32 | f64 | NumPy |
|---|---:|---:|---:|---:|---:|
| Gap at 500 steps | 6.291 | 5.932 | 7.076 | 7.142 | 6.084 |
| Gap at 500 ms | 6.987 | 7.947 | 13.694 | 53.533 | 1641.777 |
| Mean steps in 500 ms | 649.4 | 651.2 | 467.7 | 157.6 | 15.8 |
| Median actual clock, ms | 500.43 | 500.46 | 500.60 | 501.71 | 515.19 |
| Maximum actual clock, ms | 542.20 | 519.33 | 511.84 | 524.26 | 569.32 |

The fresh fixed comparison was locked before evaluating the candidate. The worst gap at 500 steps fell from 22.48 to 9.96 bp. This and the 1,000-step results motivated the new high-level default. For short clock budgets, consider `averaging: 'refined'`. Directly against v1.2, v1.3 earned +0.05881 bp at 500 steps and −0.40297 bp at 500 ms. Both intervals include zero. The low-level APIs retain their standard defaults.

Each clock includes parsing, tree setup and training through the last complete iteration. Final policy evaluation and export are outside that deadline. The raw results include both training clock and elapsed time through final internal scoring. One worker per solver, rotated order, warmup on a separate small game and one shared CPU core per timed comparison. The host was an AMD EPYC 9V74 with other jobs running on separate cores. GTO Lab's process startup and imports are excluded. Its large single-step time helps explain the timed margin. Fixed policies cached from the pinned NumPy solver were validated against every case and budget. Replay checks actions, weighted hands, terminal payoffs, self EV and both best responses.

[Fixed results](river13-fixed.ndjson) · [Timed results](river13-time.ndjson) · [Solver versions and previous protocol](river12.md)

## Why GTO Lab still wins at 500 iterations

The pinned [NumPy solver](https://github.com/alfredzimmer/gto-lab/blob/1a5b8bc75efbc004779bc3af0e44186a972b4d79/solver/poker_solver/postflop/solver.py) restarts averaging at powers of four, most recently at 256 in this experiment. Riffle uses a continuous average. We replayed a [post-hoc diagnostic](river13-diagnose.ndjson) on these same boards with identical regrets and starting probabilities. Changing only the weighting of the final average reduced the deficit but increased vulnerability.

| Power | OOP opens | IP faces bet | IP opens | OOP faces bet | Facing raises | Total edge | Gap |
|---|---:|---:|---:|---:|---:|---:|---:|
| 5 | −0.400 | −0.338 | −0.197 | −0.143 | +0.452 | −0.626 | 5.932 |
| 8 | −0.227 | −0.202 | −0.122 | −0.096 | +0.302 | −0.344 | 6.446 |
| 11 | −0.160 | −0.143 | −0.081 | −0.061 | +0.239 | −0.206 | 6.909 |

These are root-first policy substitutions. The attribution depends on order. The largest deficits occur at opening bets and the first response, with later raises recovering some of that value. Recency explains part of the difference. Other implementation differences remain. We kept the lower-gap default. Additional discount sweeps on a subset after the fixed panel was scored did not change the shipped settings.

## Single solve versus combining strategies

A further [18 boards](portfolio13.ndjson) use the same ranges and sizes, with seed 235022980. The optional `solveRiverPortfolio(spot, 500)` runs both schedules for 500 iterations each. For each player it tests five weights from zero to one in quarters, updating the conditional probability of the chosen strategy along that player's earlier actions. This preserves realization probabilities. It selects the best worst-case EV for each seat and replays the combined result. No peer policy enters that choice. The guarantee applies only to these candidate policies and this game.

| 1,000 total training passes | Mean gap | Edge vs f32 at 1,000 | Positive boards | 95% interval |
|---|---:|---:|---:|---:|
| v1.2 | 2.599 | −0.13571 | 13/18 | −0.43641 to +0.11494 |
| v1.3 | 1.901 | +0.14227 | 16/18 | +0.08929 to +0.20466 |
| 500 + 500 portfolio | 4.662 | −0.71124 | 0/18 | −0.88147 to −0.56258 |

The combination improved over its two 500-step inputs, whose mean gaps were 5.261 and 5.656. It chose an interior weight in 33 of 36 seats. Running one solve for twice as long gave the strongest result and saved the extra selection work. The portfolio's extra best-response tests are outside the pass count. Use `portfolio: true` with `--solve` only when the two separate sources and their tradeoff are useful.

## Independent check and reproduction

A separate [sequence-form LP](lp.md) checked eight small games using SciPy and HiGHS. The largest absolute primal-dual value disagreement was below 2e−14 chips. The [500-step profiles](river13-lp.ndjson) averaged 0.004731 chips exploitability versus 0.005457 for v1.2. The LP and simulator share the game definitions. This check covers the solver and replay on those fixtures.

Use Node 24, Python 3.12, NumPy 2.3.5 and SciPy. Install project dependencies with `npm ci`. Run from the root on Linux. Replace CPU 0 with a permitted CPU if necessary.

```sh
git clone https://github.com/alfredzimmer/gto-lab.git ../gto-lab
git -C ../gto-lab checkout 1a5b8bc75efbc004779bc3af0e44186a972b4d79
export PYTHONPATH="$PWD/../gto-lab/solver"
cache=$(mktemp -d)
d=research/solver
RIFFLE_LAB_CACHE_OUT="$cache" taskset -c 0 node --import tsx scripts/river12bench.mjs --stable --fixed > "$d/river13-fixed.ndjson"
taskset -c 0 node --import tsx scripts/river12bench.mjs --stable > "$d/river13-time.ndjson"
taskset -c 0 node --import tsx scripts/river12bench.mjs --stable --large --fixed > "$d/river13-replay.ndjson"
node --import tsx scripts/river13stress.mjs > "$d/river13-stress.ndjson"
node --import tsx scripts/river13diagnose.mjs "$cache" > "$d/river13-diagnose.ndjson"
node --import tsx scripts/portfolio13.mjs > "$d/portfolio13.ndjson"
node --import tsx scripts/compare-lp.mjs > "$d/river13-lp.ndjson"
python3 scripts/river13report.py
node --import tsx --test research/solver/{stable,river13}.test.ts
```
