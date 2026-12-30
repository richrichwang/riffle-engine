# Predicting a public discard in Toss or Hold’em

Riffle's first discarder used to assume that the other player would expose a random card or their lowest one. This gave the other player the **same choice probabilities whichever card Riffle showed**. The 2026 rules let the second player see that card before choosing. That changes which card makes a pair, threatens a flush or connects a straight.

[Training code](train_reply.cpp) · [Fitted model and validation](reply.txt) · [Implementation](../equity.cpp) · [Unit tests](../test_player.py) · [Match data](reply.ndjson) · [Verifier](verify_reply.py)

## What the new player does

For each sampled opposing triplet and runout, the player evaluates all three possible first discards against all three possible replies. Let q(j | i) be the estimated probability of reply j after seeing first discard i. The score for i is the sum over j of q(j | i) times Riffle’s showdown share on that pair of actions. The player averages over the same hidden samples for all candidates. Future cards and the first player's two retained cards enter showdown scoring only. They never enter the second player's choice model.

After the reply is observed, the same conditional model weights each possible pair of hidden cards by how likely the opponent was to reveal that particular card. This affects later betting. The response model applies when Riffle discards first. When Riffle discards second it already knows the other player's choice and continues to estimate its three alternatives directly.

The classifier has 36 coefficients shared across the three options, 288 bytes of doubles excluding code. Features include rank, duplication, suit counts and straight windows. It treats the first public discard separately from the two random board cards. We trained for 12 passes over 64,000 synthetic six-card observations with 768 simulated continuations each. The label is the highest estimated showdown share against an assumed first player who discards a minimum rank 60% of the time and uniformly otherwise. The simulation reweights the two hidden cards using this prior. These are synthetic labels from a fixed model, with no betting after the discard. They measure neither optimal strategy in the full game nor a real opponent's accuracy.

On 6,000 new observations we estimated each target using 4,096 trials. Agreement gives credit for tied best values. Estimated cost is the difference from the best sampled action as a percentage of the showdown pot. Maximizing noisy estimates biases that reference upward.

| Decision rule | Agrees with sampled best | Mean estimated cost, percentage points |
|---|---:|---:|
| Always lowest rank | 64.70% | 2.802 |
| Largest learned score | 84.85% | 0.345 |
| Uniform choice | — | 7.435 |
| Learned probabilities | — | 0.820 |
| 70% learned probabilities plus 30% prior at a 60% lowest rate | — | 1.969 |

We use the last rule as an opponent model to retain probability on unexpected choices. The lowest-card rate in live matches is estimated from revealed hands. The 70% weight is a design choice. The classifier's most likely move is a diagnostic only. We have no evidence 70% is optimal. The model and subsequent betting update changed together, so the match test does not isolate the contribution of each.

## Paired matches

The first panel compares Riffle's original competition policy with the response model on fresh seeds 21301–21308, swapping initial seats. The second uses 21401–21408 and disables Riffle's lead protection. Both use the [same official MIT engine, source revisions and public opponents](README.md). The runner reverses policy order on even seeds. Each opponent, seat and mode shares a seed's 1,000 deals. We report 95% descriptive intervals for paired differences by resampling whole seeds 10,000 times. One big blind is two chips.

| Opponent | Lead protection | Original wins | Reply wins | Original bb/100 | Reply bb/100 | Paired change [95% interval] |
|---|---|---:|---:|---:|---:|---:|
| Agent-1.2 | On | 15/16 | 16/16 | +4.0 | +2.5 | −1.5 [−4.4, +1.4] |
| Independent CFR+ | On | 13/16 | 14/16 | −1.0 | +2.8 | +3.8 [−14.6, +22.0] |
| Agent-1.2 | Off | 15/16 | 15/16 | +359.0 | +397.5 | +38.5 [−13.1, +89.3] |
| Independent CFR+ | Off | 10/16 | 12/16 | +13.6 | +70.1 | +56.5 [+23.2, +90.4] |

