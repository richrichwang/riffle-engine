# Real-time river search in the 2026 player

Status: **development only.** Nothing here is evidence for promotion. The default player is unchanged.

The MIT Pokerbots 2026 player gains two opt-in modes, `search` and `search-candidate`. They track both
players' ranges through a hand and solve the river during play, within the 60-second match clock. The
code is in [competition/search25](../competition/search25); its README describes the mechanics. This
note records why it is built this way, what it costs, what the development matches showed and what is
not known.

## In short

- **What it does.** On the river, when facing a bet or a raise, the player builds a range for each seat
  from the discards and the betting so far, solves the whole river with Riffle's own river solver
  (about 37 nodes, 100 iterations, about 60 ms) and plays the solved strategy of the hand it holds.
- **Clock.** Mean 6.6 s of the 60 s per match, worst 29.9 s, over 120 development matches (`match`:
  0.85 s mean, 2.9 s worst). On a badly overloaded machine the worst was 52.0 s: the time manager
  stops searching at its 8 s margin. No timeout, illegal action or search error in the 604 matches
  played with a search mode.
- **Against the public bots** (20 development seeds, both seats, paired with `match` on the same
  deals): match score 115 of 120 against 111 of 120, a gain of +3.3 points with 95% interval
  [-0.8, +7.5]. All of it is against the strongest of the three bots (37 of 40 against 33 of 40). The
  interval includes zero.
- **Against `match` itself** (10 other seeds, both seats): 8 wins in 20, -0.9 bb/100 [-4.6, +2.8]; with
  lead protection off, 9 wins in 20 and -18.6 bb/100 [-38.3, +1.1]. Not better, possibly worse.
- **With lead protection off** (3 tuning seeds), every variant tried won fewer chips than `match` from
  a bot the heuristic exploits heavily and more from the strongest bot.
- **Reading.** A different bet from `match`, as the safety section says: it helped against the
  opponent whose betting carries information and cost chips against one that can be run over. The
  evidence is development evidence from small samples. Nothing here supports changing the default.

## Why

Against a strong public bot the default player won most matches and lost chips: it loses large pots.
Large pots are decided on the river, where the default player compares one equity number with fixed
thresholds. Strong contest bots and commercial solvers instead keep a range for each player and solve
the remaining game at the table. This is the smallest version of that idea that fits the clock.

## Design

**Where it acts.** River decisions facing a bet or a raise, when the lead is not locked and it is not
the last hand. Every other decision is the underlying policy's, byte for byte. (Searching the river
decisions with nothing to call as well is a switch. The one tuning round preferred not to: see below.)

**Ranges.** For each seat, a weight for each of the 1,035 holdings the six public cards allow:
discard likelihood × line likelihood on each earlier betting street, by strength bin, then a 10%
uniform floor.

- The variant's toss is public information of a special kind: three cards are dealt, each player
  discards one face up, the big blind first after seeing two public cards, the small blind second
  after seeing three. The discard likelihood is the player's existing model for each case.
- The opponent's line model is belief22's: fold frequencies from every opportunity, other actions from
  hands shown down, on a fixed prior. It starts as the prior and sharpens through the match.
- Our own range uses the same model fed with complete information: every decision we make, with our
  cards. This is the range a careful opponent should assign to us. It is not our true mixed strategy
  by exact hand. It is the strategy seen through five strength bins per street.

**The subgame.** The whole river, from its first decision, with the line actually played inside the
tree. Solving from the start of the street means the river actions already taken are explained by the
equilibrium itself: nobody has to supply a model of river bets.

**Betting abstraction.** Bets of half and full pot; raises of the pot; all-in when at most two pots
remain; no bet that leaves less than a third of the new pot behind; three wagers in a line. About 40
nodes. An off-tree wager by either player replaces the nearest size at that decision and the river is
solved again with it, so the pot and the price in the solved game are the real ones. The mapping error
is in the opponent's assumed menu, not in the chips.

**Solver.** Riffle's own river kernel (`research/solver/wasm/river.cpp`), included unchanged and run
with the solver's predictive discounted-CFR schedule. The kernel takes hand ranks as input, so the
variant's eight-card showdown (two private, six public) needed no change to it: the ranks come from
the player's evaluator. Card removal between the two ranges is exact.

**Acting.** The solved strategy of the hand held, at the current node, with actions under 5% removed,
sampled with the player's seeded generator.

## Safety

