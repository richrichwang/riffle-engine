# River of Blood Hold’em against a 2023 prize entrant

The Riffle competition adapter won **39 of 40** duplicate-seat matches against Reece Shuttleworth’s public player. This is an offline result against one identified prize entrant. It says nothing about an overall MIT title or the exploitability of a postflop solver.

## Who played

[Shuttleworth’s portfolio](https://reeceshuttle.me/) reports a top-10% finish and cash prize in 2023 and links his [repository](https://github.com/reeceshuttle/poker-bot). The guest uses all four original strategy modules from [final_bot at 9d4c8b5](https://github.com/reeceshuttle/poker-bot/tree/9d4c8b53c50b6fe9864dc833b608177467103b34/final_bot), with the [official MIT 2023 engine and Python skeleton at a19e315](https://github.com/mitpokerbots/engine-2023/tree/a19e315c58b80d97becae113ac9b0cc70afa9627). The placement is self-reported. No independently verified standings or official submission hash establish the exact tournament build.

For the outright title search, [Jerry Li](https://www.linkedin.com/in/jerry-li-9261aa1b6) reports winning in 2021 and 2022 using Monte Carlo CFR. [Enrique Rivera Ferraiuoli](https://www.linkedin.com/in/enrique-rivera-ferraiuoli-376b91263) reports first place in January 2023. Public author profiles, tournament materials, GitHub repositories and commit searches did not establish an executable championship policy for 2020–23. No match score is assigned to those teams.

Riffle uses a [2023 adapter](../../competition/winners/middle/adapter.py) of its [competition player](../../competition/player.py). Its [C++ lookahead](../../competition/winners/middle/river.cpp) reuses the existing hand evaluator and sampler, checks simultaneous flushes, enumerates legal opponent hands and samples three continuations per holding until a black river. On a final board the weighted showdown calculation enumerates every remaining two-card holding. The wager model uses pressure, observed fold frequency and revealed showdown strength. This is a heuristic competition policy separate from the engine’s CFR solves.

## Results

Each row uses seeds 23001–23020 and both initial seats per seed, with fresh bots and bankrolls each time. Each match lasts 1,000 hands with alternating blinds of 1 and 2, stacks of 400 per hand and a 30-second clock per player. If the fifth card or a later river is red, another betting street follows. The MIT engine handles play and awards every chip. A win means finishing above zero chips.

| Policy | Seeds | W / D / L | bb/100 [95% interval] | Showdowns | Rank mismatches | Max seconds, Riffle / guest |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| match | 20 | 39 / 0 / 1 | +12.1 [+9.7, +14.4] | 827 | 0 | 2.09 / 0.88 |
| chips | 20 | 39 / 0 / 1 | +97.9 [+86.4, +109.7] | 1779 | 0 | 2.92 / 1.05 |
| baseline | 20 | 9 / 0 / 31 | -18.5 [-24.4, -12.0] | 6164 | 4 | 2.41 / 1.23 |
| no-probe | 20 | 40 / 0 / 0 | +11.0 [+8.8, +13.4] | 834 | 0 | 2.17 / 0.95 |
| no-counter | 20 | 39 / 0 / 1 | +12.2 [+9.8, +14.6] | 889 | 0 | 0.83 / 0.46 |
| old-pre | 20 | 39 / 0 / 1 | +13.7 [+10.5, +16.7] | 804 | 0 | 0.75 / 0.38 |

The primary **match** policy check-folds when its lead exceeds every remaining blind. **chips** disables only Riffle’s lock. The guest keeps its own lead and desperation rules in every case, which can inflate the chip result. Treat that row as a sensitivity check.

### What changed

The **baseline** applies the existing 2026 wagering thresholds to the 2023 game. Applying those thresholds directly lost 31 matches. The revised policy weights opposing large raises more strongly, opens many medium hands for two big blinds, demands stronger equity to continue against large bets, and attacks minimum bets. These choices reflect code inspection and development on seeds 101–107. The opponent was known during development. Only the holdout deals were new.

The controls are exploratory. Comparing the match policy against baseline on identical deals gave **+30.5 bb/100** with a paired 95% interval of **[+24.8, +36.1]**. Several decisions changed together. Removing small postflop opening probes alone (**no-probe**) won all 40 matches and left an inconclusive chip difference of +1.0 bb/100 for match [−2.8, +4.5]. Disabling the special response to a minimum postflop bet (**no-counter**) also had no clear effect, with a paired difference of −0.1 bb/100 [−2.2, +2.1].

The strongest evidence points to the **postflop changes as a group**. Keeping the old preflop rules and changing only the postflop policy (**old-pre**) improved the baseline by **+32.2 bb/100 [+26.6, +37.3]**. The remaining change from old-pre to match was −1.6 [−5.1, +1.9]. These controls cannot isolate the effect of tighter calls from higher raise thresholds or the updated pressure model.

All rows reuse the same 20 independent deck streams. Each seed contributes two scores whose sum in chips divided by 40 gives bb/100. The intervals resample whole seed pairs 10,000 times and describe deal variation against this one player. They do not capture opponent selection, development decisions or generalization to other variants.

## Audit

The local [runner](../../competition/winners/middle/match.py) uses socket pairs and the MIT protocol in separate processes. It seeds shuffles independently of both bots, hashes all 52 cards in deal order on each hand, and requires the same stream across seats and modes. A timeout, illegal response, unexpected fallback, or non-zero-sum hand aborts the run. All published matches completed. Clock timings include local scheduling overhead. The [raw results](champions14middle.ndjson) record actions, time, deal digests, showdowns and discrepancies.

Four baseline showdowns on 11- or 12-card boards had different outcomes under the engine’s full-hand eval7 call and Riffle’s best-five ranking. Replaying each case with exhaustive five-card combinations agreed with Riffle in every case. The official scores stand. Each affected hand moved two chips under the MIT engine. Seeds 23004, 23009 and 23016 should have split under best-five rules. Seed 23010 awarded the opposite player the pot. Any rerun prints the affected cards and both results to standard error. The primary policy had no such discrepancies.

Seed 23001 was replayed for all six modes. The four affected baseline seeds were also replayed. Deal digests, scores, action counts and showdown audits matched.

## Reproduce

Use a disposable Linux environment with Python 3.12, eval7 0.1.11 and g++ supporting C++17. The run used an AMD EPYC 9V74 with one CPU of affinity, Python 3.12.16 and g++ 14.2.0. The guest and engine stay outside this repository. Review the [source hashes](../../competition/winners/middle/pins.json) and fetched code before execution. The runner launches third-party code with the calling user’s privileges, so use an isolated environment without credentials and disable network access after downloading.

```sh
python3 -m venv /tmp/river-env
. /tmp/river-env/bin/activate
python3 -m pip install eval7==0.1.11
suite=competition/winners/middle
cache=$(mktemp -d)
python3 "$suite/fixtures.py" "$cache"
# Review the pinned files and isolate the environment before continuing.
python3 "$suite/check.py" "$cache"
python3 "$suite/match.py" "$cache" --pairs 20 --seed 23001 \
  --modes match chips baseline no-probe no-counter old-pre > /tmp/river.ndjson
python3 "$suite/report.py" research/solver/champions14middle.ndjson --replay /tmp/river.ndjson
```

The report command also runs on the published log alone using only the standard library. Replays compare every recorded field except elapsed seconds.
