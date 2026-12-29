# Riffle v1.1 river benchmark

**At a 160 ms training deadline, accelerated Riffle earned +0.000601 chips per 100-chip pot against poker-flopsolve f32.** The old adaptive policy earned +0.000258 against the same opponent. Both had less mean exploitability than the peer. The new policy won on all 24 board averages, with seven losses among the 72 individual runs. The edge is small. At equal iteration counts, the mean edge was still slightly negative.

## What changed

The high-level river solve uses `averaging: 'accelerated'` by default. It keeps a single reach-weighted average with iteration weight *t*⁴. Adaptive remains available explicitly and is still used when a recency budget is supplied without a mode. Lower-level APIs keep their previous defaults.

```js
import { solveRiverWasm, toSpot } from '@riffle/engine';
import config from '@riffle/engine/arena-example.json' with { type: 'json' };

const spot = toSpot(config);

const start = performance.now();
const result = solveRiverWasm(spot, 1_000_000, {
  averaging: 'accelerated',
  stopAfterIteration: () => performance.now() - start >= 160,
});
console.log(result.iterations, result.exploitability, result.floorEV);
```

The optional WASM callback runs after both seats finish an iteration. A stop still produces an evaluated policy. Use a fixed number of iterations without the callback for deterministic work. For the earlier conservative selection rule, use `{ averaging: 'adaptive' }`.

The [C++ kernel](wasm/river.cpp) now discounts a seat’s regrets at its own update, with the same positive exponent 1.5 and negative multiplier 0.5. Scaling every positive regret in a row by one factor preserves its normalized probabilities in exact arithmetic. The accelerated kernel can therefore reuse the row on the next half-step. It refreshes the rows on entry and after reading an average strategy for an exploitability checkpoint. This removes an extra normalization of seat 0 and the second average buffer. Floating-point rounding can change a later iterate. The [TypeScript implementation](river.ts) recomputes the rows and tests check its exact agreement with WASM, including interrupted runs. The native batch runner uses the same C++ kernel. Rebuild native binaries to use the new mode.

## Why the safer policy lost

Let `u(x, y)` be seat 0’s net EV above half the pot against seat 1. A policy P supplies strategies P₀ and P₁ for the two seats. A best response sees the opponent strategy and public state, with the opponent’s private cards hidden.

- `gap(P) = (maxₓ u(x,P₁) − minᵧ u(P₀,y)) / 2`.
- `edge(P,Q) = (u(P₀,Q₁) − u(Q₀,P₁)) / 2` after swapping the policies between seats.
- Consequently `−gap(P) ≤ edge(P,Q) ≤ gap(Q)`. Two small gaps limit the possible swing. Their ordering leaves the sign open.

**The old average put substantial weight on older decisions.** Adaptive takes the safer of two complete averages in each seat, measured against a perfect response. On the 1,000-iteration fresh panel it chose *t*² in 46 of 48 seats. At a constant own reach, the first half of a 500-iteration run has 12.54% of the weight under *t*², 3.14% under *t*⁴ and 1.57% under *t*⁵. The earlier [same-trajectory experiment](river-study.md) isolated this averaging effect. Keeping the positive regret exponent fixed avoids the severe regressions seen with 1.35 on [earlier validation games](holdout.ndjson).

[Development controls](river11-control.ndjson) used the prior 12 boards, seed 973411, with 500 iterations for every solver. The standard, cubic, recent and adaptive variants all use the same regret trajectory. The accelerated variant also changes discount timing. Only balanced changes the positive exponent.

| Riffle policy | Mean gap | Edge vs f32 | Positive boards |
| --- | ---: | ---: | ---: |
| Standard, *t*² | 0.011527 | −0.001470 | 0/12 |
| Adaptive, *t*² or *t*⁵ | 0.011352 | −0.000787 | 2/12 |
| Cubic, *t*³ | 0.011271 | −0.000184 | 3/12 |
| Accelerated, *t*⁴ | 0.011691 | +0.000349 | 8/12 |
| Recent, *t*⁵ | 0.012289 | +0.000646 | 12/12 |
| Balanced, *t*⁵ and α = 1.35 | 0.009475 | +0.001184 | 11/12 |

The quartic choice balances the development gap and direct EV. No peer strategy enters the solver. Earlier boards were reused for development, and the schedule was frozen before drawing the new benchmark panel.

## Which decisions cost EV

