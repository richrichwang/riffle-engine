# Riffle v1.2 river comparisons

At equal iterations, the mean edge against poker-flopsolve f32 turned positive on both river panels. The 24 original boards moved from −0.00191 to **+0.02398 bp**. On 12 larger games, the result moved from −0.12613 to **+0.08137 bp**, with an interval spanning zero. At a one-second deadline on those games, v1.2 earned **+0.96839 bp** against f32, slightly below v1.1’s +1.02845 bp. The main remaining weakness is unstable strategy quality at particular iteration counts.

An edge of **1 basis point (bp)** means 0.01 chips on the 100-chip pot here. All edge and exploitability tables use bp. A positive edge favors Riffle. The two opponents built from poker-flopsolve use the same algorithm and provide a precision check, so treat them as one solver family.

## What was held fixed

- The original panel repeats the 24 river boards from v1.1 (seed 9011267). It can diagnose the old loss. The larger panel uses 12 separate boards (seed 2183421), four per range template. The original schedule was developed with earlier data. The checkpoint was added after an unstable result on the old timed panel and after the first large timed run had started. The second large timing run reuses the boards.
- Each range contains explicit two-card hands, including fractional weights, with collisions removed at replay. These are stylized starting ranges for three common matchups. They do not estimate how often a real player reaches the river via a particular line.
- Each large game offers 25%, 50%, 75%, 100%, 150%, 200% and 300% pot openings for either seat. Each may be raised up to three times at 50%, 100% or 150% of the pot after calling. The remaining stack caps wagers and duplicate all-ins collapse. The old games offered three bet sizes and at most one all-in raise.

| Range | Old → new stack | Old → new public decisions | New terminal nodes |
|---|---:|---:|---:|
| BB vs BTN | 200 → 800 | 14 → 156 | 309 |
| 3-bet | 125 → 500 | 12 → 96 | 189 |
| BB vs CO | 300 → 650 | 14 → 126 | 249 |

The large trees cover **15,600 to 80,964 information sets** per game versus 1,884 to 6,867 before. The arena evaluated 1,201,472 legal private-hand pairs across the 12 fresh boards, plus 2,465,290 across the original 24. Every comparison uses the same board, weighted private cards, action labels, acting players, terminal payoffs and stack rules for all engines.

## Exactly 1,000 iterations

One iteration completes a traversal for each seat. The v1.2 policy discounts old positive regrets using exponent 1.4, retains 25% of negative regrets and weights average strategies by *t*⁵. The v1.1 policy uses 1.5, 50% and *t*⁴. The first safeguard check occurs at 1,024, so it cannot contribute to the results at 1,000.

| Panel | Rival | v1.1 edge | v1.2 edge | 95% interval for v1.2 | Positive boards |
|---|---|---:|---:|---:|---:|
| Original | f32 | −0.00191 | +0.02398 | +0.01387 to +0.03351 | 22/24 |
| Original | f64 | −0.00195 | +0.02395 | +0.01383 to +0.03349 | 22/24 |
| Original | NumPy | −0.00743 | +0.02130 | +0.00771 to +0.03815 | 21/24 |
| Larger | f32 | −0.12613 | +0.08137 | −0.16660 to +0.30339 | 9/12 |
| Larger | f64 | −0.14519 | +0.07105 | −0.16572 to +0.26555 | 9/12 |
| Larger | NumPy | +0.00256 | +0.20939 | −0.30108 to +0.90373 | 6/12 |

| Mean exploitability | v1.1 | v1.2 | f32 | f64 | NumPy |
|---|---:|---:|---:|---:|---:|
| Original | 0.41436 | 0.33896 | 0.43748 | 0.43756 | 0.43163 |
| Larger | 2.91777 | 2.48619 | 3.90317 | 3.70875 | 2.87553 |

Directly against v1.1, v1.2 earned +0.02768 bp on the original panel (21/24 positive) and +0.19228 bp on the larger one (7/12). The paired improvement against f32 was +0.02590 bp on the original panel (interval +0.01198 to +0.04429) and +0.20749 bp on the larger one (−0.23139 to +0.72843).

