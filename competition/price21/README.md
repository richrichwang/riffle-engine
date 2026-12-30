# Does conditioning on river bet size improve a 2026 Pokerbots agent?

Riffle's [competition bot](../player.py) estimates showdown equity under the MIT 2026 public-discard rules. It uses betting thresholds and a few opponent statistics. Its policies are separate from the Hold’em solver. The largest remaining weakness in [earlier replays](../../research/solver/pokerbots13.md) was paying off large value bets against an independent CFR+ agent. The previous `guard` adjustment relied on pooled aggressive showdowns, including hands on which the opponent bet a different street or a different amount.

The new modes are optional. **We found no consistent gain from the price model.** Against the independent CFR+ agent, the version playing for chips won one additional match but earned 0.7 fewer big blinds per 100 hands. Even with the adjustment, river calls that first committed at least half a stack lost 6,997 chips relative to folding at those same decisions.

[Match records](matches.ndjson) · [Verify all pairs](verify.py) · [Engine and opponent revisions](../pins.json)

## Two objectives on duplicate deals

We used the upstream [MIT 2026 engine](https://github.com/mitpokerbots/engine-2026/tree/69f0ff1f995046e32279660fdd5bc0aab5cbeea1) and Python skeleton. Each match played 1,000 hands at 1/2 blinds with 400 starting chips per player per hand. Local socket pairs replace TCP. The harness rejects illegal fallback actions, timeouts and mismatched deal digests. The two opponents were [Agent-1.2](https://github.com/jlam901/pokerbots-1-2026/tree/7007d7b9e9533eb8373cb69be1a82bdf6d3cf4fd/python_skeleton) and [an independent CFR+ project](https://github.com/divathapa10-hash/toss-or-holdem-pokerbot/tree/5ea8007db1c546ad9cb4205b8f2881e447df6937/bot). Neither is the MIT champion.

- In tournament mode, the original `match` and new `risk` policies stop taking risks once folding to the end guarantees victory. Each went **8–0 against each opponent** across four independent seeds, swapped starting seats. The 32 matches use seeds 21017–21020. The identical win counts cannot distinguish playing strength.
- In chip mode, Riffle plays on regardless of its lead. Opponents retain their own policies. Eight different seeds, 21101–21108, each supplied both seats, both opponents and three modes, producing 96 matches. The opponents were known. Only 12 independent deal sequences contributed to the whole 128-match experiment. The fresh deals help avoid replay selection bias. They do not make this a broad opponent sample.

Each row below summarizes 16 chip-mode matches. Intervals are descriptive 95% bootstrap estimates for the change from the original `chips` policy, resampling the eight paired seeds 10,000 times. One big blind is two chips. A positive change favors the alternative.

| Opponent | Policy | Wins | bb/100 | Paired change [95% interval] |
|---|---|---:|---:|---:|
| Agent-1.2 | Original | 15 | +306.7 | — |
| Agent-1.2 | Pooled guard | 15 | +306.7 | 0.0 [0.0, 0.0] |
| Agent-1.2 | Priced | 15 | +308.7 | +2.0 [0.0, +5.0] |
| Independent CFR+ | Original | 10 | +51.0 | — |
| Independent CFR+ | Pooled guard | 10 | +50.7 | −0.3 [−33.5, +31.2] |
| Independent CFR+ | Priced | 11 | +50.3 | −0.7 [−40.2, +34.2] |

Relative to the **pooled guard** alone, the new policy gained 2.0 [0.0, +5.0] bb/100 against Agent-1.2. Only two of eight seed pairs differed. Against the CFR+ agent it lost 0.4 [−10.2, +10.3] bb/100. Two seeds improved, four tied and two got worse. The old guard's positive historical result against this agent also failed to repeat against the original policy on these deals. Neither adjustment becomes the default.

## Why the change is limited

Facing a river bet, Riffle records the call price, the amount to call divided by the pot after calling. The three ranges are below one quarter, one quarter to below one third, and at least one third. These cutoffs correspond to half-pot and pot-sized wagers. An opponent can place several bets, but only the final river wager in a hand contributes to one band, and only if the opponent's two private cards are revealed. No unrevealed holding is added to the sample.

The observation is the revealed bettor’s showdown share against uniformly weighted legal opponent pairs. The estimator adds eight times the pooled aggressive-showdown average to the sum of shares in the band, then divides by the number of observations in that band plus eight. The original call discount in [guard](../../research/solver/pokerbots13.md#follow-up-on-expensive-river-calls) uses this estimate in place of the pooled average. Only river calls costing at least 60 chips and committing at least 200 total chips qualify. The pooled average and individual bands share observations. Folded hands remain unobserved, so this is a selected sample and the shrinkage is heuristic.

Against the independent CFR+ agent, the priced chip policy examined 188 such decisions. It folded 41 times when the ordinary pot-odds test would have called. It differed from a pooled `guard` decision only eight times on these trajectories. Against Agent-1.2 the corresponding counts were 144, two and two. Conditioning can matter little when the opponent rarely puts pressure on this part of the tree or both discounts have saturated.

The separate first-commitment audit looks at river calls that first took total investment to at least 200 chips. In the unrestricted original policy, 109 such calls against the CFR+ opponent cost 8,894 chips relative to folding. With price conditioning, 87 cost 6,997 chips. The two policies reached different decision sets, so subtracting these losses would overstate what we know about the policy change. The matched total chip rate is the better comparison.

## Endgame and runtime

The separate `finish` mode was tested independently from the 128 matches. On the final hand it changes only actions that would guarantee a match loss when a draw or win might still be reachable. For example, when trailing by 70 with 20 chips committed by each player, the closing river check cannot save the match. With no other river bets, wagering 51 creates a one-chip win if called and the hand wins. Folding by the opponent still leaves a deficit. This mode optimizes the final result and can sacrifice chips. [Unit tests](../test_player.py) cover 803 bankroll values, legal raise amounts, calls, folds, ties, the first and last river check, and the boundary between hands 999 and 1000. Two separate 1,000-hand smoke matches against MIT reference 1 verified protocol compatibility. They do not estimate an improvement in wins.

The most expensive priced policy leg used 1.695 of 60 seconds and the largest measured Riffle peak was 20.9 MiB across those modes. The charge includes protocol I/O. Peak RSS comes from the worker's Linux `VmHWM` when the runner exits. This includes the Python runtime, skeleton, harness imports and C++ kernel. It excludes the engine and opposing worker. The original tournament baseline predates RSS instrumentation. Local results do not certify a tournament submission or a particular memory cap.

## Reproduce

The first command uses Python's standard library. To run new matches, follow the [setup](../README.md) from the repository root with the pinned source cache. The original run used Python 3.12, pkrbot 1.0.4 and GCC on Linux with two separate, CPU-pinned workers per experiment, each assigned half the seeds. The following serial commands use the same seeds. Timings can vary with host load.

```sh
python3 competition/price21/verify.py
python3 competition/test_player.py "$cache"
python3 competition/match.py "$cache" --ids 4 5 --modes match risk --seed 21017 --pairs 4 --breakdown --metrics > /tmp/lock.ndjson
python3 competition/match.py "$cache" --ids 4 5 --modes chips risk-chips guard --seed 21101 --pairs 8 --breakdown --metrics > /tmp/chips.ndjson
python3 competition/price21/verify.py /tmp/lock.ndjson /tmp/chips.ndjson
python3 competition/match.py "$cache" --ids 1 --modes finish --seed 21201 --pairs 1 --metrics
```

## Why one extra win against Camello is inconclusive

An extra 32 matches covered two bots by the same team, [Camello 3.1.0](https://github.com/fabianruiz3/pokerbots-2026/blob/eb214d7cd821313c40a9353ddebf6d80f5d74174/Camello_3.1.0/player.py#L79-L93) and [Camello CFR](https://github.com/fabianruiz3/pokerbots-2026/blob/eb214d7cd821313c40a9353ddebf6d80f5d74174/Camello_cfr/player.py#L133-L147). We used four new seeds, 21221–21224, paired the seats and reversed the mode order on even seeds. See the [source pins](../modern15/pins.json), [raw records](modern.ndjson), [checks](verify_modern.py) and [prior coverage audit](../../research/solver/modern15.md). Both are published tournament-style bots. The CFR bot frequently falls back to heuristics.

| Opponent | Mode | Match wins | Chip total | Max Riffle clock, s | Max Riffle MiB |
|---|---|---:|---:|---:|---:|
| Camello 3.1.0 | match | 4/8 | -387 | 1.770 | 22.1 |
| Camello 3.1.0 | risk | 4/8 | -261 | 1.897 | 22.1 |
| Camello CFR | match | 5/8 | +716 | 1.552 | 22.1 |
| Camello CFR | risk | 6/8 | +668 | 1.785 | 22.1 |

Riffle's new model evaluated 26 and 19 expensive river calls respectively. **It made zero additional folds.** Both opponents reduce Monte Carlo sampling when their remaining clock drops below 45 seconds. Of 16 pairs, all nine that stayed above that threshold in both runs had identical scores and action counts. The seven with a different score all crossed it in at least one run. Four crossed in both runs, potentially at different hands. We have final clock totals only, so we cannot reconstruct the precise first divergence. This is a useful negative control. Crediting the extra win to the new rule would be unjustified.

```sh
python3 competition/price21/verify_modern.py
python3 competition/modern15/match.py "$cache" --ids 8 10 --fetch
for seed in 21221 21222 21223 21224; do
  modes="match risk"
  if [ $((seed % 2)) -eq 0 ]; then modes="risk match"; fi
  python3 competition/modern15/match.py "$cache" --ids 8 10 --seed "$seed" --pairs 1 --metrics --modes $modes
done
```

The verifier checks the specific archive. New runs can hit the clock boundaries at different points. The first 128 matches plus these 32 contain 16 distinct deal seeds. Replaying a seed under another policy or in another seat does not produce another independent deal sequence.
