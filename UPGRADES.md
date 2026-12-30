# Riffle strategy lab

This report covers the [Riffle 3.0.0 release](README.md). The ordinary Hold’em solver, the separate 2026 MIT game and their scoring systems are different. A lower best-response gap on a fixed Hold’em tree does not predict a win against a tournament bot.

[Quick start and policy selection](competition/engine23/README.md) · [Run the checks](scripts/check-strategy.sh) · [Raw records](competition/engine23/records) · [Previous training work](TRAINING.md)

## The decision

Keep `match` as the default. Test `ensemble` for the 2026 competition game. It combines calibrated discard and small-wager advice with opponent inference, river risk and match utility. The unguarded learned policies can take expensive risks. Use the native full-tree Hold’em solver when the tree fits. The new learned continuation method is useful for individual estimates, but a full native search still has the stronger overall results here.

## Twelve priorities

| Priority | What was built and measured | Remaining limit |
|---|---|---|
| 1. Pot odds | Exact ordered betting histories, all 6,909 decisions checked in C++ and through MIT's Python states. River collisions fell from 7/13 pot sizes to 0/13. | Unmodeled sizes use actual-price equity decisions. |
| 2. Hand distributions | Street-specific equity histograms and eight complete river opponent categories. River reconstruction error fell from 14.84 to 4.72 percentage points. | Sampling and a uniform opponent prior before the river. |
| 3. Discard alignment | Six assignments of three distributions plus learned within-hand rankings. A complete first-discard lookup gives the same policy indices as the original calculation. | No complete lookup for the second discard or later streets. |
| 4. Strategy capacity | The widest completed experiment reserved 10,582,815 rows and populated 2,130,409 after 268,435,456 deals. | Some refinements cannot occur and others remain rare. The full table is not trained. |
| 5. Neural continuation | Variable heads-up river menus, 195,831 labels, integration into turn search. | No general neural preflop/flop or multiway evaluator. |
| 6. Rare and off-grid lines | Reach-conditioned branch solves and seat-specific root protections on flop, turn and river. | A full-tree update won all eight flop controls. |
| 7. Multiway betting | Two to nine players from preflop or a later street, folds, bets, raises, all-ins and side pots. | Sampled strategies with a limited betting menu. No convergence claim. |
| 8. Diverse opponents | Mixed guest training, four-policy rollout training and opponent inference in complete public-bot matches. | Guests can harm self-play results. Two independent public opponents are a narrow field. |
| 9. Distributed execution | Synchronous MPI, optional OpenMP device execution, long accumulators and repeatable reductions. | Two local ranks. No measured GPU or physical multi-host scaling. |
| 10. Large evaluations | 50 million duplicate pairs per large comparison and an automated checkpoint evaluator. | Raw-table matches exclude the live fallback and bankroll logic. |
| 11. Preflop and payouts | Weighted private ranges, variable stacks, capped rake, exact subset ICM, fixed bounties and multiway action after the flop. | No progressive bounty growth or future tournament simulation. |
| 12. Training volume | 4,294,967,296 sampled trajectories in the main run with resumable stages. | This is about 0.143% of three trillion. The long-run controller is available. Trillion-scale training remains open. |

## Pot odds in a concrete hand

With a 48-chip pot, a 24-chip bet requires 24/96 = 25% equity to break even on a closing call. A 48-chip bet requires 48/144 = 33⅓%. The old policy sent both to row 50,683. The new [end-to-end test](competition/engine23/records/prices.txt) sends them to rows 1,287,552 and 1,288,128. Holding the cards and prior actions fixed, the 4.29B book calls 85.16% and 59.97% respectively. Those are learned action frequencies. They do not certify that either strategy is optimal. A 25-chip off-grid bet goes to the actual-price fallback.

## Why discard prediction improved before playing strength