### What changed in the old loss

The v1.1 versus f32 average of −0.00191 bp hid 15 positive boards and an outlier. On **9s 6c 3h 8d 4d**, BB vs CO, the loss fell from −0.22147 bp to a +0.00024 bp edge. The opening decision out of position (OOP) added 0.07726 bp and the response to a bet in position (IP) added 0.07004 bp. Across all 24 boards those decisions contributed 0.00823 and 0.00795 bp of the 0.02590 bp improvement. Pair bets, calls, folds and checks accounted for 0.01282 bp together. On the same sample, v1.2 improved versus NumPy on 21 boards and turned zero winning boards into 21.

Two boards still lost to f32. On **6d 6c Qs 8d Kd** the edge was −0.03474 bp. All decision groups lost ground relative to v1.1, particularly pair betting and checking. On **As 6h Js 4s 2c** the edge was −0.02747 bp. Flush bets and pair calls were the largest negative changes by hand class and action.

These contributions switch the acting seat from v1.1 to v1.2 one decision at a time, root first, against an unchanged rival. The replacement policy determines reach to the decision, and the previous policy supplies the continuation value. Each action receives its probability change times its advantage over the previous mixed action, weighted by joint reach. The components sum to the paired edge change. Reversing the order could attribute interactions differently.

### What happened on larger trees

The largest gains came from acting in position after a check (+0.08601 bp) and facing a bet in position (+0.04494 bp). Reactions to the first raise added +0.02962 bp while later raises added +0.00413 bp combined. Much of the improvement came from **5s Td 5h Qd Qc**, where v1.1 lost 2.25843 bp against f32 and v1.2 won 0.12246 bp. Excluding that single board reduces the mean improvement to +0.00991 bp. The same board supplied +3.50105 bp against NumPy. Removing it flips the v1.2 mean against NumPy to −0.08985 bp.

Three boards lost to f32. **6d Ks 8c 3s Td** lost 1.36210 bp, including 0.54282 bp from opening OOP and 0.29243 bp from facing the first raise. Compared with v1.1, betting a pair and betting high card were the two largest negative changes. On **5d 5s 6h 9d 9h** the loss of 0.15294 bp came mainly from IP after a check and OOP facing a bet. On **2c 2h 3s 7c 5s** the loss was 0.00784 bp at 1,000 steps but considerably larger at some shorter budgets.

We revisited two difficult boards after the benchmark, keeping iteration counts identical for all three engines. These diagnostic replays are excluded from the panel averages.

| Board | Iterations | v1.1 vs f32 | v1.2 vs f32 | v1.2 exploitability |
|---|---:|---:|---:|---:|
| 2c 2h 3s 7c 5s | 368 | +0.978 | +1.726 | 8.129 |
| 2c 2h 3s 7c 5s | 448 | −0.632 | −7.469 | 35.656 |
| 2c 2h 3s 7c 5s | 768 | −0.032 | −0.419 | 4.436 |
| 2c 2h 3s 7c 5s | 1,000 | +0.034 | −0.008 | 2.465 |
| 6d Ks 8c 3s Td | 768 | +0.217 | +0.551 | 2.176 |
| 6d Ks 8c 3s Td | 1,000 | +0.150 | −1.362 | 7.294 |
| 6d Ks 8c 3s Td | 2,048 | +0.029 | −0.011 | 0.686 |

The dips persist without any clock. Giving recent play more weight makes a temporary deterioration more visible in the returned strategy. The safeguard cannot restore a pre-1,024 strategy. On the second board the earlier 768-step policy would have been preferable at 1,000. More iterations can help eventually, but there is no guarantee at every intermediate stop.

## Equal training deadlines

Every timed result averages three runs per board. The clock starts before range parsing, tree construction and solver initialization. It stops at the first complete iteration reaching the budget. Earlier checkpoint work counts. The solver's final EV and best-response evaluations are included in the separate total. Process startup, imports, export and arena replay are outside the clocks.