Unsafe subgame solving. The river is solved as if the tracked ranges were the truth, and nothing
bounds what an opponent with a different range can win. The 10% uniform floor keeps every holding
possible; the sampling threshold removes low-probability noise. A safe construction needs opponent
counterfactual values at the river root, which this player has no blueprint to supply. The practical
meaning: `search` is a different bet from `match`, not a refinement of it. It should do best against
opponents whose ranges follow their betting, and worst against opponents the line model misreads.

## Clock

The limit is 60 s per bot for a 1,000-hand match, interpreter and wire included. The engine reports the
remaining clock at the start of every hand, and that number is the only one the time manager trusts.

What the modes use, over the 120 development matches of each (seconds charged by the engine per match;
development, machine not quiet, load average about 5 on 10 cores):

| mode | vs 4 mean / worst | vs 5 mean / worst | vs 1 mean / worst |
|---|---:|---:|---:|
| `match` | 0.7 / 1.4 | 1.4 / 2.9 | 0.4 / 0.8 |
| `candidate` | 2.7 / 7.3 | 4.1 / 8.9 | 0.8 / 1.4 |
| `search` | 11.0 / 29.9 | 7.2 / 16.1 | 1.5 / 3.8 |
| `search-candidate` | 12.7 / 30.5 | 7.0 / 17.9 | 2.0 / 6.3 |

A match that locks its lead early costs almost nothing, a match that never locks costs most. One solve
took 62 ms on average (10,315 solves, 100 iterations on about 37 nodes, 16.5 µs per iteration and node);
the slowest took 183 ms.

The time manager (`Budget` in `search25/model.py`):

1. keeps the measured cost per hand of everything that is not search, leaving out the first hand
   (start-up), and reserves 1.5 times that for every hand still to come;
2. keeps a further fixed margin of 8 s;
3. gives one solve the larger of an even share of the rest over the solves still expected and 0.6% of
   the rest, never more than 400 ms, and cuts the iteration count to fit;
4. skips the solve under 16 iterations, and the underlying policy plays. The kernel stops by itself at
   twice the planned time;
5. learns the cost of an iteration from the solves, moving at most 40% on one measurement.

Two faults were found and fixed in the first probe on a loaded machine: one stalled solve had switched
the search off for the rest of a match, and the start-up had been read as a per-hand cost. During the
tuning round the machine was heavily overloaded by other work (load average 40 to 100 on 10 cores, an
iteration three times slower). With every river decision searched and lead protection off, the worst
matches used 52.0 to 52.1 s: the search stopped at the margin, as designed, and the underlying policy
finished the match. Across the smoke run, the tuning round, the development read and the duels (604
matches with a search mode in them, 964 in all) there was no timeout, no illegal action and no search
exception.

What the margin does not cover: a machine that stalls for more than 8 s after the search has stopped,
or a per-hand cost of the underlying policy that rises late in a match by more than half.

## Development results

Everything below is development evidence: small samples, one machine shared with other work, seeds
from generator 25250101's development stream, chosen and written down before any match and checked
against every seed recorded in the campaign. Lead protection folds out won matches, so match score and
chips are separate measures.

### The one tuning round (seeds 2 to 11)

A 2 × 2: where the subgame is rooted (the start of the river, or the current decision with the line
model explaining the river actions so far) and which river decisions are searched (all, or only those
facing a wager). The rule was written before the rows were read: highest pooled match score with lead
protection on.

| variant | vs 4 W/L | vs 5 W/L | vs 1 W/L | pooled | score gain over `match` [95%] | chip gain bb/100 [95%] |
|---|---:|---:|---:|---:|---:|---:|
| `match` | 17/3 | 16/4 | 20/0 | 53/60 | | |
| street root, all | 19/1 | 17/3 | 20/0 | 56/60 | +5.0 [-1.7, +11.7] | +3.0 [-3.5, +10.7] |
| street root, facing | 18/2 | 20/0 | 20/0 | 58/60 | +8.3 [+3.3, +13.3] | +9.2 [+2.6, +16.7] |
| node root, all | 17/3 | 16/4 | 20/0 | 53/60 | +0.0 [-8.3, +8.3] | +3.0 [-4.3, +11.3] |
| node root, facing | 19/1 | 17/3 | 20/0 | 56/60 | +5.0 [-1.7, +11.7] | +4.1 [-3.0, +12.3] |

Street root with facing scope became the default. Its figure is the best of four looks at ten seeds
and is biased upward. The round cannot separate the two roots.