[David Zhang's winning-team account](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbots.md#L98-L208) describes approximating future strength, matching three possible exposures as an unordered set and training on canonical lookup tables. The essential distinction is that the action means *which card becomes public*. Its slot in the input hand is arbitrary. The same card stays usable by its owner. Exposing it changes the other player's opportunities.

[Our implementation](competition/cluster23/README.md) represents each choice by a cumulative distribution over 16 equity thresholds. It tests all six assignments to the centroid and minimizes the sum of squared one-dimensional transport distances. It estimates equity directly instead of reproducing the winner's extra percentile transformation. With no future board cards left, it enumerates all 946 legal opposing pairs, split into eight categories. The final lookup does not use hidden cards or a future runout.

The first aligned model reconstructed the distributions more closely but preferred the wrong first exposure too often. We added two regressions that order the three choices by estimated within-hand equity differences. In [independent confirmation](competition/cluster23/confirm.ndjson), the estimated loss against the best of three sampled checkdowns was 0.316 versus 0.563 percentage points for the original rule in first position and 0.301 versus 0.840 in second position. These are uniform-opponent estimates with no further betting. They do not measure strategic regret.

The optional [first-discard table](competition/cluster23/first_lut.md) represents all 25,989,600 physical states with 1,286,792 canonical entries in 3,273,920 bytes. Direct and cached results matched. In short alternating tests it sped up the complete clustered training loop by 1.94× and the calibrated loop by 1.37× with byte-identical single-worker outputs. Timings on the shared host varied widely.

### What happened when betting resumed

The [paired comparisons](competition/engine23/records/duels.ndjson) use the same menu, random draws, swapped seats and two chips per big blind. A positive number favors the first policy. Standard errors refer to independent deal pairs for fixed policies. They do not cover training variation, abstraction error or opponent selection.

| Candidate versus control | Pairs | bb/100 | Paired SE |
|---|---:|---:|---:|
| Aligned vs fast, both 16.78M | 500,000 | −94.22 | 6.10 |
| Calibrated vs aligned, both 16.78M | 500,000 | +24.25 | 6.06 |
| Calibrated vs fast, both 16.78M | 500,000 | −82.58 | 5.82 |
| 15% synthetic opponents vs solo, both 16.78M | 2,000,000 | −31.42 | 2.49 |
| 1.07B vs 67.1M, fast | 50,000,000 | +258.13 | 0.42 |
| 3.22B exact history vs 3.22B pooled predecessor | 5,000,000 | −40.64 | 0.77 |
| 4.29B vs 1.07B, fast | 50,000,000 | +67.87 | 0.26 |
| 4.29B vs 3.22B pooled predecessor | 50,000,000 | −34.71 | 0.24 |
| Field response vs pooled predecessor, in training pool | 50,000,000 | +40.83 | 0.14 |
| Field response vs 3.22B exact history, outside training pool | 50,000,000 | +54.27 | 0.24 |

[Swapping stages separately](competition/engine23/records/ablation.ndjson) showed that using only the initial distribution model's post-discard bets cost 83.45 bb/100. Replacing just its discards cost 38.83. Calibrating those actions cut the discard-only deficit to 27.06. These are overlapping effects. In the 1.07B fast model's test against the old table, replacing only river play lost 29.71 bb/100. The 16.78M clustered runs used over twice as many populated rows as the fast run. They therefore had fewer examples per populated row on average. This and the new population objective are plausible contributors. These comparisons do not isolate their individual causal effects. Equal deal counts also required much more time for distribution training.

### Population response

The first response used the 2.42B fast table and three frozen opponents. It gained 42.28 bb/100 against its starting table but lost 37.63 against the earlier pooled one. We then tested sharing the earlier table's estimates with thinly sampled price-specific rows. In a [four-setting sweep including the raw control](competition/engine23/records/transfer.ndjson), the loss fell from 46.00 to 4.32 bb/100 as we increased the weight of the older prior. Near-imitation naturally shrinks the difference from that opponent.

The `field` response used this prior and 25,165,824 further training deals against a frozen four-policy mixture, including the old table. Each visited hero decision generated counterfactual rollouts for every available action. Only aggregate differences at the hero's visible row influenced the new policy. [Implementation and reproduction](competition/engine23/README.md#population-response). Performance against a member of this pool measures adaptation to known play. Later checkpoints of the same model family provide limited generalization evidence. The public matches below are the external test.

## Official MIT game

We used the [official 2026 engine and pinned opponents](competition/pins.json), local sockets, 1,000 hands per match, fresh deal seeds, identical deals across policies and both starting seats. The two opponents are [Agent-1.2](https://github.com/jlam901/pokerbots-1-2026/tree/7007d7b9e9533eb8373cb69be1a82bdf6d3cf4fd) and an [independent CFR+ project](https://github.com/divathapa10-hash/toss-or-holdem-pokerbot/tree/5ea8007db1c546ad9cb4205b8f2881e447df6937). Neither champion's executable was available. No results here are against heyo999 or Pineapple.

The [first panel](competition/engine23/records/matches.ndjson) used seeds 23400–23405. We ran groups separately and checked all deal digests. A preliminary calibrated run straddled the fix to preserve opponent observations on table hits, so all its matches were repeated and only the corrected run is included. Results for the confirmed policies use the same code paths throughout. The [confirmation](competition/engine23/records/confirmation.ndjson) used ten additional seeds 23780–23789, reserved for the incumbent, the previous blended policy and the new ensemble. We subsequently replayed field on all of those seeds after seeing interim results. Its confirmation numbers are exploratory. The bot protects leads once folding every remaining hand guarantees victory. One large loss can outweigh multiple small wins.

### Six initial seeds

| Policy | Agent-1.2 W/D/L | bb/100 | Independent CFR+ W/D/L | bb/100 | Overall W/D/L |
|---|---:|---:|---:|---:|---:|
| Incumbent | 11/0/1 | +3.2 | 9/0/3 | −9.8 | 20/0/4 |
| Pooled predecessor | 3/0/9 | −14.1 | 7/0/5 | −20.4 | 10/0/14 |
| 4.29B exact history | 12/0/0 | +5.0 | 8/0/4 | −28.8 | 20/0/4 |
| 16.78M calibrated | 10/0/2 | −0.7 | 5/0/7 | −62.6 | 15/0/9 |
| Limited calibrated advice | 11/0/1 | +1.9 | 9/0/3 | −13.9 | 20/0/4 |
| Field response | 10/0/2 | +2.3 | 12/0/0 | +11.5 | 22/0/2 |
| Ensemble | 11/0/1 | +6.4 | 12/0/0 | +12.7 | 23/0/1 |

### Ten additional seeds

| Policy | Agent-1.2 W/D/L | bb/100 | Independent CFR+ W/D/L | bb/100 | Overall W/D/L |
|---|---:|---:|---:|---:|---:|
| Incumbent | 20/0/0 | +4.4 | 14/0/6 | −3.6 | 34/0/6 |
| Existing blended range | 20/0/0 | +5.0 | 13/0/7 | −10.3 | 33/0/7 |
| Field response | 18/0/2 | +2.8 | 15/0/5 | −4.8 | 33/0/7 |
| Ensemble | 20/0/0 | +4.2 | 19/0/1 | +5.6 | 39/0/1 |

Paired chip-rate difference for ensemble minus incumbent was +4.5 [-3.3, +11.5] bb/100. Brackets give a descriptive 95% bootstrap interval over ten whole deal seeds.

Paired chip-rate difference for ensemble minus existing blended range was +7.6 [-1.1, +16.5] bb/100. Brackets give a descriptive 95% bootstrap interval over ten whole deal seeds.

Maximum charged time over the 1,000-hand confirmation matches was 13.11 seconds for Riffle and 27.66 seconds for its opponent. The harness rejected timeouts and illegal actions. Ten independent seeds and two opponents give limited evidence about a larger field.

On the additional seeds, the ensemble changed 919 decisions from its underlying range-based policy. Its table supplied a proposal for 31,839 of 54,400 queries. Another 21,975 had a wager outside the supported tree and 586 reached an empty row. Off-grid coverage is a higher priority for live match play than filling every allocated row. The experiments combine several changes and do not attribute the win rate to clustering alone.

## Ordinary Hold’em

[Commercial checks with sources and executable reproductions](research/reference23/README.md) compare Riffle with published values. No commercial binary, vendor cloud account, private strategy export or matched commercial clock was used.

| Test | Riffle | External reference |
|---|---|---|
| Q♠ 8♦ 7♠, 60 steps | 0.034475-chip modeled gap | Weston reports 0.042 for OpenSolver and 0.182 for Pio Edge 3.10.1 |
| Q♠ J♥ 2♥, 220 steps | 105.12068-chip OOP value | Published Pio Free 105.11 and GTO+ 105.115, both within Riffle’s best-response bounds |
| AAA and 222 weighted matchups | 123,956,613 and 190,261,566, all eight suit variants matched | PioSOLVER documentation |
| 10% trap river game | 123.6184% mean value bet, 0.000622-chip gap | 123.6068% continuous optimum from GTO Wizard's teaching game |

The first two fixtures were already known. The native heads-up solver produced its earlier scores again. The 200-size game had a mode of 124 chips but only 23.6% of the value bets used exactly that size. Equilibrium value and precise bet frequency can converge at different rates. We did not establish commercial product superiority, including against MonkerSolver.

[Neural prediction](research/continuation23/README.md) reduced mean per-hand error from 3.905% to 3.096% of the pot across 120 held-out river trees relative to a 12-step probe. Longer DCFR achieved 0.0395%. The combined prediction was 12.94× faster than the longer river evaluation in paired tests. In a full turn solve the Python implementation took 7.6–8.8 seconds for 48 updates. Native full search took 31–77 ms for 48 updates. A neural update also runs short probes.

[Guarded flop re-solving](research/continuation23/README.md#flop-measurements) checked both seats' root guarantees against the expanded game. It retained 12/16 proposed seat changes and prevented one 7.48-chip deterioration. Mean root exploitability was 6.825 chips initially, 7.250 with every proposal, 6.718 with screening and 1.588 with full-tree training at a similar median elapsed time. The eight comparisons used single timings.

[Multiway training](research/table23/README.md) includes blockers, raises through the river, unequal stacks, side pots, capped rake, exact subset ICM and fixed knockout payouts. The nine-seat prototype needed a fallback. On the original 200,000-deal control it raised matched river coverage from 15.83% to 83.75%. The two confirmation seeds went from 15.67% and 15.34% to 83.25% and 83.49%. Compared with the original, the additional gain available to a fixed aggressive deviation fell by 10.62 and 10.59 chips respectively. On a new multiple-size tree with raises, river coverage rose from 20.73% to 70.79%. Turn coverage remained 54.43%. The fallback currently supports compact, unraked cash games. This is one stress opponent. It cannot bound all unilateral deviations.

## Reproduction and limits

- [Training commands](competition/engine23/README.md) include checkpoint migration, the campaign runner and the distinction between the raw arena and the complete player. The principal trajectory generated 31,674,762,648 visited decision nodes, 1,594,684,463 showdowns and 632,884 nonempty average-policy rows out of 1,346,847. The last stage ran on eight workers. Its 10,774,880-byte book has a per-seat rounding bound of 0.105 chip or less under the raw-policy assumptions. The principal trajectory, auxiliary wide trial, clustered trials and response training are reported separately. Never sum them into a single policy's experience.
- [MPI checks](competition/engine23/distributed.md) matched serial checkpoint bytes across two local ranks for all three modes in compact and long precision. Ordinary floating reduction order previously changed a few decisions. The new reducer accumulates fixed-point limbs. The OpenMP target path was tested on the host and rejects silent device fallback. No hardware GPU result is implied.
- The machine exposed nine logical CPUs. Rates include contention, checkpoint writes and interruptions. A wider run stopped after a saved checkpoint under host pressure and resumed with one worker. Its log keeps the completed stages. The primary training count is a number of outcome-sampled trajectories, including folds and exploration. It is not a number of complete games solved to equilibrium.
- [Verification script](scripts/check-strategy.sh) checks exports, price separation, match evidence and the new research modules. The [release downloads](README.md#models-and-training) include source, deployable books, intermediate policies and resumable checkpoints. Third-party competition entries are fetched separately.