| Deadline | Rival | v1.1 edge | v1.2 edge | 95% interval for v1.2 | Positive boards |
|---|---|---:|---:|---:|---:|
| Original, 160 ms | f32 | +0.06708 | +0.07810 | +0.05945 to +0.09643 | 23/24 |
| Original, 160 ms | f64 | +0.79273 | +0.79144 | +0.61678 to +1.00357 | 24/24 |
| Original, 160 ms | NumPy | +30.85148 | +30.80435 | +23.72416 to +41.68120 | 24/24 |
| Larger, 1 s | f32 | +1.02845 | +0.96839 | +0.26772 to +1.42080 | 11/12 |
| Larger, 1 s | f64 | +9.08164 | +9.02520 | +8.36006 to +9.68091 | 12/12 |
| Larger, 1 s | NumPy | +139.22066 | +137.69003 | +127.32009 to +148.07899 | 12/12 |

| Engine | Original mean iterations | Original mean gap | Larger mean iterations | Larger mean gap | Larger mean clock / total (ms) |
|---|---:|---:|---:|---:|---:|
| v1.1 | 1,671.1 | 0.34384 | 1,149.6 | 3.88674 | 1,001.5 / 1,004.0 |
| v1.2 | 1,665.4 | 0.31605 | 1,163.9 | 4.17829 | 1,001.0 / 1,004.1 |
| f32 | 1,137.1 | 0.64958 | 840.4 | 9.05206 | 1,001.6 / 1,006.2 |
| f64 | 402.4 | 3.15688 | 267.4 | 31.86134 | 1,004.8 / 1,016.5 |
| NumPy | 39.8 | 194.03354 | 28.6 | 844.00292 | 1,026.8 / 1,121.3 |

The larger timed panel favors v1.1 on mean gap and on all three average edges. Directly against v1.1, v1.2 earned −0.15821 bp (−0.54368 to +0.22955). On **2c 2h 3s 7c 5s** v1.2 lost 5.93388 bp at 477 iterations against f32's 322, then won 2.00912 and 0.78886 bp in the other trials. The first loss included 2.581 bp facing the first raise and 1.560 bp from opening OOP. This one board swung the mean edge change against f32 negative.

### Timing sensitivity and checkpoints

Each timed trial runs the five solvers sequentially on a single logical CPU with rotating order. The published v1.2 runs used CPU 7 for the original boards and CPU 0 for large boards. The first diagnostic runs used CPU 6. Other jobs ran on separate CPUs. Use within-run comparisons because the host was shared and wall-clock iteration counts vary.

The safeguard saves the complete policy with lowest exploitability observed at powers of two starting at 1,024 and restores it if the final policy is worse. The recorded `iterations` count includes all completed steps. `policyIteration` identifies the policy actually played. Only three of 72 original trials restored a policy, all on **Ks 7c 3c Ah 4c**. They completed 2,365, 2,370 and 3,314 steps and each returned step 1,024. Their average loss to f32 was 0.00188 bp. No large-panel trial restored a policy.

Two 160 ms trials exceeded their deadline by more than 10% in one engine, v1.1 at 198.775 ms and NumPy at 177.116 ms. Dropping both full paired trials and keeping board weights equal changes v1.2's mean against f32 from +0.07810 to +0.07819 bp. Neither large timing panel had any overrun above 10%. The largest clock in the v1.2 large run was 1,088.445 ms for NumPy.

The initial runs before the safeguard are retained under `-unguarded`. On the original panel f32 completed only one iteration in 359.364 ms on **3h Ah 7s 9h 9s**, creating an outsize +1,038.644 bp edge. The raw average of +14.47135 bp drops to +0.04963 after excluding the paired trials with any overrun above 10% (also NumPy at 187.353 ms). On **Ks 7c 3c Ah 4c**, unguarded v1.2 lost 0.963, 2.465 and 0.038 bp to f32. The larger unguarded run averaged +0.86055 bp against f32, with 11/12 positive boards and a mean v1.2 gap of 4.56608 bp. These timing reruns mix different iteration counts, machine load and policy selection, so they cannot isolate the checkpoint's effect.

