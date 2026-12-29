# What Riffle learned from MIT Pokerbots

**Rounding a solved policy to one byte per action made it beat its own source on all 24 river boards. The rounded policy was also more exploitable on all 24.** That small reversal is useful for debugging head-to-head comparisons. It happened without changing the training algorithm, runtime, cards or opponent. We also tested a way to compress more aggressively while checking the cost to each seat.

These are Riffle experiments in heads-up Hold’em. The MIT teams played different games. We inspected public reports, code and standings. No MIT bot or commercial product was an opponent in these tests.

The [shipped binary codec](packed.md) uses action sequences, byte rounding and per-seat verification. Its file-size study counts the format header and uses a separate board seed.

## The 2026 winners and their constraints

David Zhang’s [Heyo999 report](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbots.md#L1-L17) includes a [final standings image](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbot-images/finalresults.png) showing the team first at 3,800 wins and 150 losses. Those are **matches**. Each match used 1,000 hands and a [60-second clock](https://github.com/mitpokerbots/engine-2026/blob/69f0ff1f995046e32279660fdd5bc0aab5cbeea1/config.py). The [organizers’ engine](https://github.com/mitpokerbots/engine-2026/blob/69f0ff1f995046e32279660fdd5bc0aab5cbeea1/engine.py#L153-L206) deals two shared cards, then both players discard a private card **onto the board**. Which player supplied each card gives evidence about their remaining hand.

- **Represent future potential.** On earlier streets Heyo999 clustered distributions of strength over runouts using earth mover’s distance. A draw and a made hand with similar average equity can have very different futures. For discards they compared all six ways to pair up the three legal choices so each learned action index kept a consistent meaning. On the river, with no cards to come, they used equity against eight categories. See [the features](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbots.md#L98-L145).
- **Separate training from deployment.** The team reports variance-reduced Monte Carlo CFR+, 128 training threads and roughly three trillion simulated hands. They tested snapshots against earlier policies, replayed logs, introduced small training mistakes to reach rare branches, then pruned small probabilities and quantized to eight bits for play. Their [engineering notes](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbots.md#L147-L187) describe sampled trajectories. Full-tree Riffle visits every configured branch, though a zero opponent reach can still give zero counterfactual weight.
- **Check how ranges arrived.** A stronger internal river re-solver performed worse against the field. Zhang attributes this to inaccurate ranges inherited from earlier play and reports server timeouts. The [postmortem](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbots.md#L189-L208) also separates maximizing chips from winning a finite match. Riffle should compare both policies on identical starting ranges and then stress those ranges separately. A low gap within a downstream solve cannot validate the upstream assumptions.

## What the other implementations actually do

| Evidence | Mechanism | Implication for Riffle |
| --- | --- | --- |
| [Noam Brown’s account of 2014 and 2015](https://sequoiacap.com/podcast/openai%E2%80%99s-noam-brown-why-game-theory-didn%E2%80%99t-lead-to-general-intelligence-%28live-at-no-limit-finals%29) | Brown recalls consecutive wins and discusses CFR self-play. His separate advice about exploiting a multiplayer field concerns a later event. | Keep chip EV, worst-case EV and tournament score separate. |
| [Kundan Chintamaneni’s 2017 win claim](https://github.com/Fro116/Pokerbots/tree/dca4164f64aedc99954c1122bd651829a1cdcaef) and [Discard Hold’em report, §2](https://github.com/Fro116/Pokerbots/blob/dca4164f64aedc99954c1122bd651829a1cdcaef/report.pdf) | Eight opponent segments, 100 clusters per postflop street, limited betting and imperfect recall. For some off-tree actions, the [Java player](https://github.com/Fro116/Pokerbots/blob/dca4164f64aedc99954c1122bd651829a1cdcaef/player/javabot_1/src/pokerbots/player/Player.java#L303-L345) maps a pot fraction x between a and b to the lower size with probability (b−x)(1+a)/((b−a)(1+x)), subject to overrides. | This interpolates in x/(1+x), the break-even fold frequency for a zero-equity bluff. It cannot recreate a new response range. Use [exact added wagers](offTree.md) to price the approximation. |
| [William Yue’s account of Pineapple’s 2024 and 2025 wins](https://github.com/willwin4sure/willwin4sure/blob/1567f009c08426db920298265f36626b3bd51666/README.md) and [2025 implementation summary](https://www.linkedin.com/in/willyue) | Yue reports parallel C++ CFR and card abstractions. The linked training repository was unavailable for inspection. The [2025 engine](https://github.com/mitpokerbots/engine-2025/blob/6e4d119ba8ab6d5ea8462051f17ba536f68c3e14/engine.py#L62-L116) adjusts payoffs for bounty ranks. | Reusing a Hold’em terminal payoff would solve the wrong objective. No Pineapple throughput estimate is inferred. |
| [GTO Wizard AI’s 2024 sponsor entry](https://github.com/gtowizard-ai/mitpoker-2024/tree/9b7a1dd5440a662da0135a937da4a9c07f7dee57) | Auction Hold’em adds a bid for a third hole card. The [CFR tree](https://github.com/gtowizard-ai/mitpoker-2024/blob/9b7a1dd5440a662da0135a937da4a9c07f7dee57/csrc/src/cfr.cpp#L17-L79) admits one raise size at the root, including a forced observed size. A [clock model](https://github.com/gtowizard-ai/mitpoker-2024/blob/9b7a1dd5440a662da0135a937da4a9c07f7dee57/csrc/src/time_manager.h#L10-L43) projects remaining actions by street. | Reuse [cached hand order and blocker sums](https://github.com/gtowizard-ai/mitpoker-2024/blob/9b7a1dd5440a662da0135a937da4a9c07f7dee57/csrc/src/equity.cpp#L295-L354). Their early showdown estimate with draw adjustments omits future betting. Timing it against a full flop tree would reward skipped work. |
| [Lam, Ganbold and Thach, 2026](https://github.com/jlam901/pokerbots-1-2026) | The team reports a top-quarter finish. Its [competition code](https://github.com/jlam901/pokerbots-1-2026/blob/7007d7b9e9533eb8373cb69be1a82bdf6d3cf4fd/python_skeleton/player.py#L615-L645) adds the current wager to history before computing percentiles. Its CFR+ project came later. | With ten observations the indexed 90th percentile is the maximum, so the strict greater-than test cannot fire. Estimate thresholds on prior observations, then score the next action. |
| [Spongebot’s weekly win](https://www.linkedin.com/posts/bianca-rosini-891351343_excited-to-share-that-the-submission-by-me-activity-7416620870313500672-qbvI) | The 2026 standings image linked above lists Spongebot tenth. | Pin the evaluation field and the competition stage when comparing results. |

## A controlled test of the head-to-head reversal

For policy A against B, the seat-swapped edge is half the difference between OOP’s EV playing A against B and OOP’s EV playing B against A. Exploitability is half the starting pot minus half the sum of A’s two seat EV floors against best responses. Changing the opponent from B to a best response changes the question.

We trained each source once with 500 iterations of adaptive WebAssembly DCFR. [Arena](arena.ts) integrated all compatible weighted deals without private-card leakage. Below are arithmetic means across twelve **validation** boards, in chips per deal for a 100-chip pot. Every candidate came from the same solved policy. The [ranges](../../scripts/panel.mjs) are stylized BB vs BTN, three-bet and BB vs CO ranges, four boards each.

| Policy | Edge against source | Exploitability | Boards beating source |
| --- | ---: | ---: | ---: |
| Unchanged source | 0 | 0.010591 | 0 |
| Remove only moves that quantize to zero, preserve remaining ratios | +0.000265 | 0.011613 | 12 |
| Round to 255 probability units per row | +0.000214 | 0.012708 | 12 |

Dropping rare moves alone reproduced the gain. Rounding the surviving frequencies slightly reduced it. The effect is tiny. This isolates one way a lower-gap policy loses head-to-head. It cannot identify the cause of another solver’s edge without testing that solver.

## How small can we make it?

The [experiment](../../scripts/mit11-buckets.mjs) clusters each seat’s private hands with weighted k-means, comparing three representations at equal group counts.

1. **Scalar** uses showdown equity against the whole opposing range.
2. **Vector** measures equity separately against TT+ pairs, smaller pairs and six nonpair categories formed by crossing suitedness with ace, non-ace broadway and other holdings. We chose these segments independently. A fully blocked segment uses whole-range equity.
3. **Sequence** records the probability of each own action multiplied by the probability of the player’s prior actions on that line. It excludes opponent action probabilities so a rare opponent deviation can still matter.

Each hand’s initial mass is its range weight times compatible opposing mass. Within each group, sum the action sequences weighted by that mass, then normalize per decision. Convert each row to 255 integer units by flooring and assigning leftover units to the largest fractional parts. Decode before evaluation. A pass requires **both seats** to retain 99% of their individual source EV against the source opponent and 99% of their individual source floor against a fresh best response.

| Groups per seat | Scalar gap | Vector gap | Sequence gap | Passing boards, scalar / vector / sequence |
| ---: | ---: | ---: | ---: | ---: |
| 16 | 0.5908 | 0.6231 | 0.8520 | 2 / 1 / 2 |
| 32 | 0.3139 | 0.3276 | 0.1836 | 8 / 8 / 11 |
| 64 | 0.1618 | 0.1228 | 0.0474 | 11 / 12 / 12 |

The eight-category representation beat scalar equity on eight of twelve pilot boards at 32 groups, then only four of twelve validation boards. Its advantage did not replicate at that budget. Sequence grouping performed well at 64 groups and poorly at 16.

**Choose separately for each seat.** Try 16, 32 and 64 groups in order. Among methods that pass at the first feasible size, keep the highest floor. If none qualifies, keep the original seat. We added 64 after one pilot seat failed at 32, then froze the ladder for the second board seed. Replay the two selected seats and recheck both floors and both EVs.

| Panel | Seats using 16 / 32 / 64 / original | Dense f64 bytes | Dense byte policy | Selected bytes | Mean gap |
| --- | ---: | ---: | ---: | ---: | ---: |
| Pilot 173937 | 13 / 10 / 1 / 0 | 1,145,632 | 143,204 | 18,522 | 0.2625 |
| Validation 8173938 | 15 / 8 / 1 / 0 | 1,134,056 | 141,757 | 17,838 | 0.2620 |

Validation policy tables were **63.6× smaller** than dense doubles and **7.95× smaller** than dense bytes. The largest loss was 0.4762% against the source and 0.9051% in the floor. The average gap still rose from 0.0106 to 0.2620 chips. Retaining 99% of EV can permit a large relative increase in exploitability.

Counts include one byte per hand for group membership and one byte per action per group. They exclude the common game tree, card ordering, ranges, file headers and runtime objects. This study measures post-solve table payloads. It establishes neither a minimum grouping nor faster training. The second panel tests new boards within the same range templates.

Run from the repository root with Node 24 and dependencies installed. The [saved records](mit11-buckets.ndjson) include every tested method. The 64-group rows also contain the assembled selections.

```sh
node --import tsx scripts/mit11-buckets.mjs > /tmp/mit11-buckets.ndjson
```