With lead protection on, 28 paired legs retained the same win indicator, three became wins and one became a loss. The two extra wins are weak evidence. The agent's peak measured RSS was 20.4 MiB and the maximum charge for Riffle was 5.213 seconds in the initial 128 matches. Only eight independent seeds per objective contributed to this comparison. These tests do not include the champion.

## The large chip gain failed to repeat

After seeing +56.5 bb/100 we selected the same CFR+ opponent for a [second test](repeat.ndjson). We kept the bot source and coefficients unchanged and ran 16 fresh seeds, 21501–21516. All 64 matches were played without Riffle's lead protection. This panel tests a selected hypothesis on new deals against a known opponent. It does not test unseen opponents.

| CFR+ chip test | Independent seeds | Original | Reply | Difference in bb/100 [95% interval] |
|---|---:|---:|---:|---:|
| First panel | 8 | +13.6 | +70.1 | +56.5 [+23.2, +90.4] |
| Repeat | 16 | +62.5 | +43.0 | −19.5 [−46.2, +10.0] |
| Pooled, descriptive | 24 | +46.2 | +52.1 | +5.9 [−20.0, +32.9] |

The original won 34 of 48 in the combined chip panel and the new policy won 33. On the repeat, the difference in earnings was −12,457 chips. Grouping hands by Riffle's first action that committed at least 200 chips, the change on river raises was −6,368 and on turn raises −3,914, while the change on river calls was +3,814. By contrast, in the initial panel river raises gained 2,790 and turn raises gained 1,851. These groups describe where chips moved. The two policies reached different groups of hands. They cannot identify a causal error in a particular bet.

The clock checks cover all 192 matches. Neither the CFR+ opponent nor Riffle entered their reduced-sampling clock bands. The model's predictive test has an artificial target. Actual opponents could value betting opportunities, future bluffs or information concealment differently. Estimating a player's likelihood of discarding well and optimizing Riffle's betting policy jointly remain open problems. **Keep this mode optional.**

## Reproduce

Use the [competition setup](../README.md) for opponents 4 and 5. The training binary requires C++17 and no opponent sources. The trainer verifies the embedded weights against its fitted coefficients. The recorded version used GCC 14.2 on Linux. The archive verifiers use Python 3 and no external dependencies.

```sh
work=$(mktemp -d)
g++ -std=c++17 -O3 -ffp-contract=off competition/price21/train_reply.cpp -o "$work/train"
"$work/train"
python3 competition/price21/verify_reply.py
python3 competition/price21/verify_reply.py competition/price21/repeat.ndjson --repeat
for i in $(seq 0 7); do
  tournament="match reply"
  chips="chips reply-chips"
  if [ $((i % 2)) -eq 1 ]; then tournament="reply match"; chips="reply-chips chips"; fi
  python3 competition/match.py "$cache" --ids 4 5 --modes $tournament --seed $((21301+i)) --pairs 1 --breakdown --metrics >> "$work/reply.ndjson"
  python3 competition/match.py "$cache" --ids 4 5 --modes $chips --seed $((21401+i)) --pairs 1 --breakdown --metrics >> "$work/reply.ndjson"
  python3 competition/match.py "$cache" --ids 5 --modes $chips --seed $((21501+2*i)) --pairs 2 --breakdown --metrics >> "$work/repeat.ndjson"
done
python3 competition/price21/verify_reply.py "$work/reply.ndjson"
python3 competition/price21/verify_reply.py "$work/repeat.ndjson" --repeat
```

The original matches ran each value of i on a separate CPU, in three separate panels. The source hashes for the final check were `524310a3e0ae715f66e49d4ad974d0c5f99594754f9737f13af091743442d1f0` for player.py and `0a186c8435acc183de0823a5103a9678786e7aecb3e81d5e55a86523ae7d45f1` for equity.cpp.
