# Riffle after the merge: comparison benchmark

Written 2026-12-31. Every figure was measured on one machine and recomputed by the lead from raw records. Evidence paths are relative to the campaign folder, which is kept outside the repository.

**In one paragraph.** The solver is the same solver made about twice as fast, and at equal time it beats both free solvers it was compared with here, on small trees and on ten fresh full-size trees. The default competition player is unchanged. Three results go against Riffle: it loses heavily on chips to the 2024 GTO Wizard competition bot, the faster solver crashed on one of 55 fresh trees (since fixed on `main`), and postflop-solver's 16-bit mode solves the same full-size trees in about 0.6 of Riffle's memory. No paid solver was run.

"After" is `main` at `edf9af1` (merged 2026-12-31). "Before" is `main` at `62b1839`, the audited v3.0.0 code. All measurements are on one machine: Apple M4, Linux arm64 under Docker.

## 1. Before versus after

| Area | Before (`62b1839`) | After (`edf9af1`) | How measured |
|---|---|---|---|
| Flop and turn solver, same number of updates | policy P | the same policy P (difference exactly 0 on 60 trees) | Sealed panel, shared evaluator, `runs/solver-final/` |
| Solver time for the same work | 1.00 | 0.47 at the median, 0.61 at the 95th percentile, 0.75 at worst | Same run, 60 trees, five repeats |
| Solver exploitability in the same time (3 s flop, 1 s turn at four workers; 4 s at one worker) | median 0.0160% of pot (flop 0.056, turn 0.0025) | median 0.0058% (flop 0.012, turn 0.0007) | Same run. Per tree the old figure is 1.7 to 8.1 times the new one, median 3.8 |
| Solver result per tree at equal time | — | 30 wins, 30 ties, 0 losses against before (tie band 0.01 point of pot) | Same run |
| Solver time to 0.1% of pot, one worker | 2.5 to 12.3 s flop, 0.14 to 3.0 s turn | 1.1 to 5.1 s flop, 0.09 to 1.6 s turn (0.44 of before at the median) | Ten development trees, `runs/dev20-clock-r2/` |
| Solver peak memory | 1.00 | 0.75 at the median, 1.01 at the 95th percentile | Sealed panel |
| Short river solves, 99th percentile | not measured in this campaign | 8.1 ms idle, 15.8 ms under contention | `runs/short-final/` |
| Certified river playbooks | not available | 100 of 100 sealed spots certified, median 23x smaller than the full strategy | `runs/river-final/` |
| Packaged install-solve-export-verify | not available | 5.5 s, scripted, no checkout | `runs/usability-final/` |
| Default competition player (`match`, shipped book) | 88.0% of matches against the two public 2026 opponents | the same policy: the merge adds switches and logging around it and leaves its decisions alone | Code comparison of `competition/player.py`; same-seed replay against the published MIT bots in §2 |
| Optional player: signed-regret book in `candidate` mode | not available | 92.7% against the same opponents on the same deals, +4.69 points [+1.88, +7.50]; below the +5 needed to become the default, so it is not the default | `runs/S6-confirm/` |
| Book against book, direct duel at 2^32 hands | shipped priced book | signed-regret book wins by +66.67 bb/100 | `runs/T2/RESULTS.md` |

Reading: the solver is the same solver made faster, which is why equal-work results tie and equal-time results improve. The default player did not change. The stronger book exists and is measured, but it is opt-in.

## 2. Against published MIT Pokerbots entries

Measured 2026-12-31, 19:14 to 20:57 UTC, on seeds chosen and frozen before the run (`frozen/bench-mit-plan.json`) and not used in any archived record. 1,000 hands per match, every deck played from both seats, containers without network. Raw records: `runs/bench/mit/`; worker notes: `work/bench-mit/NOTES.md`; the lead recomputed every figure below from the raw records.

**Before and after are the same here.** None of the three historical adapters uses the file the merge changed, and `competition/winners/` and `competition/equity.cpp` are byte-identical in the two commits. Both commits were still run from clean checkouts: 2017 and 2023 are identical on every match; the 2024 guest is not deterministic, so its two runs are two samples of the same match-up.