The same four variants with lead protection off, on seeds 2 to 4 (six matches a cell, so the intervals
mean little), chip rate in bb/100 and the paired difference to `match` without lead protection:

| variant | vs 4 | difference | vs 5 | difference |
|---|---:|---:|---:|---:|
| `match` | +214.7 | | +39.4 | |
| street root, all | +151.0 | -63.7 [-93.5, -34.2] | +66.9 | +27.4 [-45.5, +109.5] |
| street root, facing | +96.7 | -118.0 [-175.0, -81.1] | +74.1 | +34.7 [-4.2, +108.3] |
| node root, all | +133.1 | -81.6 [-115.0, -57.3] | +72.9 | +33.4 [-2.0, +75.0] |
| node root, facing | +164.5 | -50.2 [-101.0, -12.4] | +65.6 | +26.1 [+19.3, +34.2] |

Every variant gives up chips to opponent 4 and gains against opponent 5. Against opponent 4 the
heuristic wins 215 bb/100 by betting and calling in ways an equilibrium strategy does not.

### The development read (seeds 12 to 31, not used for tuning)

Commit `91695d0`, 20 seeds × 3 opponents × 2 seats = 120 matches per policy, all on identical deals.
`candidate` and `search-candidate` use the signed book `s0seed4.h32.bin`.

| policy | vs 4 W/L, bb/100 | vs 5 W/L, bb/100 | vs 1 W/L, bb/100 | pooled score |
|---|---:|---:|---:|---:|
| `match` | 38/2, +2.5 | 33/7, -0.3 | 40/0, +20.2 | 111/120 (92.5%) |
| `candidate` | 38/2, +3.7 | 35/5, +4.8 | 40/0, +16.6 | 113/120 (94.2%) |
| `search` | 38/2, +3.2 | 37/3, +6.0 | 40/0, +17.9 | 115/120 (95.8%) |
| `search-candidate` | 39/1, +3.7 | 38/2, +10.3 | 40/0, +16.3 | 117/120 (97.5%) |

Paired differences, 95% bootstrap interval over whole seeds (`competition/paired.py`):

| pair | score gain, points | vs 5 only | chip rate, bb/100 | vs 5 only |
|---|---:|---:|---:|---:|
| `search` − `match` | +3.3 [-0.8, +7.5] | +10.0 [-2.5, +22.5] | +1.5 [-1.6, +4.9] | +6.3 [-3.0, +16.3] |
| `search` − `candidate` | +1.7 [-3.3, +5.8] | +5.0 [-10.0, +17.5] | +0.7 [-2.3, +3.9] | +1.2 [-7.2, +10.0] |
| `candidate` − `match` | +1.7 [-3.3, +6.7] | +5.0 [-10.0, +20.0] | +0.9 [-2.8, +4.7] | +5.0 [-6.4, +17.1] |
| `search-candidate` − `match` | +5.0 [+0.8, +10.0] | +12.5 [+0.0, +25.0] | +2.6 [-0.8, +6.3] | +10.6 [+1.1, +21.6] |
| `search-candidate` − `candidate` | +3.3 [+0.0, +6.7] | +7.5 [-2.5, +17.5] | +1.7 [-0.2, +4.1] | +5.5 [+0.2, +11.7] |

No timeout, illegal action, crash or failure row for any policy or opponent.

- **Where it helps.** Against opponent 5, the only one of the three that takes matches off `match`:
  four more wins in 40 for `search`, five more for `search-candidate`. The direction is the same as in
  the tuning round (20/0 against 16/4).
- **Where it does nothing.** Opponents 4 and 1: the same score to the match. Against opponent 1 both
  win every match, and `search` locks the lead with 2.4 bb/100 fewer chips [-4.7, -0.1].
- **What it is not.** The `search` − `match` interval includes zero. Four policies were compared; the
  one interval that excludes zero (`search-candidate` − `match`) is one of several looks and would not
  survive a correction for that.

### `search` against `match` directly (seeds 32 to 41)

`search25/duel.py`, both seats, 20 matches of 1,000 hands each way of reading:

| lead protection | `search` wins | chip rate bb/100 [95% t interval over seeds] |
|---|---:|---:|
| on (both bots) | 8 of 20 | -0.9 [-4.6, +2.8] |
| off (both bots) | 9 of 20 | -18.6 [-38.3, +1.1] |