At 1,000 iterations on the 24 fresh boards, one-pair and high-card hands accounted for **73.7% of the old deficit** against f32. The corresponding development share was 69.5%. The contribution from one-pair hands improved from −0.000202 to −0.000031 chips. Calls and folds both contributed to the old loss when weighted by their local advantages. These are aggregate effects across different hands and states. They do not justify always bluffing or calling more.

| Public decision on the fresh boards | Adaptive edge contribution | Accelerated contribution |
| --- | ---: | ---: |
| Opening decision out of position | −0.000112 | −0.000019 |
| In position after a check | −0.000074 | +0.000011 |
| In position facing a bet | −0.000147 | −0.000039 |
| Out of position facing a bet | −0.000050 | +0.000033 |
| Facing a raise | −0.000029 | −0.000005 |
| **Total before rounding** | **−0.000411** | **−0.000019** |

Start with the peer playing both seats. Replace one seat’s choices from the root downward, with earlier decisions from Riffle and later ones from the peer. Repeat for the other seat. Weight the change in each action probability by its advantage over the peer’s continuation value, own reach and compatible opposing reach. These changes sum to the paired edge. A different substitution order can allocate interactions differently. The [development](river11-hands.ndjson) and [fresh hand breakdowns](river11-fixed-hands.ndjson) store each hand class and action as a pair of numbers, the chip contribution and signed change in probability mass.

## Equal runtime

The [timed runs](river11-time.ndjson) cover **24 new boards, three independent solves each**, seed 9011267. BB vs BTN, three-bet pot and BB vs CO each supply eight boards. Each game has a 100-chip pot, three opening sizes per seat and at most one raise. Effective stacks are 200, 125 and 300 chips respectively. These are [stylized weighted ranges](../../scripts/panel.mjs) with 153–517 OOP and 159–464 IP combinations after card removal. They span 2,465,290 compatible private deals across the 24 games. Historical action-conditioned frequencies in an actual game can differ.

| Single-worker engine | Mean iterations | Mean clock, ms | Max clock, ms | Mean with EV and BR, ms | Mean gap |
| --- | ---: | ---: | ---: | ---: | ---: |
| Riffle adaptive, v1.0 policy | 1,652.6 | 160.088 | 161.346 | 160.710 | 0.003190 |
| Riffle accelerated, v1.1 | 1,692.7 | 160.065 | 160.313 | 160.475 | 0.003195 |
| poker-flopsolve 0.5.0 f32, WASM | 1,219.2 | 160.373 | 172.543 | 161.070 | 0.005882 |
| poker-flopsolve 0.5.0 f64, JS | 437.1 | 160.428 | 174.006 | 161.808 | 0.028007 |
| GTO Lab, Python/NumPy | 42.3 | 162.157 | 169.714 | 171.311 | 1.824278 |

All figures below are chips per 100-chip pot. Each board contributes its arithmetic mean over all three repetitions, with no run discarded. Each board receives equal weight. An interval is the 2.5th to 97.5th percentile across 10,000 bootstrap samples of boards within range template, keeping repeats paired. This describes sensitivity to these boards and excludes generalization to different games, machines or opponents.

| Opponent | Adaptive edge | Accelerated edge | 95% interval for accelerated edge | Positive boards | Lower gap boards |
| --- | ---: | ---: | ---: | ---: | ---: |
| poker-flopsolve f32 | +0.000258 | +0.000601 | +0.000467 to +0.000735 | 24/24 | 24/24 |
| poker-flopsolve f64 | +0.006325 | +0.006494 | +0.005941 to +0.007107 | 24/24 | 24/24 |
| GTO Lab NumPy | +0.269914 | +0.268284 | +0.213352 to +0.352383 | 24/24 | 24/24 |
| Riffle adaptive | 0 | +0.000349 | — | 23/24 | 10/24 |

The gain over adaptive against f32 was +0.000343, with a paired 95% interval of +0.000254 to +0.000434. Against NumPy the change was **−0.001630**, with an interval spanning zero. The accelerated gap was **0.16% higher** than adaptive, with a gap difference interval of −0.000258 to +0.000274 chips. Among individual repeats against f32, accelerated won 65/72 and had lower gap in 64/72. The worst individual edge was −0.001383 on 3h Ah 7s 9h 9s. Mean edges vs f32 were +0.001271 for BB vs BTN, +0.000035 for three-bet pots and +0.000498 for BB vs CO.

## Equal iterations still expose a weakness

