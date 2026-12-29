# Testing a discard-flag correction in a public MIT 2026 entrant

Camello CFR’s published lookup code sets only its own discard flag. Its strategy file requires both flags after the two public discard actions. This diagnostic changes those two arguments at lookup time and measures the result in [20 complete matches](coverage16.ndjson). Camello is a [public MIT 2026 project](https://github.com/fabianruiz3/pokerbots-2026/tree/eb214d7cd821313c40a9353ddebf6d80f5d74174/Camello_cfr). Its competition placement and the correspondence between this code and the submitted bot are unknown.

**The correction restored 1,211 of 10,876 post-discard requests (11.13%).** The published variant had zero hits in 11,821 requests. Riffle won seven of ten matches against the published version and ten of ten against the diagnostic version. The paired interval for the change in chip rate includes zero. The experiment establishes improved lookup coverage. It leaves the effect on playing strength uncertain.

## Duplicate matches

Five fresh seeds (16001–16005) supply 5,000 distinct hand positions. Each seed is played in both starting seats with both opponent variants, rotating seats on each hand. Riffle uses its existing [competition policy](../../competition/player.py) in match mode. It protects a winning lead. Blinds are 1/2, starting stacks are 400 and there are 1,000 hands per leg under the [official MIT 2026 engine](https://github.com/mitpokerbots/engine-2026/tree/69f0ff1f995046e32279660fdd5bc0aab5cbeea1). The engine gives each player 60 seconds for one match.

The [adapter](../../competition/coverage16/match.py) instruments both variants identically. It passes through all arguments in the published variant. In the diagnostic variant, called `paired` in the data, it sets `bb_discarded` and `sb_discarded` to true only for street 4, 5 or 6 betting lookups. This uses public game state. No hidden card data enters the adapter. The checkpoint, action mapping, Monte Carlo fallback, overrides, history encoding and Riffle player stay unchanged. The runner verifies strategy and opponent file digests before launching, checks legal actions and timeouts and requires identical private-deal digests across each group of four matches.

| Opposing Camello build | Riffle W–D–L | Riffle chips | Riffle bb/100 [95% bootstrap] |
|---|---:|---:|---:|
| Published | 7–0–3 | +374 | +1.9 [-0.5, +3.9] |
| Two flags corrected | 10–0–0 | +640 | +3.2 [+1.8, +5.1] |

| Seed | Against published | Against corrected | Change |
|---|---:|---:|---:|
| 16001 | -98 | +40 | +138 |
| 16002 | +212 | +128 | -84 |
| 16003 | +71 | +274 | +203 |
| 16004 | +121 | +79 | -42 |
| 16005 | +68 | +119 | +51 |

The seed table sums Riffle chips across the two starting seats. The change in Riffle’s return was +1.3 [-1.0, +3.7] bb/100. Intervals use 10,000 bootstrap resamples of whole seeds with replacement and seed 17. Only five independent deal sequences contribute to each figure. The chip difference includes downstream changes to random draws, action history, clock allocation and lead protection. These estimates are descriptive. An isolated set of match wins cannot establish a general strength ranking.

## Which lookups actually reached the strategy?

| Street | Published hits / requests | Corrected hits / requests |
|---|---:|---:|
| Preflop | 4,509 / 7,208 (62.56%) | 5,000 / 7,612 (65.69%) |
| Discard phase checks | 0 / 4,563 (0.00%) | 0 / 4,362 (0.00%) |
| Flop | 0 / 4,894 (0.00%) | 59 / 4,666 (1.26%) |
| Turn | 0 / 3,975 (0.00%) | 740 / 3,729 (19.84%) |
| River | 0 / 2,952 (0.00%) | 412 / 2,481 (16.61%) |
| **Post-discard betting** | 0 / 11,821 (0.00%) | 1,211 / 10,876 (11.13%) |
| All requests | 4,509 / 23,592 (19.11%) | 6,211 / 22,850 (27.18%) |

A hit means the pinned loader located a node. It does not certify positive strategy mass or correct play. Requests can change because the two policies reach different hands and decisions. The per-street counts sum to the bot’s own counters on every leg. The [1.5 investigation](modern15.md#why-camello-cfr-rarely-reached-its-model) used those aggregate counters. They also include requests on mandatory checks during the discard phase, for which the checkpoint has no keys. The post-discard rate above excludes those checks and all preflop decisions.

A second structural mismatch remains. An [independent binary scan](../../competition/coverage16/keys.py) found 6,076 flop, 5,708 turn and 4,202 river keys for a passive betting history. None includes the fold action. The [published bot](https://github.com/fabianruiz3/pokerbots-2026/blob/eb214d7cd821313c40a9353ddebf6d80f5d74174/Camello_cfr/player.py#L773-L865) records its own betting actions. If those actions are passive and it now faces an opponent bet, an attempted lookup can therefore combine the [passive history bucket](https://github.com/fabianruiz3/pokerbots-2026/blob/eb214d7cd821313c40a9353ddebf6d80f5d74174/Camello_cfr/abstraction.py#L209-L236) with a legal fold. Even after the flag correction, no such key exists. We did not attribute individual misses to this mechanism or change the history encoding.

## Reproduce

The stored results require only Python’s standard library.

```sh
python3 competition/coverage16/verify.py
```

For a new run use the [Linux setup](../../competition/README.md) with Python 3.12, pkrbot 1.0.4 and g++. The live run executes third-party code with local permissions. Review the [pinned files](../../competition/modern15/pins.json) and use an isolated machine. No third-party code or policy table is bundled.

```sh
cache=$(mktemp -d)
python3 competition/modern15/match.py "$cache" --ids 10 --fetch
python3 competition/modern15/coverage.py "$cache"
python3 competition/coverage16/keys.py "$cache"
python3 competition/coverage16/test_adapter.py
python3 competition/coverage16/match.py "$cache" --seed 16001 --pairs 5 > "$cache/flags.ndjson"
python3 competition/coverage16/verify.py "$cache/flags.ndjson"
```

The recorded run used separate jobs for seeds 16001–16003 and 16004–16005. Only those assigned seeds from each job enter the report. In a separate repeat of seed 16004 with identical deals, Riffle’s second leg against the published bot changed from +124 to −98 chips, flipping one match outcome. Both variants receive the same per-seat seeds for deals and bot randomness. The guest varies simulation effort with remaining time, so exact chip results can vary on another machine.
