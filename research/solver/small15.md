# Small river games in Riffle 1.5

The eight sequence-form checks that regressed in 1.4 now average **0.1762 basis points of exploitability** after 500 iterations. That is 64% below 1.4 and 63% below 1.3. On 36 new weighted games the reduction versus 1.4 was 30%. The new policy gave up some direct edge to achieve better protection against best responses.

## What went wrong

The 1.4 predictive update uses a seventh-power average. In a 500-step solve, the last 50 steps contribute roughly 57% of the weight before accounting for reach probabilities. An unlucky stopping point can put too much weight on a temporary shift in strategy. The largest regression was on the deep, two-raise fixture. There, 1.4 lost 0.4644 bp of worst-case protection versus 1.3. That single fixture exceeded the total 0.1698 bp regression summed across all eight tests.

We tested different powers, update parameters and windows on the original development fixtures. Simply lowering the average exponent to four brought the mean from 0.4943 to 0.3315 bp but hurt several boards. The released approach keeps the predictive update. It changes only how we average and select a strategy from that same trajectory.

## Two averages from one solve

At iteration T we compare two realization plans for each seat. Each action's contribution is its probability multiplied by that player's own reach and one of these weights for update t.

- The 1.4 candidate uses t⁷.
- The tapered candidate uses t⁶ × (1 − t/(T+1)). It smooths the end of the sample without returning to a uniform average of the early steps.

The taper also works when a clock stops the solve at an unknown T. Define q = t/(t+1), m as the current own-reach-weighted action probability, and store scaled sums A and B, initially zero. Update both with the old A.

```text
C = A + m
A = q⁷ C
B = q⁶ B + (q⁶ − q⁷) C
```

A is the scaled seventh-power sum. B equals the scaled sixth-power sum minus A. The recurrence updates B with nonnegative terms, avoiding a subtraction of two large accumulated totals. Normalizing each within a hand gives the two candidate policies.

At every normal checkpoint and at the end, evaluate the exact opponent best response to each candidate. Use the higher guaranteed EV independently for each seat, keeping that seat's entire strategy intact. The other player's best response depends only on the fixed seat. This permits different averages across seats without breaking either floor. Compare the resulting complete pair with earlier checkpoints and keep the lower exploitability. The output reports `policyIteration` and `averageExponents` in out-of-position, in-position order. A 6 denotes the tapered weighting including its linear factor. A 7 denotes the original weighting.

**At the same fixed update count** the 1.4 pair remains available at every checkpoint, so 1.5's selected gap can never be larger apart from numerical error. This comparison assumes identical checkpoints and no early target or clock stop. It does not guarantee more chips against any particular opponent. Additional work consists of one accumulator update per cell per iteration and two best-response evaluations at each checkpoint.

The high-level `solveConfig`, `--solve` and `solve_river` entry points use `averaging: 'tapered'` by default. This mode activates the additional average up to **4,096 padded hand-action cells**. Count each public decision’s number of actions times the acting range width, rounded up to an even hand count for SIMD, and sum over the tree. The cutoff limits the extra vector to 32 KiB. Larger games use the original predictive path and training-vector count. This engineering threshold has no claim to statistical optimality.

Use `averaging: 'predictive'` to force the exact 1.4 schedule or `'stable'` for 1.3. Low-level defaults and the adaptive playbook source are unchanged. Rebuild optional native binaries before using the new mode.

## Original games at 500 updates

All gaps and edges below use basis points of a 100-chip pot. One bp is 0.01 chips. A smaller gap is better.

| Fixture | 1.3 gap | 1.4 gap | 1.5 gap | 1.5 powers |
|---|---:|---:|---:|---:|
| Example | 0.10827 | 0.23498 | 0.19975 | 6, 6 |
| Paired | 0.28651 | 0.44539 | 0.18562 | 7, 6 |
| Deep | 2.20998 | 2.67438 | 0.60130 | 6, 6 |
| Flush | 0.03691 | 0.00851 | 0.00851 | 7, 7 |
| All-in | 0.94105 | 0.50611 | 0.32927 | 7, 6 |
| Straight | 0.05888 | 0.00025 | 0.00025 | 7, 7 |
| Trips | 0.12825 | 0.05801 | 0.05801 | 7, 7 |
| Wheel | 0.01473 | 0.02677 | 0.02677 | 7, 7 |

Four fixtures improved and four tied versus 1.4. The example and wheel remain worse than 1.3. At 125 iterations, 1.3 also had the lowest mean gap on the original set.

## Independent sequence-form checks

The new set uses seed 769112057 and 12 boards each at 85, 250 and 650 effective chips behind. The weighted private ranges, bet menus, boards and results are in [the raw records](small15.ndjson). There are 33,457 legal private deals across the 36 new boards. The original set used 9,698. We locked the weighting and selection rules before testing the new set.

