# Historical MIT Pokerbots matches

What happens when Riffle plays published tournament bots under the rules they were written for? The clearest result against a claimed champion is a close match. In 180,000 new hands against Fro116’s 2017 player, the adjusted Riffle policy made 6,823 chips. The plausible range of chip outcomes still includes a loss.

These are local matches. The years involve different rules, so Riffle has a separate competition adapter for each one. Each adapter builds on the [2026 competition player](../README.md). The [Hold’em river solver](../../research/solver/river14.md) has a separate evaluation. No result here is an official tournament placement.

| Published opponent | Evidence | Game | Riffle W–L | bb/100 | Paired 95% interval |
|---|---|---|---:|---:|---:|
| [Fro116](../../research/solver/champions14classic.md) | Author reports 2017 championship | Discard Hold’em | 95–85 | +1.90 | −4.46 to +8.30 |
| [Reece Shuttleworth](../../research/solver/champions14middle.md) | Author reports 2023 top-10% cash prize | River of Blood | 39–1 | +12.1 | +9.7 to +14.4 |
| [GTO Wizard AI](../../research/solver/champions14modern.md) | Public 2024 sponsor entry | Auction Hold’em | 19–1 | +3.98 | −7.77 to +11.84 |

The table reports the largest frozen-policy panel for 2017 and the primary match policies for 2023 and 2024. Each match comprises 1,000 hands. We replayed each deck seed from the other starting seat and resampled seed pairs for the intervals. These samples had zero ties. The records are per-match summaries. Do not pool these results or use them as evidence of performance against the commercial GTO Wizard service.

## What changed

- **2017.** The first Riffle adapter lost 3,474 chips across 24,000 hands. A large payment can signal strength even when its fraction of the pot looks routine. We added the absolute call cost to our river range estimate. The revised policy improved by 1,628 chips against the original on the same 20,000 new hands, before the independent run above. Both comparisons have wide intervals. The opponent uses its published Java decision code and six tables. We used a compatible equity calculator, seeded randomness and offline packet transport without socket time enforcement. The exact finals binary is unverified. [Run the experiment](classic/README.md).
- **2023.** Applying our 2026 wager rules directly won 9 of 40 matches. Adjusting postflop play alone gained 32.2 bb/100 on the paired test. The adapter prices the possibility of additional red river cards and responds more cautiously to large bets. Four very long boards in the baseline had discrepant hand rankings. We kept the engine scores. [Run the experiment](../../research/solver/champions14middle.md#reproduce).
- **2024.** A third hole card goes to the high bidder in a second-price auction. Riffle compared the value of both auction outcomes, then protected leads it could preserve by folding. The sponsor's single large victory erased more than half of Riffle’s gains in its 19 wins. The guest retains its own clock-dependent search and randomness. [Run the experiment](../../research/solver/champions14modern.md#reproduce-on-linux).

## Which winners were available?

The [organizers’ results](../../research/solver/champions14modern.md#finding-the-champions) identify heyo999 in 2026 and Pineapple in 2025. We found write-ups and a team member’s claim for 2024, but no runnable championship policy with its required data for these years. The [2020–23 search](../../research/solver/champions14middle.md#who-played) also yielded no verified first-place build. We gave those teams no scores. Fro116 is the sole published player in this suite whose author claims an outright win.

The match drivers retrieve pinned third-party files separately. Inspect them in a disposable environment before running. To audit the saved statistics without executing any third-party player, use the reports above or run these checks from the project root.

```sh
python3 -B competition/winners/classic/check.py
python3 competition/winners/middle/report.py research/solver/champions14middle.ndjson
python3 competition/winners/modern/report.py research/solver/champions14modern.ndjson
```