`search` does not beat the policy it is built on, and the chips lean the other way. The best diagnosis,
not a measured one: against `match` the search is solving the wrong game. `match` bets and calls on
thresholds of one equity number, so its river range is much narrower than the range the line model
gives it (five strength bins per street, on a prior until shown-down hands arrive), and it does not
respond to our range at all. An equilibrium reply to a wide modelled range pays off a narrow real one.
This is the failure the safety section names, seen from the other side.

## What this does for the original complaint

The complaint was lost large pots against a strong equilibrium-style bot from another year's game.
No such opponent exists for the 2026 game in this campaign, so that case is **untested**. The closest
evidence is opponent 5, where the direction is favourable and the sample is small.

## Limits

- River only, and only when facing a wager. Turn and flop decisions, where large pots are built, are
  untouched. A turn subgame needs river values at its leaves: a depth-limited solve, not attempted.
- Unsafe re-solving. Ranges are a model, five strength bins per street. Nothing bounds the loss when
  the model is wrong, and the duel against `match` shows one way it is wrong.
- Our own range is the one a careful observer would assign to us, not our true strategy by hand.
- The abstraction is small: two bet sizes, one raise size, all-in near the end of the stacks, three
  wagers a line. Abstract exploitability after 100 iterations is about 0.3% of the pot (median, measured
  in short matches). That number says the abstract game is solved, not that the game is.
- No opponent adaptation on the river beyond the ranges: the solve assumes an equilibrium reply, so it
  gives up what the heuristic takes from bots that call or fold too much.
- All evidence is development evidence: 20 seeds for the read, 10 for the duel, 3 for the chip view,
  one tuning round whose winner was picked on 60 matches. The final comparison is not run here.
- Timings are from a shared machine. The clock was never approached on a quiet one and was held at the
  margin on an overloaded one, but a slower contest machine has not been tried.

## Reproducing

In the project image, from a clean checkout of this branch, with the pinned 2026 engine and bots in
`CACHE` and the signed books in `BOOKS`:

    python3 competition/search25/test_search.py CACHE          # 31 tests, about a minute
    make -C competition/engine23 OUT=/tmp/e23 test             # then the exact replay of `match`:
    python3 competition/replay24/test_live.py /tmp/e23/equity.so --signed BOOKS/s0seed4.h32.bin --require-exact
    python3 competition/test_player.py CACHE
    bash scripts/check-strategy.sh CACHE                       # the repository's whole strategy check

    # the development read (20 seeds, 480 matches, 31 minutes with --jobs 2)
    python3 competition/screen.py run CACHE --books BOOKS --generator-seed 25250101 --first 12 --count 20 \
      --policy match=match --policy cand=candidate --policy search=search --policy scand=search-candidate \
      --book cand:RIFFLE_CANDIDATE=s0seed4.h32.bin --book scand:RIFFLE_CANDIDATE=s0seed4.h32.bin \
      --opponents 4 5 1 --log dev.ndjson --work work --jobs 2
    python3 competition/screen.py summary dev.ndjson
    python3 competition/paired.py dev.ndjson --pair search match --pair search cand

    # search against match
    python3 competition/search25/duel.py run CACHE --modes search match --seeds SEED... --out duel.ndjson
    python3 competition/search25/duel.py summary duel.ndjson

The development seeds are indices of generator 25250101's development stream (`competition/seeds.py`):
0 and 1 a smoke run, 2 to 11 the tuning round, 12 to 31 the read, 32 to 41 the duel. They are spent.

## Confirmation (run once, 2027-01-01): not promoted

Plan frozen before play: `search` against `match` at commit `4c92414`, generator seed
31415926 (now spent), 160 deal seeds, opponents 4 and 5, both seats, 1,280 matches of
1,000 hands, thresholds as in the earlier confirmation of `candidate`.

| Opponents | search | match | Gain, points [95%] | Chips, bb/100 [95%] |
|---|---|---|---|---|
| 4 and 5 | 584 of 640 | 564 of 640 | +3.1 [+0.3, +5.9] | +4.5 [+2.1, +7.0] |
| 4 | 298 of 320 | 305 of 320 | -2.2 [-5.0, +0.6] | -1.4 [-2.1, -0.7] |
| 5 | 286 of 320 | 259 of 320 | +8.4 [+3.8, +13.4] | +10.4 [+5.6, +15.4] |

The gain is above zero but under the required +5 points: **fail, `match` stays the
default.** All other checks pass. The gain comes from opponent 5 alone; against opponent 4
search loses chips. Clock: mean 7.7 s, worst 35.1 s of 60. No timeout, illegal action or
crash.