The [SciPy/HiGHS reference](../../scripts/river-lp.py) solves both players’ sequence-form linear programs. The game definitions are shared. We separately replayed the equilibrium and every candidate in the arena. The largest disagreement between the two LP game values was below 7 × 10⁻¹⁴ chips. Maximum replayed LP exploitability was below 8 × 10⁻¹³ chips. The 1.3 and 1.4 baselines reproduce the [archived 500-step gaps](river14-lp.ndjson) exactly.

| Panel | Updates | 1.3 gap | 1.4 gap | 1.5 gap | 1.5 better / equal / worse than 1.4 | 1.5 edge vs 1.4 |
|---|---:|---:|---:|---:|---:|---:|
| Original 8 | 125 | 5.25254 | 9.46403 | 5.96743 | 6 / 2 / 0 | −0.07479 |
| Original 8 | 500 | 0.47307 | 0.49430 | 0.17618 | 4 / 4 / 0 | −0.00293 |
| Original 8 | 1,000 | 0.22440 | 0.10389 | 0.03279 | 4 / 4 / 0 | −0.00013 |
| New 36 | 125 | 17.57927 | 18.82837 | 13.47763 | 32 / 4 / 0 | −1.07669 |
| New 36 | 500 | 1.10666 | 1.47838 | 1.02861 | 30 / 6 / 0 | −0.02642 |
| New 36 | 1,000 | 0.34111 | 0.37219 | 0.26681 | 25 / 11 / 0 | −0.00251 |

The new policy has a lower gap on 22 of 36 new boards versus 1.3 at 500 iterations. Direct play shows the tradeoff. At 500 iterations on the new boards, 1.5 finished ahead of 1.4 on one, tied on six and finished behind on 29. Mean direct edge fell by 0.02642 bp, or 0.000264 chips per 100-chip pot. The default prioritizes worst-case loss.

## Cross-play and runtime

We also played the fresh set against poker-flopsolve 0.5.0 f32. Positive counts refer to the 1.5 edge on both seats averaged per board. All scores integrate every legal weighted private deal. The harness verifies all hands, weights, actions and terminal payoffs. At fixed work, the 1.4 edge against that peer was +0.04636 bp on average with 32 positive boards.

| Budget | 1.4 gap | 1.5 gap | f32 gap | 1.5 edge vs f32 | Positive boards |
|---|---:|---:|---:|---:|---:|
| 500 iterations | 1.47838 | 1.02861 | 1.46687 | +0.02639 | 29/36 |
| [50 ms](small15clock.ndjson) | 0.09510 | 58.17264 | 0.27767 | −15.46050 | 31/36 |
| [200 ms](small15clock200.ndjson) | 0.01441 | 0.01094 | 0.11826 | +0.00074 | 31/36 |

**The 50 ms failure is included.** One 1.5 run on Qs 8s 9h Qh As hit 101.7 ms after completing just one iteration. Its 62.735-chip gap dominated the mean of all 108 runs. We did not establish what stalled that run. As a sensitivity check, averaging the per-board median gaps instead gives 0.05951 bp for 1.5, 0.08868 for 1.4 and 0.18634 for f32. We then tested 200 ms on the same games without changing the solver. Minimum completed work was 2,335 steps for 1.5. Its maximum clock was 213.06 ms, versus 203.14 for 1.4 and 210.24 for f32.

Each clock uses three repetitions per board with rotated order on one CPU. The soft deadline charges parsing, setup, training and intervening best-response checks. The final evaluation and export are outside the clock. At 200 ms the three solvers averaged 8,526, 8,431 and 5,849 steps respectively for 1.4, 1.5 and f32. Both timed logs include the same fixed-step comparison. We count it once. Timings reflect a shared host and should be rerun on the intended machine.

## Reproduction

Use Node 24, Python 3.12, NumPy and SciPy on Linux. The measured host used AMD EPYC 9V74. Run from the repository root in a disposable checkout. Change CPU 4 to an available CPU if needed.

```sh
npm ci
d=research/solver
taskset -c 4 node --import tsx scripts/small15.mjs > "$d/small15.ndjson"
taskset -c 4 node --import tsx scripts/small15clock.mjs 50 > "$d/small15clock.ndjson"
taskset -c 4 node --import tsx scripts/small15clock.mjs 200 > "$d/small15clock200.ndjson"
python3 scripts/small15report.py
node --import tsx --test research/solver/{small15,native,predictive,river11}.test.ts
```

The [tests](small15.test.ts) compare the streaming recurrence with fixed-horizon weights, exercise a mixed-seat restore, validate the LP evidence and verify that larger trees preserve the original 1.4 policies. [Native tests](native.test.ts) check mixed-size batches against WebAssembly.