The [1,000-iteration control](river11-fixed.ndjson) reuses the 24 fresh boards. Here all solvers do the same iteration count regardless of elapsed time. Adaptive had mean gap 0.003841 and accelerated 0.004144. Even with lower mean gap than all three peers, accelerated still lost a little on average. Its gain against adaptive itself was +0.000416 with 24/24 positive boards.

| Opponent | Peer gap | Adaptive edge | Accelerated edge | Positive boards, adaptive → accelerated |
| --- | ---: | ---: | ---: | ---: |
| poker-flopsolve f32 | 0.004375 | −0.000411 | −0.000019 | 1 → 15 |
| poker-flopsolve f64 | 0.004376 | −0.000412 | −0.000019 | 1 → 15 |
| GTO Lab NumPy | 0.004316 | −0.000489 | −0.000074 | 0 → 0 |

The largest f32 loss was **−0.002215** on 9s 6c 3h 8d 4d in BB vs CO. The first two decisions contributed −0.001111. Riffle’s gap there was 0.011766 vs 0.008405. At the matched deadline on that board, Riffle finished 1,592, 1,533 and 1,243 iterations, compared with f32’s 1,134, 610 and 831. The three edges were +0.000032, +0.001687 and −0.000136. The wall-clock result depends on throughput and scheduling as well as the strategy update.

## Timing and independent checks

- All solvers ran serially on one pinned logical CPU of an AMD EPYC 9V74. Node 24.24.0, Python 3.12.16 and NumPy 2.3.5 were used. Each engine had a warmup on a development board. Python imports and process startup were outside its timer. The Python adapter starts a new process for every game. BLAS and OpenMP thread limits were one.
- The common 160 ms deadline starts before parsing ranges, building the tree and initializing the solver. After every complete iteration we check the monotonic clock. The last iteration, pauses and OS scheduling can carry a run past the deadline. Self-play EV and exact best-response evaluation follow the deadline and are included in the separate total. Strategy translation, serialization and arena replay are outside both timers. The v1.0 comparison runs the preserved adaptive algorithm through the same instrumented v1.1 wrapper.
- Tree, labels, payoff, card and weight equivalence are checked before replay. Arena scores come from exported strategies evaluated in double precision. On the timed panel the maximum discrepancy against the solvers’ own EV and gap was 0.00000084 chips for f32 and under 0.00000001 for all others. An independent pair-by-pair audit reruns the first recorded trial per template and checks each self-play EV, gap and both cross-seat results against the aggregate replay.
- The f32 peer is [poker-flopsolve 0.5.0](https://www.npmjs.com/package/poker-flopsolve/v/0.5.0) on its WASM backend. Its f64 option chose JavaScript. [GTO Lab](https://github.com/alfredzimmer/gto-lab/tree/1a5b8bc75efbc004779bc3af0e44186a972b4d79/solver) here is the upstream NumPy reference. The adapter checks all four imported source files against pinned digests. Its averaging restarts at powers of four, so a short run near a restart can differ considerably from a later one. These numbers do not cover the Rust build, commercial products, full matches or competition bots.

## Reproduce

From the repository root, install the development dependencies and make the pinned GTO Lab package importable. The published run used Linux CPU 7. Adjust affinity for your machine. The timed iteration counts and EVs will vary.

```sh
npm ci
git clone https://github.com/alfredzimmer/gto-lab.git ../gto-lab
git -C ../gto-lab checkout 1a5b8bc75efbc004779bc3af0e44186a972b4d79
export PYTHONPATH="$PWD/../gto-lab/solver"
python3 -m pip install numpy==2.3.5
taskset -c 7 node --import tsx scripts/river11bench.mjs --control > control.ndjson
taskset -c 7 node --import tsx scripts/river11bench.mjs > time.ndjson
taskset -c 7 node --import tsx scripts/river11bench.mjs --fixed > fixed.ndjson
python3 scripts/river11report.py control.ndjson time.ndjson fixed.ndjson
node --import tsx scripts/river11audit.mjs time.ndjson
node --import tsx scripts/river11hands.mjs control.ndjson
node --import tsx scripts/river11hands.mjs fixed.ndjson
node --import tsx --test research/solver/river11.test.ts research/solver/native.test.ts
```

Running `python3 scripts/river11report.py` with no arguments uses the checked-in records. In each benchmark record, the `edges` array follows the header’s `names` order. A positive value favors the row engine.
