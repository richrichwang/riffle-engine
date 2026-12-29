# MIT Pokerbots, 2024–2026

## Finding the champions

| Season | Evidence for first place | Access to the entry |
|---|---|---|
| 2026 | [Organizer results, page 67](https://github.com/mitpokerbots/class-resources-2026/blob/37278614d7e4de6df5193d3002cdc7ef097aefa0/Final%20Presentation.pdf) name heyo999. | The [team's account](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbots.md) describes training, clustering and evaluation. We couldn't locate a runnable player with the strategy tables. |
| 2025 | [Organizer results, page 71](https://github.com/mitpokerbots/class-resources-2025/blob/630903131793682d03900acfbf44ebfa75d3a105/Slides/finalevent.pdf) name Pineapple. | Team member [William Yue](https://github.com/willwin4sure/willwin4sure/blob/1567f009c08426db920298265f36626b3bd51666/README.md) links to [sorrow](https://github.com/willwin4sure/sorrow). Public repository and file requests returned 404. |
| 2024 | Yue reports a Pineapple title in 2024 too. That attribution is from the player. The [2024 organizer materials](https://github.com/mitpokerbots/class-resources-2024/tree/e73a041dab24f56a280e5a2b80720a5ab7254712) lacked final-event slides. | Same source limitation. A runnable season-specific player and its strategy data would be needed. |

We have no head-to-head score against those teams. Search included team names, participant repositories and links from team write-ups. Public write-ups don't establish that an implementation based on them would play like the submitted bot.

One useful lesson from heyo999 is to compare strategy checkpoints with many hands, and to distinguish draws by the distribution of possible future strengths. The tournament objective also rewards protecting a lead. We report both match wins and the final chip margin because they can diverge.

## A separate benchmark against GTO Wizard AI's 2024 sponsor bot

[The sponsor's public entry](https://github.com/gtowizard-ai/mitpoker-2024/tree/9b7a1dd5440a662da0135a937da4a9c07f7dee57) plays Auction Hold'em. This result applies only to that program. The commercial GTO Wizard product, GTO Lab and the student champions are outside this comparison.

**Riffle won 19 of 20 matches and 9 of 10 paired deal sets.** Over 20,000 hands it earned 1,592 chips, or **+3.98 bb/100**. The paired 95% bootstrap interval spans **−7.77 to +11.84 bb/100**. These games support a strong match record against this entry. The chip edge remains uncertain.

The 19 victories earned 3,640 chips in total. A single 2,048-chip loss on seed 142409, starting in the big blind, erased more than half of those gains. This is why a win count by itself can be misleading.

| Measurement | Riffle | Sponsor |
|---|---:|---:|
| Wins / draws / losses | 19 / 0 / 1 | 1 / 0 / 19 |
| Mean bid in chips across 10,389 auctions | 6.99 | 11.44 |
| Mean clock use per match, seconds | 1.12 | 27.87 |
| Maximum clock use, seconds | 2.02 | 29.61 |

The bid statistic measures submitted bids, including zeros. The amount actually paid depends on the opposing bid. Clock use includes protocol overhead and how many actions each player took. It does not directly compare solver throughput.

[Raw records](champions14modern.ndjson) · [Riffle adapter](../../competition/winners/modern/player.py) · [Match driver](../../competition/winners/modern/match.py) · [Source pins](../../competition/winners/modern/pins.json)

The [official 2024 engine](https://github.com/mitpokerbots/engine-2024/tree/3473fac68064f85a1c8ca1a4a4c2ffaf25470c69) deals two cards to each player. After the flop, players bid for a third card. The winner adds the losing bid to the pot. Tied bidders both pay their bid and both receive cards. Each hand starts with 400 chips and blinds of 1 and 2.

Riffle uses its [competition evaluator](../../competition/equity.cpp) with a new [sampler](../../competition/winners/modern/auction.cpp) and a variant-specific betting policy. It estimates the gain in showdown share from winning the auction versus losing it on 3,072 common samples. For pot P and equity difference d, the break-even price assuming no tied bid and no further betting is P × d / (1 − d). The policy multiplies that by 1.65 as a heuristic for later betting, then rounds and caps it. It adjusts estimates for opposing bets and uses thresholds to size raises. This tests the competition policy separately from the Hold'em solver.

GTO Wizard AI's entry uses precomputed auction equities and online CFR with time budgeting. It [updates ranges](https://github.com/gtowizard-ai/mitpoker-2024/blob/9b7a1dd5440a662da0135a937da4a9c07f7dee57/csrc/src/main_bot.cpp) from observed actions. Riffle stops risking additional chips once its bankroll strictly exceeds the worst-case remaining blind cost. It folds where legal, bids zero and checks for free otherwise. The sponsor keeps its own objective. This asymmetry makes match wins a poor proxy for playing strength in a continuous cash game. The records lack a control with Riffle's lead protection disabled, so they cannot attribute the result to any single strategic choice.

## Protocol and limits

Each match ran for 1,000 hands with fresh processes and MIT's 30-second clock per player. The harness calls the official engine's round and action handlers, uses local sockets and rejects illegal actions, timeouts, unequal auction counts and nonzero-sum outcomes. It alternates seats after every hand and reverses the starting seats in the second match on the same seed. The digest covers both private hands in seat order over all 1,000 deals. The Riffle sampler uses a separate random stream seeded by the deal seed XOR 202414. The sponsor retains its upstream system randomness and clock-dependent search, so runs can differ on identical deals.

Per-record arrays put Riffle first. Seat 0 means Riffle starts in the small blind. The 95% descriptive interval resamples ten whole deal pairs with replacement 20,000 times, seed 142400. It describes variation in this small set of paired games. A thousand hands within one match are dependent. Further opponents, seed sets and controls are needed for generalization.

## Reproduce on Linux

Use Python 3.12 and a C++17 compiler. We used GCC 14.2 on x86-64. Use a clean temporary cache and review the pinned third-party code before running. The build script checks every downloaded file by SHA-256 and adapts only Boost's TCP_NODELAY call and the include path to that header. Strategy code and equity data stay unchanged. The driver communicates locally during play. The original runs used two single-core workers over seeds 142401–142405 and 142406–142410. A single worker can replay both ranges in order.

```sh
cd competition/winners/modern
cache=$(mktemp -d)
python3 -m venv "$cache/env"
. "$cache/env/bin/activate"
python -m pip install eval7==0.1.11 cmeel-boost==1.87.0.1
python sources.py "$cache" --download
python sources.py "$cache" --build
python checks.py "$cache"
python match.py "$cache" --seed 142401 --pairs 10 > "$cache/new.ndjson"
python report.py "$cache/new.ndjson"
```

To audit the published statistics without downloading or executing any opponent, run `python report.py ../../../research/solver/champions14modern.ndjson` from the same directory.
