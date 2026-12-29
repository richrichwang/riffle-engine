# What carried over from the 2025 and 2026 champions?

One part of heyo999’s approach held up in ordinary Hold’em. At a budget of 16 turn action groups, using the distribution of possible river equities cut the average loss against a best response by **47.55%** versus grouping by mean equity. Once the full strategy was available, grouping hands by their actual action frequencies worked even better.

We also played three published 2026 bots in the MIT engine. Riffle won 13 of 20 matches against Camello CFR and 12 of 20 against Camello 3.1.0. **Both chip-rate intervals include zero.** These results concern Riffle’s [2026 competition player](../../competition/player.py). The Hold’em solver and the competition player play different games.

## What we could verify

- **Pineapple** won [MIT 2025, page 71](https://github.com/mitpokerbots/class-resources-2025/blob/630903131793682d03900acfbf44ebfa75d3a105/Slides/finalevent.pdf). [William Yue](https://www.linkedin.com/in/willyue) describes 48-core C++ CFR and card abstraction. His [profile](https://github.com/willwin4sure/willwin4sure/blob/1567f009c08426db920298265f36626b3bd51666/README.md) links to [sorrow](https://github.com/willwin4sure/sorrow), which returned 404 on recheck. The 2025 game reassigns hidden bounty ranks every 25 hands. Hitting a bounty on a win changes the payout to 1.5 times the normal amount plus 10. A faithful opponent model would update a belief about the bounty rank across hands, reset that belief on schedule and use the [variant payoffs](https://github.com/mitpokerbots/engine-2025/blob/6e4d119ba8ab6d5ea8462051f17ba536f68c3e14/engine.py#L62-L116). We could not verify how Pineapple handled that inference.
- **heyo999** won [MIT 2026, page 67](https://github.com/mitpokerbots/class-resources-2026/blob/37278614d7e4de6df5193d3002cdc7ef097aefa0/Final%20Presentation.pdf). [David Zhang’s report](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbots.md#L98-L208) describes 128 threads, about three trillion training hands, variance-reduced Monte Carlo CFR+, matching the three discard options over six permutations, clustering distributions of future strength, training with occasional mistakes, then pruning and byte quantization. A late re-solver beat internal opponents but performed worse in the field. The team points to inaccurate incoming ranges and timeouts. Two practical checks follow from this experience. Measure how much of the trained policy a deployed bot actually reaches. Test whether the features used to group hands preserve value against a fresh best response.
- We searched the team names, member repositories, linked reports and training artifacts. **Neither champion’s runnable policy and data were located.** Their scores are absent. The alternatives below have actual code for the [2026 rules](https://github.com/mitpokerbots/engine-2026/tree/69f0ff1f995046e32279660fdd5bc0aab5cbeea1). No official placement or correspondence with a privately submitted build is assumed.

Other current leads include [IIT Pokerbots 2026 winner Single_G_Double_G](https://www.linkedin.com/posts/iit-pokerbots_iit-pokerbots-2026-grand-finals-results-activity-7446967724771233792-KULT) and [sawit-bot’s author-reported MAC win](https://github.com/hanifnoerr/MAC-pokerbot-sawit-bot/blob/4ad44006d7601e0c0cd1fbddafa4fd3a2137005a/docs/results.md). The [MAC project](https://github.com/hanifnoerr/MAC-pokerbot-sawit-bot/tree/4ad44006d7601e0c0cd1fbddafa4fd3a2137005a) accounts for side pots and opponent beliefs in multiway play. [ShortStack](https://github.com/vignesh-nagarajan-vn/ShortStack-Poker/tree/7cc1669f043cff2f43a98a56c62af352506bb347) combines lookup tables, betting likelihoods and clock calibration in short-deck five-card Omaha. Neither project plays MIT’s heads-up discard game.

## What survived the transfer to Hold’em

On `4h 2d Ad 3c`, the predictive solve gave `7s Ks` 32.13% showdown equity against the supplied button range and `6d 7d` 32.32%. It checked the former 44.59% of the time and the latter 99.99%. A single average hides which rivers produce strong hands and which cards those hands block.

We took the first four cards of 18 boards from [the panel generator](../../scripts/panel.mjs) with seed 7580971, six boards per weighted range template (BB vs BTN, three-bet and BB vs CO). A separate three-board pilot used seed 376111. These are stylized ranges. Every test starts with a 100-chip pot and 200 behind. Either seat can bet 40% or 100% on the turn with up to one 75%-pot raise, then 50% or 100% on the river without raises, subject to stack limits.

Each source uses **100 full iterations** of v1.5 [solveWideTurn](wide.ts), explicit `backend: 'wasm'`, balanced opening prior, suit isomorphism enabled and exhaustive coverage of all 48 public rivers. The TypeScript traversal uses the embedded C++/WebAssembly river kernel during training. After export, TypeScript `replay()` independently scores the source and each changed profile against the original opponent and recomputes both best responses. We check the source floor against the training backend and require the unchanged IP floor to stay fixed. This test runs under Node with tsx, without a native CLI binary.

| Explicit averaging mode | Positive power | Negative retention at visit t | Prediction | Average power |
|---|---:|---:|---:|---:|
| [predictive](modern15-predictive.ndjson) | 1.2 | min(0.95, t/(t+32)) | 0.25 | 5 |
| [refined](modern15-turn.ndjson) | 1.4 | 0.25 | 0 | 5 |

The [experiment](../../competition/modern15/potential.mjs) changes only the out-of-position player’s **opening turn decision**. Each method uses the same weighted k-medoids procedure and 16 groups. It replaces each hand’s check and bet probabilities by the unquantized group average, weighting by own frequency times compatible opposing mass. All continuation strategies stay fixed.

1. **Mean** uses one number per hand, its expected share at showdown.
2. **Potential** uses the distribution of showdown share by river against the weighted opposing range, with ties split and blockers removed. A river’s weight is the surviving opponent mass. Each compatible private-hand pair has exactly 44 legal rivers. Distance is the sum of absolute differences between cumulative probabilities on a 64-bin grid, proportional to one-dimensional earth mover’s distance. We adapted the idea to weighted Hold’em ranges. The winning bot used a different variant and strength representation.
3. **Policy** uses the sum of absolute differences between the solved action probabilities. Only the first two representations are available before solving.

| Source | Features | EV cost | Floor cost | Mean TV | Better floor than mean | Retain 99% of both OOP values |
|---|---|---:|---:|---:|---:|---:|
| Predictive | Mean | 0.1755 | 2.3383 | 17.25% | — | 0/18 |
| Predictive | Potential | 0.1182 | 1.2264 | 14.67% | 18/18 | 0/18 |
| Predictive | Policy | 0.0114 | 0.0899 | 1.63% | 18/18 | 18/18 |
| Refined | Mean | 0.1919 | 2.2616 | 17.60% | — | 0/18 |
| Refined | Potential | 0.1281 | 1.2439 | 14.98% | 16/18 | 0/18 |
| Refined | Policy | 0.0090 | 0.0682 | 1.40% | 18/18 | 18/18 |

Costs are source minus modified EV in chips per deal, averaged equally over boards. Floor cost measures the difference against each policy’s own best response. TV measures the weighted total variation distance between action distributions. A board passes if OOP retains at least 99% of both its original EV against the source and its original floor. **Potential alone never passed that test.** For compressing an already solved opening decision, use the policy itself. These results tell us nothing decisive about training speed, whole-tree storage, optimal group count or solving a restricted tree from scratch.

## Paired MIT 2026 matches

The [published opponents](../../competition/modern15/pins.json) represent two teams and three policies.

- **8, [Camello 3.1.0](https://github.com/fabianruiz3/pokerbots-2026/tree/eb214d7cd821313c40a9353ddebf6d80f5d74174/Camello_3.1.0)** uses preflop scores, Monte Carlo simulations, extra checks against overbets and a lead-preserving mode.
- **9, [Team Lebron’s James](https://github.com/nathangpu/pokerbots-2026/blob/ef3fdfdb0dcbd667f63ed519614c52de23af3cd8/python_skeleton/player.py)** uses Monte Carlo discard and showdown estimates, a smoothed fold model and online regret matching for raise sizes.
- **10, [Camello CFR](https://github.com/fabianruiz3/pokerbots-2026/tree/eb214d7cd821313c40a9353ddebf6d80f5d74174/Camello_cfr)** consults a trained strategy for wagers after safety overrides, uses Monte Carlo to discard and falls back to heuristics when the table misses.

The [runner](../../competition/modern15/match.py) starts fresh players on each leg, uses the official engine and rotates seats after every hand. Each pair replays 1,000 deals with the initial seats swapped. Blinds are 1/2, starting stacks 400 per hand and clocks 60 seconds per player per match. Engine and bot randomness use separate streams. We seed James’s private generator too. The runner checks action legality, timeouts, zero-sum chips and matching private-deal digests. Timing-dependent policies can vary across machines.

The [90 matches](modern15-matches.ndjson) contain **10 distinct deal seeds**, 15001–15010, shared across opponents. The chip controls reuse the first five. Pilot seed 43215 is excluded. Match mode folds when the lead exceeds the maximum cost of all remaining blinds. Chips mode disables only Riffle’s protection. Opponents retain their own bankroll logic. The intervals below resample whole seed pairs 10,000 times with bootstrap seed 17. They are descriptive, especially with five seeds.

| Opponent | Riffle mode | Seed pairs | Match wins–losses | bb/100 [95% interval] |
|---|---|---:|---:|---:|
| Camello 3.1.0 | Match | 10 | 12–8 | +0.7 [−2.4, +3.9] |
| James | Match | 10 | 20–0 | +7.9 [+5.6, +10.1] |
| Camello CFR | Match | 10 | 13–7 | +1.3 [−0.3, +3.0] |
| Camello 3.1.0 | Chips | 5 | 4–6 | +84.3 [+16.0, +152.6] |
| James | Chips | 5 | 10–0 | +635.2 [+544.3, +728.2] |
| Camello CFR | Chips | 5 | 4–6 | +36.5 [+12.2, +59.6] |

**Why chips and match wins diverge.** On the same first five seeds against Camello 3.1.0, protecting a lead yielded seven wins and +320 chips. Playing on yielded four wins and +16,859 chips. The four wins paid 2,588 to 6,781 chips each, while the largest loss cost 350. Camello CFR showed a similar swing, from six wins and +150 chips to four wins and +7,296 chips. Against James both modes won all ten legs. Turning protection off let 7,132 hands reach the discard instead of 1,022. In that control, 813 hands where Riffle committed at least half a stack accounted for 112,286 of its 127,036 net chips. The logs classify each hand at the first such call or raise. This breakdown is descriptive and affected by which hands each agent chooses to continue.

### Why Camello CFR rarely reached its model

Its [binary loader](https://github.com/fabianruiz3/pokerbots-2026/blob/eb214d7cd821313c40a9353ddebf6d80f5d74174/Camello_cfr/cpp_cfr.py#L68-L109) read all 280,413 nodes from the 10,000,064-iteration checkpoint. Its own counters reported **8,136 hits in 42,530 attempts (19.13%)** in match mode and 3,587 in 26,387 (13.59%) in chips mode. They count betting lookups only. We read them after each match.

[Inspecting every key](../../competition/modern15/coverage.py) found 89,651 flop, 105,135 turn and 85,419 river entries. **All 280,205 require both discard flags.** The [published player](https://github.com/fabianruiz3/pokerbots-2026/blob/eb214d7cd821313c40a9353ddebf6d80f5d74174/Camello_cfr/player.py#L867-L905) clears both flags every round and only sets the one corresponding to its own discard. It passes those flags directly to the [lookup](https://github.com/fabianruiz3/pokerbots-2026/blob/eb214d7cd821313c40a9353ddebf6d80f5d74174/Camello_cfr/player.py#L783-L861). Consequently no post-discard betting decision can hit this table. Even preflop, there are no big-blind entries with empty history, yet the bot appends only its own actions and its first big-blind decision has empty history.

We evaluated the public hybrid unchanged. These matches cannot establish how the trained strategy would perform with corrected keys. A practical lesson for Riffle is to audit the distribution of lookups actually served on each street whenever a policy is deployed. A complete file load is insufficient.

## Reproduction

From the repository root, the first command needs only Python 3.12 and the committed records. For the feature experiment install the pinned Node dependencies with `npm ci`. We used Node 24.24.0.

```sh
python3 competition/modern15/verify.py
node --import tsx --test competition/modern15/potential.test.mjs
node --import tsx competition/modern15/potential.mjs > /tmp/refined.ndjson
node --import tsx competition/modern15/potential.mjs --predictive > /tmp/predictive.ndjson
python3 competition/modern15/verify.py --refined /tmp/refined.ndjson --predictive /tmp/predictive.ndjson
```

For live matches follow the [Linux setup](../../competition/README.md) with Python 3.12, g++ and `pkrbot==1.0.4`. Use an isolated environment. The fetch step downloads the pinned MIT engine and opponent files to a separate cache. Verify the sources before running them, since the third-party players execute with your local privileges. No opponent code or trained tables are bundled.

```sh
cache="$(mktemp -d)"
python3 competition/modern15/match.py "$cache" --fetch
python3 competition/modern15/coverage.py "$cache"
python3 competition/modern15/match.py "$cache" --seed 15001 --pairs 10 > /tmp/modern15.ndjson
python3 competition/modern15/match.py "$cache" --seed 15001 --pairs 5 --modes chips >> /tmp/modern15.ndjson
python3 competition/modern15/verify.py --matches /tmp/modern15.ndjson
```