| Opponent | Game | Seed pairs | Riffle matches won–lost | Match win rate (95%) | Chips per 100 hands, in big blinds (95%) |
|---|---|---:|---:|---:|---:|
| Fro116, 2017 champion | Discard Hold'em | 160 | 156–164 | 48.8% (43.4 to 54.4) | +1.98 (−3.5 to +7.6) |
| Shuttleworth, 2023 prize entry | River of Blood | 400 | 769–31 | 96.1% (94.8 to 97.4) | +11.78 (+11.2 to +12.4) |
| GTO Wizard AI, 2024 sponsor entry (first run) | Auction Hold'em | 100 | 118–82 | 59.0% (52.5 to 65.5) | **−39.67 (−49.3 to −30.5)** |
| GTO Wizard AI, 2024 sponsor entry (second run) | Auction Hold'em | 99 | 120–78 | 60.6% (55.1 to 66.2) | **−35.48 (−43.2 to −27.8)** |

Reading:

- **2017 champion: even.** Riffle neither beats nor loses to it at this sample size, on matches or on chips. This agrees with the archived record (95–85, +1.90).
- **2023 entry: Riffle wins clearly**, on matches and chips. This agrees with the archived record (39–1, +12.1).
- **2024 sponsor entry: Riffle wins a small majority of matches and loses heavily on chips.** The two measures disagree because of how Riffle plays this game: once its lead exceeds the blinds still to be posted it folds every hand, so its wins end small by design (median +131 chips, largest +428), while its losses are not limited (median −3,832, largest −5,856). The match count is what Riffle plays for, and 59% is a modest edge with an interval that almost reaches 50%. The chip count says that when the sponsor's bot wins, it wins big.
- **The repository's published 2024 row does not hold up.** `competition/winners/README.md` reports 19–1 and +3.98 bb/100 from ten seed pairs. On 100 new seed pairs the match record is 118–82 and the chip result is strongly negative. Replaying the ten archived seeds on this machine gave 17–3 in matches and −23.3 bb/100 (−59.8 to +6.0): the archived seeds are kinder to Riffle than new ones. The cause is not established. Candidates: the ten archived seeds happen to be favourable or were used while the 2024 adapter was tuned; the guest searches more on this faster processor; ten pairs was too small a sample. The README was not edited.
- One second-run match was lost to a guest timeout and is excluded (99 pairs), as the plan's failure rule says. No illegal actions by either side in any suite. In 2023, 4 of 15,004 showdowns show the engine's hand ranking disagreeing with a best-five check; they are in the records and were not investigated.

