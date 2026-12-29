# Against the published 2017 MIT Pokerbots winner

**On the largest independent test, Riffle won 6,823 chips in 180,000 hands (+1.895 bb/100).** Riffle's initial Discard Hold'em policy finished 3,474 chips behind over 24,000 hands. An adjusted version finished 18 chips behind on a new 20,000-hand panel and improved by 1,628 chips relative to its matched control. The uncertainty includes zero. These experiments concern the 2017 competition variant. They do not measure Hold'em solver exploitability or compare solving speeds.

## Opponent identity

Kundan Chintamaneni's [repository](https://github.com/Fro116/Pokerbots/tree/dca4164f64aedc99954c1122bd651829a1cdcaef) identifies the published implementation as the 2017 tournament winner. The [February 2017 technical report](https://github.com/Fro116/Pokerbots/blob/dca4164f64aedc99954c1122bd651829a1cdcaef/report.pdf) describes the same game, CFR training, hand buckets, discard decisions and action translation. This attribution comes from the author. We could not independently confirm a finals leaderboard or an identical finals binary.

We ran that author's **unmodified Player.java and Card.java with all six tables the player reads**, including strategy weights and the precomputed flop and turn data. Three competitors' archived copies of the game engine had the same SHA-256 digest. [Sources, checksums and reproduction commands](../../competition/winners/classic/README.md) are available.

## Independent test of the frozen adjustment

The adjusted policy's 95% bootstrap interval across paired seeds was [−4.456, +8.296] bb/100. The data remain consistent with either side having an advantage.

The [full results](champions14classic-panel.ndjson) cover the 90 new seed pairs 17201–17290 with no further tuning. Riffle finished 95–0–85 by game and 48–0–42 by seat pair (wins, ties, losses). The archived opponent reported 576 missing keys and 1,597 fallback messages. Both players submitted zero illegal actions. This panel measures the adjusted policy against the archived bot. Only the smaller paired holdout measures its improvement against the original policy.

## Matched results

| Riffle policy | Seeds | Hands | Legs W–L | Pairs W–L | Chips | bb/100 | 95% bootstrap |
|---|---|---:|---:|---:|---:|---:|---:|
| [Initial](champions14classic.ndjson) | 17001–17012 | 24,000 | 11–13 | 5–7 | −3,474 | −7.24 | [−24.98, +8.01] |
| [Control](champions14classic-control.ndjson) | 17101–17110 | 20,000 | 9–11 | 4–6 | −1,646 | −4.115 | [−25.268, +17.223] |
| [Adjusted](champions14classic-adjusted.ndjson) | 17101–17110 | 20,000 | 11–9 | 5–5 | −18 | −0.045 | [−16.178, +16.300] |
| Adjusted minus control | 17101–17110 | 20,000 | 14–6 | 7–3 | +1,628 | +4.070 | [−5.945, +13.695] |

Each game is 1,000 hands. Two games share a deck sequence with reversed player order. One big blind is two chips. The last row compares policies on the **same** new seed pairs. We resampled entire seat pairs together 20,000 times with replacement, using Python's random seed 2017 and the 2.5th and 97.5th percentiles. Ten or twelve independent pairs give limited precision. The two holdout policies use the same deals, so their games cannot be pooled as independent evidence.

## Where chips leaked

The initial review flagged losses from **calling large first bets on the river**. Calling closes the action. A fold would lose exactly the chips already committed. Subtracting that fold payoff from what actually happened gives a direct comparison for each historical call.

| Initial sample | Calls | Call minus fold, chips |
|---|---:|---:|
| Facing a bet, at least 45 more chips | 60 | −3,477 |
| Facing a raise, at least 45 more chips | 119 | −151 |
| Facing a bet, below 45 chips | 436 | +917 |
| Facing a raise, below 45 chips | 148 | +2,636 |

The 45-chip cut was already in the original calling threshold. The diagnosis is exploratory. Folding every large river call on these exact hands would have saved 3,628 chips if everything else stayed fixed. Different play can change opponent behavior, later decisions and random draws. This arithmetic alone cannot establish how a new policy performs.

The original range model weighted a bet by the price relative to the pot, capped its pressure and added a fixed six-point equity buffer on expensive calls. This can treat a large payment into an already large pot like a routine bet. We tested one change. Above a cost of 20 chips on the river, increase the weight of strong opposing hands by adding `log(cost / 20)` to the pressure term. This affects the equity estimate used for raising as well as calling. The baseline and variant were frozen before running seeds 17101–17110.

**The losses did not repeat in the same way.** The unchanged control's 144 large calls made 1,916 chips against folding on the new panel. The adjusted version made 76 large calls for 3,998 chips over folding. These are different sets of hands. The matched game scores measure the full policy change. The smaller call count alone cannot explain that result, and the evidence does not justify always folding expensive river bets.

A [comparison of the first differing actions](champions14classic-paths.csv) explains where the 1,628-chip improvement came from. Both runs made identical decisions on 18,832 of 20,000 deals. On 105 deals, the first change was a river call becoming a fold. These were the exact same hands facing the same action, and the folds saved 2,562 chips. Other hands where Riffle changed first contributed +136. On 763 hands the opponent's first differing action accounted for −1,070 in final outcomes. Both policies carry state and random streams across hands, so previous differences affect later play. This breakdown describes the sample and carries the same uncertainty as the paired comparison.

See the [initial](champions14classic-river.csv), [control](champions14classic-control-river.csv) and [adjusted](champions14classic-adjusted-river.csv) per-game call records. Each row also reconstructs the full game score using Riffle's packet stream. All 24 initial games reproduced byte for byte with logging enabled.

## Protocol and limits

- The archived engine deals two private cards and offers an optional one-card replacement on the flop and turn. The engine's turn discard takes precedence over a conflicting river reference in the report's introduction. Starting stack is 200 chips with blinds 1/2, reset each hand.
- The engine's Table and action parser settle the hands. Both policies receive only perspective-specific packets via an in-memory transport. A fresh JVM starts each game. Socket timing enforcement is off. The harness checks the remaining 60-second game clocks and waits at most five seconds per peer reply. This is an offline experiment, with our own seeds and match lengths.
- Decks come from Java Collections.shuffle with the game seed. Each leg records a digest of the ordered 15-card sequences. Independent player streams use the deck seed XOR 1717333831 for Riffle and XOR 282812347 for the opponent. A local wrapper seeds the latter's Math.random calls.
- We replaced the original BridJ/native pbots_calc dependency with exact river enumeration using the engine evaluator. It expands all compatible holdings in each of the player's eight explicit ranges, removes blockers and discarded cards, and splits ties. The [archived native implementation](https://github.com/mitpokerbots/pbots_calc/blob/master/src/pbots_calc.c#L767-L813) uses exhaustive evaluation when its estimated outcome count fits within the requested iteration count. Complete boards with one explicit holding and a two-card opposing range fall well below the player's million-iteration limit. Local tests cover blockers, ties, hand classes and outright wins. We did not verify byte-for-byte equivalence to the original native library.
- Riffle is a Java adaptation of the competition player's paired discard rollouts, public draw observations and aggression-weighted hand percentiles. Each discard compares keeping and either one-card replacement over 1,536 shared trials. Betting uses a preflop heuristic, sampled runouts on earlier streets and complete holding enumeration on the river. Neither agent locks up a lead by folding out the match.
- Across initial, control and adjusted samples, the opponent's own fallback diagnostics recorded 89/57/57 missing lookup keys and 207/187/186 fallback messages respectively. These counts can overlap. We preserved the player's own recovery behavior. The engine legality checks flagged zero actions on either side. Every hand settled to zero sum.