## Verification and reproduction

- The arena plays each exported policy in both seats. Edge equals half the sum of the row player's OOP and IP earnings minus half the pot. Exploitability is half the total gain available to unilateral best responses. It bounds a loss against any opposing strategy in this tree. It cannot predict the sign of a matchup between two imperfect policies.
- We average the paired results within each board and weight boards equally. Intervals are the 2.5th and 97.5th percentiles of 10,000 paired board resamples within range template (seed 54116). A board, including all its runs, is the sampling unit. These small panels cannot establish an advantage across all river games.
- [poker-flopsolve 0.5.0](https://www.npmjs.com/package/poker-flopsolve/v/0.5.0) ran DCFR with one worker, using WASM for f32 and JavaScript for f64. [GTO Lab](https://github.com/alfredzimmer/gto-lab/tree/1a5b8bc75efbc004779bc3af0e44186a972b4d79/solver) ran the pinned Python/NumPy reference. Its adapter verifies the four module hashes and translates a pot fraction *f* into a raise-to value *x + f(P + 2x)* when the opponent has committed *x* into an initial pot *P*. The solver itself is unchanged. The reference restarts averaging at powers of four. Timings apply only to the specific backends tested.
- The fixed NumPy policies were calculated separately on CPUs 6 and 7, then replayed after validating every case input. Their individual durations are diagnostic. Only the timed trials measure head-to-head behavior under a shared deadline. The host was AMD EPYC 9V74 with Node 24.24.0, Python 3.12.16 and NumPy 2.3.5. BLAS and OpenMP thread limits were one.
- Every profile's EV and exploitability were independently recomputed from its exported policy, with self-report error under 0.00001 chips for f32 and under 0.00000001 for all others. The original 24 v1.1 and peer EVs and gaps reproduced exactly. A separate deal-by-deal evaluator checks a trial per template for refined versus f32, including both cross-seat EVs. All 24 original fixed edges matched exactly when replayed after adding the safeguard.

The six files named `river12-{old,large}-{fixed,time,unguarded}.ndjson` contain the panel definitions, per-run scores, clock readings and attribution. Each row's `edges` and `seats` arrays follow the header's `names` order. Amounts in these files are chips. In `changes.byAction` each pair gives the EV change and the change in joint action probability mass. Run `python3 scripts/river12report.py` from the repository root to summarize them.

To rerun from source, adjust the CPU affinity for your host. The commands below solve NumPy live, including the fixed trials. The diagnostic flag disables the checkpoint.

```sh
npm ci
git clone https://github.com/alfredzimmer/gto-lab.git ../gto-lab
git -C ../gto-lab checkout 1a5b8bc75efbc004779bc3af0e44186a972b4d79
export PYTHONPATH="$PWD/../gto-lab/solver"
python3 -m pip install numpy==2.3.5

for size in old large
do
  args=""
  if [ "$size" = large ]; then args="--large"; fi
  taskset -c 6 node --import tsx scripts/river12bench.mjs $args --fixed > "$size-fixed.ndjson"
  taskset -c 6 node --import tsx scripts/river12bench.mjs $args > "$size-time.ndjson"
  taskset -c 6 node --import tsx scripts/river12bench.mjs $args --unguarded > "$size-unguarded.ndjson"
  python3 scripts/river12report.py "$size-fixed.ndjson" "$size-time.ndjson" "$size-unguarded.ndjson"
  node --import tsx scripts/river12audit.mjs "$size-time.ndjson"
  node --import tsx scripts/river12audit.mjs "$size-fixed.ndjson" --replay-fixed
done
node --import tsx scripts/river12stress.mjs > stress.ndjson
node --import tsx --test research/solver/river12.test.ts
```