Reproduction of the archived x86-64 records on this arm64 machine: 2017, all 244 matches byte-identical; 2023, all 240 matches equal in every field but elapsed time; 2024, same deals on all ten seeds, different chips on every match (the guest's search depends on the clock).

Limits. Local matches, not official placements. One machine; the other workstream was building and running solvers during most of this run (host load median 8.4), which can change how much the 2024 guest searches; it used 28.98 of its 30 seconds on average. `eval7` 0.1.11 has no Linux arm64 build, so it was compiled from its source (commit `f4008eb`) with the owner's approval; its own 18 tests pass and 60,000 random hands rank identically to a reference. The 2024 bot is GTO Wizard's public competition entry, not the paid GTO Wizard service. The 2017 finals binary is not verified to be the one in the pinned repository.

## 3. Solver against other free solvers

Measured 2026-12-31, 21:36 to 00:12 UTC, with nothing else running in Docker. Plan and trees were frozen before any solver saw the trees (`frozen/peers2-plan.md`, `frozen/peers2-fresh-55.json`): 55 fresh trees (29 flops, 26 turns) from a new seed, none sharing a flop or turn with any earlier tree. Four workers each; 3 seconds per flop and 1 second per turn including setup; three repeats with the order rotated. Every solver's strategy was exported and re-scored by one shared evaluator. Raw records: `runs/bench/peers-final/`; harness: branch `bench-peers`, `research/solver/peers2.md`. The lead recomputed the win, tie and loss counts from the raw and re-scored rows; they equal the harness's table.

The peers: **postflop-solver** (`b-inary/postflop-solver` at `9d1509fe`; its author states that it outperforms PioSOLVER and GTO+, which this project has not checked) and **TexasSolver** (`bupticybee/TexasSolver`, console branch at `02c8021e`). Both passed the pre-test audit on all 55 trees: tree listing line for line, ranges hand for hand, values under uniform play within 0.0012 chips.

**Equal time, the headline** (exploitability as % of the starting pot, lower is better; tie band 0.01 point):

| Against | Riffle wins | Ties | Riffle losses | Flops W–T–L | Turns W–T–L | Median Riffle | Median peer |
|---|---:|---:|---:|---:|---:|---:|---:|
| postflop-solver | 37 | 17 | 1 | 26–3–0 | 11–14–1 | 0.0105% | 0.0443% |
| TexasSolver | 54 | 0 | 1 | 29–0–0 | 25–0–1 | 0.0105% | 0.7054% |

- On the 54 trees Riffle finished, postflop-solver's exploitability after the same time is 2.5 to 12.6 times Riffle's, median 5.0 times. The 17 ties are trees where both are already within 0.01 point of each other, mostly turns, where one second is enough for both.
- TexasSolver is far behind at these budgets (median about 100 times Riffle's exploitability). It completed a median of 41 updates in the time Riffle completed 448, and its dictionary load of several seconds per process was not counted against it.
- **The one loss is a crash in Riffle**, on both peers' tables: see below.

**Riffle crashed on one tree (NPT02).** All three repeats, both protocols: the solver died with a segmentation fault. It counts as a loss, as the plan says. Cause: on builds without AVX2 (this machine), the speed-up added in the campaign gathers a river subtree's terminals into one batch and drops terminals the opponent never reaches; when every showdown was dropped and a fold remained, the batch read a row that was never set. **This is a regression from the merge**: the old `main` solves this tree. It did not appear in the 60 sealed trees or the 20 development trees. Fix: branch `fix-fold-batch` (`029f843`, test typed in `6089061`), one line plus a regression test; on Linux the fixed solver reproduces the old solver's numbers on this tree to the last printed digit at one and four threads. The fix passed the full ten-step Linux check (287 tests) and `main` was fast-forwarded to it (`6089061`) on the owner's instruction.

**Report items** (not the headline; an update of one algorithm is not an update of another):

| Item | Riffle | postflop-solver | TexasSolver |
|---|---:|---:|---:|
| Fixed work (32 updates per flop, 48 per turn): Riffle W–T–L | | 45–4–6 | 47–2–6 |
| Median time to 0.5% of pot | 0.26 s | 0.81 s | 5.3 s |
| Median time to 0.1% of pot | 0.62 s | 1.6 s | 11.4 s |
| Median peak memory | 28 MiB | 33 MiB | 185 MiB |

Time to target is read from runs at doubling update counts, so each figure is an upper bound within a factor of two, judged by each solver's own report. Riffle reached both targets on the 54 trees it finished.

Checks on the comparison itself: the shared evaluator reproduced every postflop-solver policy (205 of 205) and 164 of 168 TexasSolver policies within 0.002 chips plus 0.00001 of the pot; the four misses are one tree, shown from TexasSolver's own report. Root values of the game agree between Riffle and each peer on 108 of 108 tree-and-peer pairs. No peer crashed or timed out. TexasSolver ran over its budget by more than 5% on two trees; Riffle wins both by a wide margin either way.

Limits. These are small trees (at most 13 million strategy entries) and short budgets, which is where Riffle was tuned; solver users run far larger trees, which section 5 measures separately. postflop-solver empties its average strategy at updates 16, 64, 256 and so on; its stop rule was given an allowance for that, from a probe on two trees. TexasSolver is measured on a corrected game (its own runout weights describe a slightly different game) and with suit isomorphism off on 31 trees where it changes its own figures; neither is how its console runs by default. Three repeats, not five. One machine, arm64. The shared evaluator is Riffle's code; it agrees with both peers' own best-response code, which is the evidence that it is fair to them.

Earlier, on the sealed panel: OpenSolver (pinned `91580f6`) and poker-flopsolve 0.5.0, see `FINAL-REPORT.md` §2.3.

## 4. Not measured

- **Commercial solvers** (PioSOLVER, GTO+, the GTO Wizard service and others): paid, Windows or web only. None was bought or run, by the owner's decision. No claim is made about them in either direction.
- **MIT Pokerbots 2026 and 2025 winners**: no runnable published policy was found for either.
- **Trees above about 4.4 GiB.** Ten full-size trees up to that size are measured in section 5; larger ones were not run by any solver.
- Anything on x86-64, and anything at 8 workers.

## 5. Work after the benchmark

Three builds followed the benchmark, each on its own branch. The full-size and river search results are measured on frozen plans. The value-network figures were read on a busy machine and are development results. None of it changes the default solver or the default player.

**Full-size trees (branch `bench-full`, `research/solver/fullsize.md`): measured.** Ten fresh heads-up 100bb flop trees, two flops for each of five shapes, 0.8 to 3.6 GiB in Riffle, four workers, 7 GiB cap. Plan and trees were frozen before any solve (`frozen/fullsize-plan.md`, `frozen/fullsize-fresh-10.json`); run once on 2027-01-01, 09:22 to 14:21 UTC. Raw records: `runs/bench/full-final/`; the lead recomputed the counts and ratios from `raw.ndjson`. Riffle is measured at `daaa1b9`, which adds one option to `main` (`--memory-mib`, default unchanged); without it Riffle refuses the three trees that need more than 2 GiB. Exploitability at equal time, longer budget, each solver's own report in % of pot, not re-scored:

| Tree, budget | Riffle | postflop-solver | postflop-solver 16-bit | TexasSolver |
|---|---|---|---|---|
| TXB01, 120 s | 0.076 | 0.252 | 0.276 | 4.180 |
| TXB02, 120 s | 0.028 | 0.120 | 0.137 | 3.339 |
| 3BPM01, 120 s | 0.013 | 0.075 | 0.058 | 1.596 |
| 3BPM02, 120 s | 0.012 | 0.053 | 0.062 | 1.393 |
| SRPM01, 120 s | 0.036 | 0.098 | 0.107 | 1.485 |
| SRPM02, 120 s | 0.014 | 0.038 | 0.040 | 1.004 |
| 3BPL01, 240 s | 0.127 | 0.609 | 0.583 | 7.203 |
| 3BPL02, 240 s | 0.149 | 1.025 | 1.120 | 7.743 |
| SRPL01, 240 s | 0.076 | 0.304 | 0.295 | 2.082 |
| SRPL02, 240 s | 0.009 | 0.035 | 0.034 | 3.981 |

- **Equal time: 10 wins, 0 ties, 0 losses** against postflop-solver (the primary result), and the same against its 16-bit mode and TexasSolver, at both budgets. At the longer budget postflop-solver's exploitability is 2.7 to 6.9 times Riffle's.
- **Time to 0.3% of pot:** Riffle reached it on all ten trees, postflop-solver on seven (taking 1.5 to 2.2 times as long), TexasSolver on none within the budget.
- **Memory is where a free solver is clearly better.** postflop-solver's 16-bit mode peaks at 0.61 to 0.63 of Riffle's memory for about the same strength as its own 32-bit mode. Riffle has no such mode. In 32-bit, postflop-solver needs 1.2 times Riffle's.
- No crash, timeout, memory kill or run more than 5% over budget by any solver. Root values agree in all 60 solver pairs.

Limits: ten trees, one observation each, one arm64 machine, four workers, this benchmark's own ranges and menus. Other programs used about 2.3 of the host's 10 cores at the start; load was not recorded between start and end.

**Real-time river search in the player (branch `player-search`, `research/player-search.md`): measured, not promoted.** Opt-in modes `search` and `search-candidate`; the default `match` is unchanged. The confirmation ran once, on a plan frozen before play (`frozen/search-confirm-plan.json`): 160 new deal seeds, two public 2026 opponents, both seats, 1,280 matches, search against the default player on identical deals.

| Opponents | Search wins | Default wins | Gain, points of match score | Chips, bb/100 |
|---|---|---|---|---|
| Both | 584 of 640 (91.2%) | 564 of 640 (88.1%) | +3.1 [+0.3, +5.9] | +4.5 [+2.1, +7.0] |
| Opponent 4 | 298 of 320 | 305 of 320 | -2.2 [-5.0, +0.6] | -1.4 [-2.1, -0.7] |
| Opponent 5 | 286 of 320 | 259 of 320 | +8.4 [+3.8, +13.4] | +10.4 [+5.6, +15.4] |

**The verdict is a fail:** the gain is above zero but under the +5 points required, so the default stays. Every other check passes. The gain comes entirely from opponent 5; against opponent 4 search loses chips. Search used 7.7 s of the 60 s clock on average and 35.1 s at worst; there was no timeout, illegal action or crash. In an earlier development duel, search won 8 of 20 matches against the default player itself (-0.9 bb/100). It is untested against a strong equilibrium-style 2026 opponent. The run was paused after 14 matches for machine load, before any result was read, and resumed on a quiet machine; the host became busy again near the end.

**Depth-limited solving with a value network (branch `value-net`, `research/solver/valuenet.md`).** Negative at this scale. On ten held-out turn trees the depth-limited solver with the network reached a median of 1.43% of pot (worst 4.06%) in about a second and did not improve with more updates; the exact solver given no more time reached 0.56%, and 0.010% in 5.4 s. With exact values in place of the network the same solver reached 0.73%. Peak memory was 4.4 MiB against 10.2 MiB. No flop network was trained.

