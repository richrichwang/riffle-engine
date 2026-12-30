# Opponent range inference and match utility in Toss or Hold’em

**The full betting line improved the probability assigned to disclosed opponent cards. Match results were too close to distinguish the policies.** All three additions are opt-in. The original `match` policy remains the default.

[Raw matches](matches.ndjson) · [Verify and summarize](verify.py) · [Source revisions](../pins.json) · [Bot implementation](../player.py)

## What changed at the table

The [MIT 2026 engine](https://github.com/mitpokerbots/engine-2026/tree/69f0ff1f995046e32279660fdd5bc0aab5cbeea1) replayed four new 1,000-hand deal sequences per policy against each of two published agents, swapping initial seats. This produced 80 matches and 80,000 hands across only **four independent seeds**. All modes protect a mathematically won lead. The policy changes how often the player stops taking risks, so high total chip earnings are not required for a high win rate.

| Policy | Agent-1.2 wins | Independent CFR+ wins | Agent-1.2 bb/100 | CFR+ bb/100 | Largest Riffle clock charge |
|---|---:|---:|---:|---:|---:|
| Original match | 8/8 | 7/8 | +5.0 | +9.1 | 3.53 s |
| Reply model | 8/8 | 6/8 | +5.3 | −7.0 | 2.95 s |
| Full line | 8/8 | 8/8 | +2.8 | +13.9 | 3.37 s |
| Full line with match utility | 8/8 | 8/8 | +2.5 | +12.6 | 5.42 s |
| Blended range with match utility | 8/8 | 8/8 | +5.1 | +8.2 | 6.04 s |

The largest Riffle process peak was 21.32 MiB. The new policies all tied in wins, and each paired bootstrap interval for the change in chip rate against the original includes zero. The match-utility rule changed 13 of 1,427 tested calls or folds in `horizon` mode. Its isolated effect on wins is unresolved. The two opponents are Agent-1.2 and a public independent CFR+ project. Neither is the MIT champion.

### Checking the range forecast separately from match wins

The first two rows below score the complete betting line against the public discard prior on the same actual revealed pairs, using the `line` player. The last two use the `blend` player. Lower negative log probability is better. Only the terminal public betting transcript and earlier hands inform each prediction. The metric describes hands that reached showdown. It cannot correct the selection bias of cards that were never exposed.

| Policy | Opponent | Observed betting actions | Revealed pairs | Discard prior, bits/pair | Full line, bits/pair | Mixture, bits/pair |
|---|---|---:|---:|---:|---:|---:|
| line | Agent-1.2 | 9,149 | 578 | 9.5951 | 9.4630 | — |
| line | Independent CFR+ | 14,070 | 981 | 9.6641 | 9.0532 | — |
| blend | Agent-1.2 | 8,435 | 520 | 9.5932 | 9.4863 | 9.4676 |
| blend | Independent CFR+ | 14,253 | 987 | 9.6686 | 8.9820 | 8.9901 |

The full line helped more against the CFR+ player. Even on this small panel, some individual matches against Agent-1.2 favored the discard-only model. That suggested testing a sequential blend on the observed deals. The blended rule limits the overhead of choosing the weaker model, at the cost of computing two distributions.

## What the bot knows

The 2026 MIT skeleton gives the bot the public betting transcript, its own private cards, and the board, including both discards in order. A fold ends the hand without revealing the folded cards. The opponent's private cards enter the model only after a showdown. The history extractor uses public stack and commitment changes and the acting player. It skips the matched state the skeleton inserts after a closing call and the protocol checks that accompany discards. The [verifier](verify.py) compares the extracted checks, calls, raises and folds to the independent engine counters on every hand sequence, including folds. A complete match contains many actions and repeated decisions. Those decisions are dependent.

Before both discards finish, all three experimental modes use the [reply player](../price21/reply.md). After both cards are public, every decision reconstructs a distribution over the opponent's two hidden cards. The [native kernel](kernel.cpp) enumerates 1,035 legal pairs on the four-card board, 990 on the five-card board and 946 on the six-card river. The output is a normalized posterior, indexed by the larger card ID times 52 plus the smaller. Future cards are sampled on the earlier streets, with three continuations per pair or one under clock pressure. The river win, tie and loss probabilities are exact for the modeled range up to floating-point rounding.

The `line` player starts from a conditional discard prior and multiplies it by the likelihood of every opposing bet, raise, check and call, including preflop actions. A hero wager enters as context for what the opponent does next. The model uses the pot fraction after matching to distinguish bets below half pot, below pot and at least pot. It also records the current call price, previous check, legal raises and raise count. Public actions are reconstructed in order. Within a street the statistical model compresses the transcript into likelihood factors from these contexts, so two sequences can still produce the same inferred range.

Each possible pair is run back through the earlier streets. Preflop strength uses the two cards plus the opponent's known public discard. Later strength uses the percentile of the current made hand among all pairs legal **on that street**, splitting ties. The percentile uses no future board cards. Five strength buckets trade precision for sample size. Missing draw strength, sparse showdowns and an incorrect discard prior can all bias this estimate.

The [Python model](model.py) separates the marginal fold rate, estimated from all opportunities, from the relative frequencies of each continuing action by strength, estimated from disclosed hands. The latter is a selected sample. A categorical prior contributes 24 pseudo-observations to each revealed context and a fold prior contributes 16 to each faced price context. These are assumptions. Learning occurs once per hand and resets for a new match.

### Limiting overconfidence

The `blend` player gives equal starting probability to two explanations of the opponent's cards. One uses the public discard alone. The other also uses the betting line. At each showdown both score the actual hidden pair **before** updating. The score uses the final public transcript, so it can include the closing call or check. Folded hands supply marginal action counts only.

If the cumulative negative log probabilities of the two experts in bits are A and B, the next weights are proportional to 2⁻ᴬ and 2⁻ᴮ. The product of the blended forecasts on the revealed sequence telescopes to (2⁻ᴬ + 2⁻ᴮ) / 2. Thus the blended cumulative loss cannot exceed min(A,B) + 1 bit per match in exact arithmetic. The verifier recomputes the identity from the archived losses. Both models learn from the same actual observations, and the score is limited to revealed pairs on that trajectory. This guarantee says nothing about chip profits, match wins or missing hands.

### Playing for the end of the match

The `horizon` mode uses line inference and the `blend` mode uses the two-expert posterior. Both evaluate the match result when the baseline would fold or call on the river or when calling would put a player all-in after discards. They retain the other betting and sizing decisions. Given an existing investment of h, opposing investment of v and starting balance b, folding leaves b−h. A call leaves b+v on a win, b on a tie and b−v on a loss. The player compares expected match credit across those outcomes using distinct win, tie and loss probabilities.

With no hands remaining the score is one for leading, one half for a draw and zero for losing. Otherwise we use a zero-drift normal approximation for future gains, with root-mean-square volatility learned from prior net chip changes and a prior equivalent to 32 hands at 20 chips RMS. The score becomes one where folding every remaining blind would secure victory and zero when the opponent can secure victory that way, assuming they take the lock. We also preserve the final-hand [recovery rule](../price21/README.md). The count of changed fold/call decisions excludes any separate last-hand override. The future-chip model approximates match utility. Solving the entire repeated game is outside this experiment.

## Reproduce

The archived verifier needs Python 3 only. To play, first follow the [Linux setup](../README.md) with the pinned MIT engine and opponent cache. The optional modes compile `competition/belief22/kernel.cpp`, which includes the existing evaluator. For standalone use, copy the belief22 directory with the normal bot files, use this source in place of equity.cpp in the build command and set RIFFLE_BOT_MODE to line, horizon or blend. No external weights are required.

```sh
python3 competition/belief22/verify.py
python3 competition/test_player.py "$cache"
work=$(mktemp -d)
python3 competition/match.py "$cache" --ids 4 5 --seed 22101 --pairs 2 --modes match reply line horizon blend --metrics --breakdown > "$work/results.ndjson"
python3 competition/match.py "$cache" --ids 4 5 --seed 22103 --pairs 2 --modes horizon line reply match blend --metrics --breakdown >> "$work/results.ndjson"
python3 competition/belief22/verify.py "$work/results.ndjson"
```

The original pilot first ran the four policies other than blend. The line and horizon legs were replayed after adding posterior scoring and fixing instrumentation that compared empty action tuples without checking their types. All 32 replays matched the original deal digests, chip totals, action counts and half-stack breakdowns. The archive uses the instrumented replays once each. Blend was added afterward on the same deals, so its results are exploratory. Runs used Linux socket pairs on a shared host, generally one process group on CPU 5 and one on CPU 8. Runtime varies with host load. The harness rejects protocol fallbacks and timeouts, and the verifier checks that both agents remained above their clock-driven sampling thresholds.
