# Riffle against public Pokerbots agents

**Riffle won 60 of 60 matches against the three official references and 16 of 20 against a public 2026 team entry. It won 12 of 16 against an independent CFR+ agent, with no clear chip advantage when both sides kept playing.** Each match lasted 1,000 hands. The hardest comparison is the independent agent. The three reference bots share a relatively simple betting scheme.

[Run the agent](../../competition/README.md) · [Inspect the match records](pokerbots13.ndjson) · [Check the selected replays](pokerbots13-breakdown.ndjson)

The [organizers](https://pokerbots.org/) plan to reveal the 2027 variant in January. As of December 29, 2026, this evaluation targets the public [2026 engine](https://github.com/mitpokerbots/engine-2026/tree/69f0ff1f995046e32279660fdd5bc0aab5cbeea1). It exercises a separate competition policy. Three private cards, two public discards, six board cards and a finite bankroll race change the problem substantially from the two-card Hold’em subgames solved by Riffle’s main library. These are local tests. Neither the 2026 winner nor a commercial solver was an opponent.

## Two objectives on the same deals

The first result column uses the tournament policy. Once Riffle can fold every remaining hand and still win strictly, it does so. To expose chip performance, the second run removes this one feature from Riffle. The opponents keep their own strategies in every run. In particular, the public team’s policy can still lock a lead. W/D/L counts wins, draws and losses. The last column reports Riffle’s net big blinds per 100 hands in the second run with a descriptive 95% paired bootstrap interval.

| Opponent | Tournament W/D/L | Without Riffle lock W/D/L | Without lock, bb/100 |
|---|---:|---:|---:|
| [MIT 1, lowest toss](https://github.com/mitpokerbots/reference-1-2026) | 20/0/0 | 20/0/0 | +2,837.7 [2,741.2, 2,936.5] |
| [MIT 2, high cards](https://github.com/mitpokerbots/reference-2-2026) | 20/0/0 | 20/0/0 | +2,537.5 [2,482.3, 2,600.4] |
| [MIT 3, Monte Carlo toss](https://github.com/mitpokerbots/reference-3-2026) | 20/0/0 | 20/0/0 | +2,390.9 [2,312.2, 2,472.0] |
| [Lam, Ganbold and Thach, Agent-1.2](https://github.com/jlam901/pokerbots-1-2026/tree/7007d7b9e9533eb8373cb69be1a82bdf6d3cf4fd/python_skeleton) | 16/0/4 | 16/0/4 | +318.1 [248.0, 397.0] |
| [Independent CFR+ and opponent model](https://github.com/divathapa10-hash/toss-or-holdem-pokerbot/tree/5ea8007db1c546ad9cb4205b8f2881e447df6937) | 12/0/4 | 9/0/7 | +1.3 [−30.3, 26.9] |

The extremely high rates against reference players reflect their willingness to put chips in with weak holdings, even against large wagers. Against Agent-1.2 the tournament policy won the same number of matches while earning just 1.9 bb/100. A locked player deliberately gives up blinds. Lead protection can be good for wins while suppressing chip returns.

[Lam, Ganbold and Thach](https://github.com/jlam901/pokerbots-1-2026/blob/514cb3e3b9969c5c038c3f29789eb53822625d4f/README.md) describe a top-quarter finish. We used their final Agent-1.2 player and its three preflop charts. The [independent comparison](https://github.com/divathapa10-hash/toss-or-holdem-pokerbot/blob/5ea8007db1c546ad9cb4205b8f2881e447df6937/README.md) is a public project outside the competition. It samples from CFR+ tables keyed by betting history, strength and stack-to-pot ratio, then adapts. Riffle directly estimates showdown share and sizes value bets with thresholds. It lacks comparable mixed bluffs and checks with premium hands. A strong opponent can learn from that predictable betting pattern. These matches do not isolate the effect of that vulnerability.

## What helped against the public team

In paired repeats against Agent-1.2, Riffle kept its lock disabled. Each row changes one part of the player. Differences below compare full chips mode to that control on identical seeds.

| Control | W/D/L | Control bb/100 | Full minus control, bb/100 |
|---|---:|---:|---:|
| Discard the lowest card | 15/0/5 | +293.9 | +24.2 [−56.8, 99.9] |
| Uniform range and no loose-opponent sizing | 9/0/11 | +142.2 | +175.9 [125.4, 230.5] |

Range evidence and adaptive sizing together were the clearest source of gain here. The estimated gain from discard search alone was smaller and the interval includes losses. The uniform control removes both the range likelihoods and the loose-opponent sizing response. It cannot identify the contribution of either feature alone.

## A closer look at losses

Riffle earned 417 chips over 16,000 hands against the independent agent with the lock off. Starting in the small blind lost 2,685 chips in aggregate and starting in the big blind won 3,102. Positions alternate every hand within each match. This is why both seats matter. In match mode, locking gained three wins but the average payoff fell to −15.1 bb/100. Losing matches can still cost thousands of chips while wins often retain just a small lead after folding out.

I replayed two chip-mode deal sequences after observing the results, choosing 2603 because Riffle lost both seats against the independent agent, then comparing it with the next sequence. The [replay check](pokerbots13-breakdown.ndjson) matches original scores, action counts and deal digests. Each row below counts hands where a river call first took Riffle’s total investment to at least half of the 400-chip starting stack. The fold column is the loss from surrendering the chips already committed in each of those same spots.

| Opponent | Deal seed | Calls | Actual net chips | If folded | Call minus fold |
|---|---:|---:|---:|---:|---:|
| Agent-1.2 | 2603 | 12 | −1,003 | −1,660 | +657 |
| Agent-1.2 | 2604 | 3 | −792 | −456 | −336 |
| Independent CFR+ | 2603 | 22 | −4,800 | −1,903 | −2,897 |
| Independent CFR+ | 2604 | 12 | −800 | −925 | +125 |

On 2603, those 22 calls cost 2,897 chips relative to folding against the independent bot. The full pair lost 3,703 chips. The sign reversed on 2604. This comparison keeps each decision point fixed and does not model how changing earlier actions would change subsequent play. The selected replays contribute no new independent evidence.

## Follow-up on expensive river calls

After the replay audit, we tested a single change on [eight fresh duplicate pairs](pokerbots13-guard.ndjson) against the independent CFR+ opponent. Both arms played for chips. The experiment added 32,000 hands, separate from the original evaluation. The opponent was known and the deal seeds 2711–2718 were new.

The extra rule leaves raising decisions untouched. When a river call costs at least 60 chips and puts at least 200 of the initial 400 chips at risk in total, the player allows for missing strong hands in its range estimate. Let **q** be call cost divided by the pot after calling. Let **s** rise linearly from 0 to 1 as the opponent’s estimated average equity at aggressive showdowns rises from 52% to 64%, clamped at both ends. The player discounts estimated equity by a fraction equal to the smaller of 33% and 0.75 × q × s, then folds if the discounted equity falls below q. This is a heuristic stress test. Showdown selection bias and other opponents’ bluffing frequencies can change the outcome.

The optional `guard` policy gained **18.8 bb/100** versus frozen chips mode, with a 95% paired bootstrap interval of **+2.3 to +33.0**. Seven of eight seed pairs improved. On these deals the original policy went 10–6 and earned 31.1 bb/100. The adjustment went 12–4 and earned 49.9 bb/100. River calls that first committed half the stack fell from 118 to 82. Across those calls, realized losses relative to folding were 4,496 chips and 5 chips respectively. The two strategies reach different hands, so this accounting does not isolate a causal contribution to the net gain. With just eight seeds against one opponent, the adjustment is opt-in. The main comparison above retains the original policy.

```sh
python3 competition/report.py research/solver/pokerbots13-guard.ndjson
```

## Lessons from prior winners

- [David Zhang’s 2026 Heyo999 account](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbots.md#L98-L208) emphasizes future potential, joint discard decisions, plausible incoming ranges and the difference between chip value and match wins. Riffle estimates the three discard outcomes on shared random deals and conditions its range on the public card’s owner. A discarded card is still available to its original owner. If the opposing response is fixed, giving that card to the opponent is what changes the showdown. For example, with Ac 7s 8s on 6s 5s the discard test releases the ace and keeps both spades private.
- [Kundan Chintamaneni’s 2017 winning entry](https://github.com/Fro116/Pokerbots/tree/dca4164f64aedc99954c1122bd651829a1cdcaef) addressed unseen sizes with a [probabilistic translation](https://github.com/Fro116/Pokerbots/blob/dca4164f64aedc99954c1122bd651829a1cdcaef/player/javabot_1/src/pokerbots/player/Player.java#L303-L345). Its interpolation corresponds to the break-even bluff fold rate x/(1+x) for a wager of x pots. Riffle uses that continuous quantity as evidence about the aggressor’s hand, separate from the pot odds on a call. It plays the actual legal amounts.

The implementation uses original C++ and Python code. It does not reproduce either winner’s training run. [Earlier research](mit11.md) covers the source reports and Riffle’s separate river compression study.

## Reproduction and limits

[The harness](../../competition/match.py) runs the upstream Python engine and runner locally, using Unix socket pairs and separate seeded bot processes. It checks each raw response for an illegal-action fallback and verifies zero-sum payoffs. The [manifest](../../competition/pins.json) pins the engine, bots, chart files and strategy tables. The original [clock and game settings](https://github.com/mitpokerbots/engine-2026/blob/69f0ff1f995046e32279660fdd5bc0aab5cbeea1/config.py) apply. All 232 main matches completed with 854,104 audited Riffle actions, excluding end-of-hand acknowledgements. Riffle’s largest observed charge was 2.97 seconds out of 60. Times include local scheduling and protocol I/O. This host used Python 3.12.16, g++ 14.2, pkrbot 1.0.4 and shared AMD EPYC 9V74 CPUs.

The 232,000 hands include both objectives, controls and seat swaps. The main comparison used only **ten independent deck seeds**. For each seed, both starting seats faced the same deal sequence. We froze the player before seeds 2601–2610, using 2601–2608 for the slower independent opponent. The opponents were known during development. Match-level win counts and repeated modes are correlated. For chips, sum the two 1,000-hand results and divide by 40 to obtain bb/100 at two chips per big blind. The [report](../../competition/report.py) resamples whole seed pairs 10,000 times. Small samples and a narrow opponent panel limit generalization. These benchmarks use simulated deals and evidence collected within each match. They require no private hand histories.

```sh
python3 competition/report.py research/solver/pokerbots13.ndjson --replay research/solver/pokerbots13-breakdown.ndjson
```
