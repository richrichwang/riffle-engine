# Riffle benchmarks

[Download v3 reports, scripts and records](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Benchmarks-3.0.0.zip) · [Full source and policies](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-3.0.0.zip)

## 3.0.0

| Question | Evidence |
| --- | --- |
| Does the competition policy react to price? | [Pot odds](UPGRADES.md#pot-odds-in-a-concrete-hand), [action and transfer audits](competition/engine23/records/README.md) |
| How does it play against independent opponents? | [Methods and uncertainty](UPGRADES.md#official-mit-game), [168 initial matches](competition/engine23/records/matches.ndjson), [160 follow-up matches](competition/engine23/records/confirmation.ndjson) |
| Do later training stages or different clusters help? | [Training and arena controls](competition/engine23/README.md), [distribution fit](competition/cluster23/README.md), [earlier runs](TRAINING.md) |
| How well does it scale? | [Parallel work](POST-2.0.md), [MPI and offload checks](competition/engine23/distributed.md) |
| What do the new Hold’em modules support? | [Multiway coverage](research/table23/README.md), [continuation accuracy and speed](research/continuation23/README.md), [published reference checks](research/reference23/README.md) |

Each 1,000-hand match uses the official MIT 2026 game engine. Results against public opponents measure match wins and chips. The Hold’em studies below measure fixed-tree accuracy, runtime and memory in their original releases. These metrics answer different questions. There is no head-to-head result against an MIT champion or a commercial engine.

## 2.0.0 benchmarks

[Native engine and reproduction](research/solver/native20.md) · [Memory and threading diagnosis](research/solver/diagnosis20.md) · [Raw control trials](research/solver/rematch20.ndjson)

**Riffle completed more iterations on all 12 new four-thread clocks against [weston/OpenSolver](https://github.com/weston/OpenSolver) and used less native peak memory on every one of those clocks.** This is the heads-up Hold’em engine at revision `91580f6`. The similarly named Excel optimizer is unrelated. Riffle still gained less from adding cores when measured as a ratio of one-thread time to four-thread time including setup.

### Unseen games

The comparison uses 18 distinct trees in three six-game sets. Each set includes three flops and three turns. The [original freeze record](research/solver/freeze20.sha256) covers the release engine and the first two sets. We ran a later six-game validation after selecting a different worker wait setting. Board distributions, ranges and action trees differ between sets. Do not compare the two worker settings as if these were identical inputs.

The table counts games out of six in which Riffle did better. Lower exploitability means a stronger guarantee against a best response. An iteration updates both seats. Equal time uses the same setup-plus-training budget. Each process completes its current iteration, so actual time can exceed the budget. Scoring and export are extra. Detailed reports list actual clocks. All runs used a shared AMD EPYC 9V74 host.

| Opponent and panel | Workers | Lower gap, equal steps | Lower gap, equal time | More timed steps |
|---|---:|---:|---:|---:|
| [OpenSolver, standard](research/solver/blind20.md) | 1 | 5 | 5 | 5 |
| Same games | 4 | 5 | 5 | 6 |
| [Same games, extra eight-thread run](research/solver/eight20.ndjson) | 8 | 5 | 6 | 5 |
| [poker-flopsolve 0.5.0](research/solver/menu20.md) | 1 | 5 | 6 | 6 |
| [OpenSolver, new games with longer worker waiting](research/solver/dedicated20.md) | 1 | 5 | 6 | 6 |
| Same new games | 4 | 5 | 6 | 6 |

Each timed condition has one observation per game. Repeated thread counts use the same games. At four threads and one common budget per game, the two OpenSolver panels together gave Riffle lower exploitability on 11 of 12 games. At equal steps this was 10 of 12. The OpenSolver games used 32 flop or 48 turn updates and 3 s or 1 s respectively. Against poker-flopsolve the corresponding limits were 20 or 56 updates and 4 s.

### Where the advantage comes from

- **Native memory.** The earlier third strategy vector cost 34.32 MiB on Q♠ 8♦ 7♠. Compact prediction, reconstruction of one average column and shared showdown tables reduced peak RSS from about 132 MiB to 77.5 MiB. OpenSolver used 86.1 MiB on that single-thread run. On previously unseen four-thread fixed games, median peak RSS was 21.9% lower in the standard panel and 23.5% lower in the separate longer-wait panel.
- **Throughput.** Grouping independent work across betting histories reduced worker joins. On the three old development controls, Riffle went from one to five throughput wins out of six four-thread trials. OpenSolver retained the second Q♠ 8♦ 7♠ run, 558 iterations against 537. On the new standard panel, Riffle finished all six fixed jobs faster at four threads using the median of three trials.
- **Scaling.** The first run favored Riffle by 2.16× to 1.96×. [Three passes](research/solver/scaling20.md) reversed that result to 2.24× versus 2.51×. Subtracting setup gave 2.49× versus 2.53×. A [later experiment](research/solver/spin20.md) with `GOMP_SPINCOUNT=100000` improved the four-thread clock on every game. On [six further unseen games](research/solver/dedicated20.md) with that setting, Riffle scaled better in training, 2.93× versus 2.70×. Including setup gave 2.47× versus 2.68×. Serial setup, a serial first update, thread synchronization and variable host load matter on short jobs. Longer spinning costs CPU. On the [original turn at 180 steps](research/solver/native20.md#thread-count-sensitivity), Riffle averaged 2.41 seconds with eight workers versus 0.76 for OpenSolver. That was slower than Riffle's own one-worker average of 2.29 seconds. Neither configuration established a general scaling lead.
- **Accuracy.** The [turn and river discount experiment](research/solver/menu20.md) shows that retaining negative regret longer on both streets fixed A♥ 8♦ 6♥ 4♠ without a board-specific rule. At 56 updates Riffle moved from 8.2542 to 7.1242 against 8.1675 for poker-flopsolve. This was a development control.

### Losses on new games

| Board | Opponent | Condition | Riffle gap | Peer gap |
|---|---|---|---:|---:|
| Jc 3h 7s | OpenSolver | 32 updates | 0.829935 | 0.814447 |
| 3s 2s 4h 3h | OpenSolver | 48 updates | 0.709312 | 0.699419 |
| 5d 4d Jc | poker-flopsolve | 20 updates | 6.7112 | 6.6014 |
| 3h 7s Qh Ks | OpenSolver | 1 s, one thread | 0.165253 | 0.051143 |
| Tc Ah 2d 3s | OpenSolver | 1 s, four threads | 0.016144 | 0.012298 |

### Other engines and direct play

- [Shark 2.0](research/solver/peer20.md) uses public C++ solver modules. Riffle had lower exploitability on a flop and a turn at fixed steps and equal budgets. Replaying both seats against the actual Shark strategies gave Riffle +2.1478 chips per hand on Qh 9h 3h at 12 iterations and +0.5269 chips on 9s 8c 4s Tc at 32. The pot was 128. [Raw direct replay](research/solver/peer20-replay.ndjson).
- [kfg021’s C++ solver](research/solver/kfg20.md) lost both fixed and four timed comparisons on two related games. An upstream ordering issue affected seven identical-hand blocker corrections. Reordering a range preserved all deals and restored the uniform control. We added an input-order test to Riffle.
- [poker-flopsolve direct play](research/solver/cross20.ndjson) favored Riffle on both small prior controls at 32 steps and 500 ms. [The native guide](research/solver/native20.md) explains the replay, forecast precision check and a controlled experiment with the power-of-four averaging restarts used by b-inary’s Rust solver.

Direct play and exploitability answer different questions. No full-policy match against OpenSolver, matched commercial run or [MIT champion](research/solver/modern15.md) policy is included. The extra C++ comparisons cover limited examples. The results do not establish a worldwide ranking.

## Riffle 1.9.0 benchmarks

[Detailed results and reproduction](research/solver/native19.md) · [OpenSolver profile](research/solver/open19.md) · [Direct matches](research/solver/cross19.md) · [WebAssembly memory](research/solver/memory19.md) · [Cold latency](research/solver/cold19.md)

**At 60 iterations, native Riffle returned a lower exploitability gap on all three OpenSolver trees.** On a single logical CPU it also finished faster in all four fixed flop trials. The original Qs 8d 7s test is effectively tied at 12 seconds. OpenSolver has a substantial throughput advantage on four threads.

### Native Riffle vs OpenSolver 0.1.0

The gap is the average loss to a best response across both seats in chips per hand. Lower is better. Each game starts with a 60-chip pot. Times and timed gaps are means of two single-thread trials per board. The programs alternate order. Clocks include setup and training through a complete iteration, with scoring and export extra.

| Board | Gap at 60 steps, Riffle / OpenSolver | Seconds for 60 steps | Budget | Gap at budget, Riffle / OpenSolver |
|---|---:|---:|---:|---:|
| Qs 8d 7s | 0.03448 / 0.042 | 6.72 / 7.25 | 12 s | 0.01122 / 0.01125 |
| Ac Td 4h | 0.06733 / 0.096 | 9.84 / 11.24 | 12 s | 0.05170 / 0.07950 |
| Qs 8d 7s 2h | 0.22968 / 0.370 | 1.07 / 0.83 | 1 s | 0.22807 / 0.27300 |

- **Precision.** Reprinting the original flop's opponent scores with [extra digits](research/solver/rescore19.ndjson) revealed a split at 12 seconds. Both turn trials also split. The rainbow flop favored Riffle in both trials. These fixtures informed the schedules. Two runs on a shared host are weak evidence for small differences.
- **Speed.** Disabling exact suit symmetry in OpenSolver increased elapsed time 62% on the original flop. Riffle now trains 1,429 representative runouts there. A single process handles all three streets, using SIMD policy updates, forced checkdown matrices and batched terminal values.
- **Four threads.** OpenSolver finished faster in five of six fixed tests and completed more work in five of six [timed trials](research/solver/threads19.ndjson). Riffle retained the same 60-step gaps. An earlier threaded turn solve stalled for 8.66 s. The released Node wrapper limits worker spin waiting. Host scheduling can still delay completion.
- **Memory.** The native process peaked at about 132 MiB vs 86 MiB on Qs 8d 7s. Native training retains float32 regrets, normalized forecasts and averages. Jobs that need the smallest memory footprint should start with WebAssembly.

### Single-thread native Riffle vs poker-flopsolve 0.5.0

| Test | Riffle result |
|---|---:|
| Lower gap at equal iterations | 27 / 28 |
| Lower gap at matched training budgets | 28 / 28 |
| Faster at equal iterations | 28 / 28 |
| More iterations on the clock | 28 / 28 |
| Lower native-process peak RSS at equal iterations | 16 / 28 |

The [full panel](research/solver/match19.ndjson) uses 20–32 flop and 56 turn updates and budgets from four to 45 seconds. Median time through training fell 49.4% relative to the peer. The median iteration ratio was 2.01×. The remaining fixed loss was Ah 8d 6h 4s at 8.2542 vs 8.1675. Native Riffle had a lower gap on this game at 20 seconds. These were separate batches on a shared host with one observation per engine per limit. The comparison includes native C++ vs the peer’s WebAssembly path. Native RSS excludes the Node caller.

[Two additional small games](research/solver/cross19.md) used full strategy replay against poker-flopsolve in both seats. Riffle gained expected chips on both games after 32 steps and at 500 ms. The smallest edge was 0.001655 chip per 128-chip pot. These four results measure direct play. The wider panel measures exploitability.

### Other checks

- On six matching games native Riffle scored lower gaps than the [archived GTO Lab Rust results](research/solver/external18.md) at both limits. The old Jc 7c 2d Ts fixed loss reversed to 7.1234 vs 7.5691. No fresh GTO Lab run, commercial solver match or MIT championship bot match is included.
- [WebAssembly peak RSS](research/solver/memory19.md) was lower in 30 of 30 short paired trials against poker-flopsolve, a 13.9% median reduction across ten games. Riffle's raw strategy sums matched 1.8 in all 30 runs. Detaching a strategy can still cause temporary allocations.
- [Fresh river calls](research/solver/cold19.md) finished under 50 ms in 216 of 216 trials on each version. The 1.9 median was 6.74 ms alone and 15.57 ms under load. The unloaded maximum rose to 29.14 ms. These were 36 small river games at 512 steps. Larger games can take seconds.

## Riffle 1.8.0 benchmarks

[All boards and timings](research/solver/stable18.md) · [Fresh river latency](research/solver/fresh18.md) · [GTO Lab and OpenSolver](research/solver/external18.md) · [Summary script](scripts/stable18report.py)

Against poker-flopsolve 0.5.0, Riffle earned positive expected chips against the other strategy across both seats in every measured game. Lower exploitability measures protection against a best response. The two metrics can disagree. Each game has a 256-chip pot.

| Panel | Fixed positive EV | Mean edge | Lower gap | Timed positive EV | Mean edge | Lower gap |
|---|---:|---:|---:|---:|---:|---:|
| Original ten | 10/10 | +1.2238 | 10/10 | 10/10 | +2.1052 | 10/10 |
| Earlier six from 1.6 | 6/6 | +0.8219 | 6/6 | 6/6 | +1.6684 | 5/6 |
| Earlier six from 1.7 | 6/6 | +0.8962 | 6/6 | 6/6 | +2.1137 | 5/6 |
| Six new games | 6/6 | +0.6548 | 6/6 | 6/6 | +3.2938 | 6/6 |
| **All games** | **28/28** | **+0.9456** | **28/28** | **28/28** | **+2.2681** | **26/28** |

Riffle completed more updates on 22 clocks, tied on two and trailed on four. The original games use 32 flop or 56 turn updates and 20–45 seconds. Additional games use 20 flop or 56 turn updates and four seconds. Both engines finish the step crossing the training budget. Scoring and replay are extra. Only the last six games were new. One completed timing per pair on a shared host limits repeatability.

- **Speed.** On five flops, packed reduced median setup plus training time versus current compact by 15.6% at 3–8 updates and 4.9% at 32. At very low counts compact still had lower exploitability on three flops.
- **Memory.** Peak RSS fell against 1.7 on ten of ten games, by 17.3% at the median. The 1.8 default was below the peer on eight games, by 9.9% at the median of all ten. Short river averages reduce precision. The full strategy can still retain the training workspace.
- **Cold solves.** 215/216 native requests under 50 ms, including startup and reading the entire strategy. Each ran 512 updates and reproduced the 1.7 policy exactly. One loaded launch took 117 ms. This covers small river games.
- **Other engines.** Lower gap on five of six fixed and six of six timed games versus GTO Lab Rust, positive EV against two archived NumPy policies, and a default loss to OpenSolver at both limits on one separate custom flop. The evidence cannot support an overall commercial or tournament ranking.

## Riffle 1.7.0 benchmarks

[All 22 games, elapsed times and policy scores](research/solver/stable17.md) · [Peak and retained memory](research/solver/memory17.md) · [Fresh river requests](research/solver/fresh17.md)

Each cell compares Riffle with poker-flopsolve 0.5.0 on the same games, over both seats. Positive edge means Riffle earns chips against the peer. Lower exploitability means a better guaranteed result against a best response. Edge is in chips per 256-chip pot.

| Games | Equal updates, positive EV | Mean edge | Lower exploitability | Matched clocks, positive EV | Mean edge | Lower exploitability |
|---|---:|---:|---:|---:|---:|---:|
| Original ten | 10/10 | +1.2660 | 8/10 | 10/10 | +2.0573 | 10/10 |
| Six from 1.6 | 6/6 | +0.7028 | 6/6 | 6/6 | +1.7271 | 6/6 |
| Six new games | 6/6 | +0.8851 | 6/6 | 6/6 | +2.7279 | 6/6 |
| **All** | **22/22** | **+1.0085** | **20/22** | **22/22** | **+2.1502** | **22/22** |

- **Timing.** Both solvers finish the update crossing the clock. Riffle completed more updates on 18 of 22 games and tied on four. The ten short setup and training tests favored Riffle in all ten cases, with a median time reduction of 10.6%. Packed training still trails current compact mode on three of five short compiled flops.
- **Memory.** Peak RSS fell on 10/10 games versus 1.6. At the median, default peak was 10.1% above the peer. Optional `smallSums` was 9.7% below the peer. The default policy view keeps the training workspace live until detached or dropped.
- **Fresh river.** All 216 requests met 50 ms across 36 small games in a running process. A cold setup exceeded 50 ms once in 24 tries. The default trades some accuracy for scheduling headroom. Larger flops and turns take seconds.
- **Limits.** Only six games were new. Timed quality has one observation per pair on a shared machine. These results support a comparison with one implementation on these trees. They cannot rank all solvers or competition bots.

## Riffle 1.6.0 benchmarks

Riffle earned **positive expected chips in both seats combined on 16 of 16 games** against poker-flopsolve 0.5.0 at equal iterations, and again on matched training clocks. Each game counts once per limit. The comparison covers five original flops and five turns, plus three additional games per street. These are exact policy replays on selected games. They cannot establish an overall solver ranking.

| Panel | Limit | Positive EV | Mean edge in chips per 256-chip pot | Lower exploitability |
|---|---|---:|---:|---:|
| [Original](research/solver/stable16.md) | 32 flop or 56 turn steps | 10/10 | +0.9957 | 8/10 |
| Original | 20–45 s | 10/10 | +1.1208 | 10/10 |
| [Held out](research/solver/unseen16.md) | 20 flop or 56 turn steps | 6/6 | +0.6094 | 6/6 |
| Held out | 4 s | 6/6 | +1.5887 | 5/6 |

Training clocks include setup and stop after a complete update. Final scoring, policy export and replay are separate. Replaying the two policies immediately before the crossing step preserved positive edge in all ten original games, with a mean of +1.1470. All timing results include host stalls. One clock per game offers limited evidence about repeatability.

- **Speed.** In separate four-repeat tests Riffle was faster on 7/10 short workloads and 8/10 longer ones, with median relative times 2.5% and 15.7% lower. Short training alone was 2.4% slower. [Setup changes](research/solver/setup16.md) reduced median relative setup time by 54.5% against the preview.
- **Accuracy and memory.** [Packed prediction](research/solver/stable16.md) beat compact on all five flops and full prediction on four at 32 steps. It used the same training bytes as compact and a third less than full prediction. On the five short flops the median time ratio was 1.044 against compact and 0.840 against full prediction.
- **50 ms requests.** [Prepared Node reads](research/solver/deadline16.md) missed 0/432 deadlines. Preparation is separate and the returned policy predates the request. Background receipts were late 17/432 times. Calls waiting for a fresh attempt missed 11/216, down from 40/216 in the paired preview runs.
- **Scope.** [Commercial references](research/solver/external16.md) are published checkpoints. The [MIT study](research/solver/coverage16.md) tested two builds of one public entrant. Neither championship submission was available for a direct match.

[Archived 1.6 preview](research/solver/wide16.md) · [Previous schedule study](research/solver/schedule16.md) · [Reproduction commands](research/solver/stable16.md#reproduce)

# Riffle 1.5 benchmarks

**Riffle earned positive expected chips against poker-flopsolve on all ten games at equal iterations and nine at equal time.** Five flop and five turn starts use complete public runouts. The largest games reached 1,145,740 flop and 106,274 turn decisions. Results apply to the selected synthetic ranges, menus and budgets.

| Opponent and metric | Fixed iterations | Equal time budget |
|---|---:|---:|
| poker-flopsolve f32, positive Riffle edge | 10/10 | 9/10 |
| poker-flopsolve f32, mean Riffle edge per 256-chip pot | +0.830 | +0.715 |
| poker-flopsolve f32, lower Riffle exploitability | 9/10 | 9/10 |
| GTO Lab Rust WASM, lower Riffle exploitability | 5/6 | 6/6 |
| GTO Lab NumPy, lower Riffle exploitability | 2/2 | 2/2 |
| GTO Lab NumPy, positive Riffle edge | 1/2 | 2/2 |

![Riffle's expected return for both seats against poker-flopsolve on ten games](research/solver/wide15.svg)

The [wide report](research/solver/wide15.md) includes every time, loss and matchup. Riffle completed more steps on just four of ten poker-flopsolve clocks. The new schedule beat the previous one on exploitability on three of six fixed-step controls. Its forecast vector costs 50% more training-vector space. Clocked comparisons use one trial and stop after a complete update.

The [GTO Lab audit](research/solver/wide15lab.md) separates its Rust app from its NumPy reference. The Rust build exports only starting-street strategies, so we can report whole-game exploitability but cannot play out a full match. NumPy exported complete policies on two different games. Riffle’s fixed-step mean edge there was −0.00109 chips. The slow reference completed just three and four timed updates. Its large timed losses say little about the app.

## Small rivers

In the [small-game regression suite](research/solver/small15.md), the mean gap fell from 0.4943 to 0.1762 basis points of the pot on the eight original games at 500 updates. Two still trail 1.3. On 36 new boards the mean fell from 1.4784 to 1.0286 bp, with a −0.0264 bp average direct edge versus 1.4. One stalled 50 ms run dominated the short-clock average. All runs, including that result, are published.

## MIT Pokerbots

[Public 2026 bot matches and transfer tests](research/solver/modern15.md) cover three published policies and a separate experiment on 18 Hold’em turn openings. The competition player won 20/20 against James, 12/20 against Camello 3.1 and 13/20 against Camello CFR. The two Camello chip-rate intervals include zero. A lookup issue prevented the published CFR player from reaching its post-discard betting strategy. Neither championship bot was available to play.

## Archived 1.4 benchmark report

**Riffle reversed the 23 losses against GTO Lab at equal iterations.** We reproduced the exact original EVs, then tested the new solver on fresh boards. The main improvement came on opening bets and first responses. Keeping negative regrets longer worked when combined with a forecast of the next update. Either change alone lost ground on the controlled comparison.

| Riffle against GTO Lab NumPy | 1.3 positive | 1.4 positive | 1.4 mean edge | 1.4 mean exploitability |
|---|---:|---:|---:|---:|
| Original boards, 500 iterations | 1/24 | 24/24 | +0.536 bp | 3.220 bp |
| Fresh boards, 500 iterations | 3/24 | 24/24 | +0.680 bp | 3.394 bp |
| Fresh boards, 500 ms | 24/24 | 24/24 | +248.056 bp | 4.678 bp |

One basis point (bp) is 0.01 chips of a 100-chip pot. At 500 iterations, the fresh median edge was +0.374 bp. The largest board contributed +6.084 bp. Excluding it leaves a +0.445 bp mean across the other 23 boards. At 500 ms, Riffle completed an average of 679 iterations and GTO Lab completed 17. Timed results depend heavily on the implementation and hardware.

![Riffle 1.3 and 1.4 edge against GTO Lab on each of 24 fresh river boards](research/solver/river14.svg)

Riffle 1.4 also finished ahead on all 24 fresh boards against poker-flopsolve f32 at both budgets. On eight smaller sequence-form games, average exploitability got slightly worse than in 1.3. See [the controlled experiments, alternate budgets, clocks, limitations and raw records](research/solver/river14.md). Rebuild the chart with `python3 scripts/river14chart.py > research/solver/river14.svg`.

## Pokerbots

In the [historical competition tests](competition/winners/README.md), the 2017 adaptation went 95–85 against the author-identified winner after an initial 11–13 loss. It earned +1.90 bb/100 on the independent panel, with a paired interval of −4.46 to +8.30. The 2023 player went 39–1 against a prize entrant. The 2024 player went 19–1 against GTO Wizard AI’s sponsor bot. Different tournament rules, lead protection and opponent availability limit these comparisons. The 2025 and 2026 champion strategies were unavailable for play.

## Archived 1.3 benchmark report

The 2026 Pokerbots player tries to win a 1,000-hand match. The Hold’em solver measures expected value over every legal private deal in a specified game. We evaluate the two separately.

## Competition matches

Across 96 local matches with the pinned MIT 2026 engine, Riffle finished **88–8**. The player estimates ranges from discards and wager history, evaluates possible discards on shared future cards, and protects a lead when the remaining blinds cannot erase it. Each deal sequence was replayed from both starting seats.

| Opponent | Match record | Record with Riffle lead protection off | bb/100 with protection off |
|---|---:|---:|---:|
| Three MIT references | 60–0 | 60–0 | +2,391 to +2,838 by opponent |
| Public Agent-1.2 team entry | 16–4 | 16–4 | +318.1 |
| Independent public CFR+ | 12–4 | 9–7 | +1.3 |

The paired interval against CFR+ spans −30.3 to +26.9 bb/100. The majority of wins came against reference players. Only ten distinct deal seeds appear in these 96 matches. The actual champion and commercial products such as GTO Wizard were outside this evaluation. [Full match results, controls and limits](research/solver/pokerbots13.md) · [Run the matches](competition/README.md)

### Follow-up on large river calls

A separate test against CFR+ used eight fresh deal seeds in both seats, with lead protection off. The optional calling adjustment improved results on seven seed pairs, from +31.1 to +49.9 bb/100. Its paired improvement was +18.8 bb/100 with a descriptive 95% interval of +2.3 to +33.0. These 32 matches are separate from the 96-match record. Evidence on one opponent does not establish that tighter calls generalize to others.

## Hold’em comparisons

“Positive” counts boards or trials with positive expected value after swapping seats. The river tests average three timed runs for each board. Earlier streets have separate clock trials. One basis point (bp) is 0.01 chips per 100 in the starting pot.

| Test against poker-flopsolve f32 | Positive | Result |
|---|---:|---|
| 24 rivers, 500 iterations | 14/24 | +0.003 bp, interval includes zero |
| Same rivers, 500 ms | 21/24 | +2.006 bp, below v1.2’s +2.228 |
| 18 additional rivers, 1,000 iterations | 16/18 | +0.142 bp, mean gap 1.901 vs v1.2’s 2.599 |
| 12 prior large rivers, 1,000 iterations | 10/12 | +0.206 bp on reused boards |
| Four turns, 136 iterations | 4/4 | Lower exploitability than both v1.2 and the peer on each |
| Same turns, two 12-second runs each | 7/8 | The two draw-board trials disagreed |
| Two flops, 40 iterations, optional balanced start | 1/2 | Retained uniform start by default after the unseen flop regressed |

The NumPy implementation of GTO Lab won 23/24 river boards at 500 iterations. At 500 ms Riffle won 24/24, completing 651 iterations on average versus 16. The experiments price computation differently. A single long solve also beat the optional portfolio of two shorter solves at the same total iteration count.

- [River method, failures, LP check, intervals and raw data](research/solver/river13.md)
- [Full multi-street trees, strategy export cost and control replays](research/solver/wide13.md)
- [Constrained exploitation and historical forecasts](research/solver/exploit13.md). Riffle gained 1.53 chips per 100-chip pot on average over its unadapted policy against status3Bot on 36 unseen seat cases. A sudden switch from folding to calling cost 0.37 chips. The 10,000 public hand histories measure action predictions only.

## Archived 1.2 benchmark report

**At equal work, Riffle reversed its mean river deficit against poker-flopsolve f32.** The result repeated on larger trees, but uncertainty across those 12 boards is substantial. The new schedule also lost ground to v1.1 under a one-second deadline on those trees. Two turns and three flops extend the comparison to earlier streets.

## Results against poker-flopsolve 0.5.0 f32

An edge is expected chips per hand, scaled to a 100-chip starting pot. We switch seats, evaluate the complete policies across legal deals and average both seats. Positive boards count board means above zero, even for tiny values. Each board gets equal weight. Turn results below are halved from the published 200-chip fixtures. Timing tests use the same target for both engines and allow a complete iteration to finish.

| Test | Public decisions per board | Iterations each | Edge | Positive boards | Clock each | Edge | Positive boards |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Original rivers](research/solver/refined.md) | 12–14 | 1,000 | +0.000240 | 22/24 | 160 ms | +0.000781 | 23/24 |
| [Larger rivers](research/solver/river12.md) | 96–156 | 1,000 | +0.000814 | 9/12 | 1 s | +0.009684 | 11/12 |
| [Turns](research/solver/turn12.md) | 16,838 | 64 | +0.17456 | 2/2 | 15 s | +0.00567 | 1/2 |
| [Flops](research/solver/flop12.md) | 327,232 | 40 | +0.05791 | 2/3 | 60 s | +0.16988 | 2/3 |

River clocks include setup and training, with final EV and best responses reported separately. Turn and flop clocks include final scoring and strategy export. The river timings use three runs per board, turns one and flops two in reversed order. Five of six timed flop pairings were positive. On T♣ 5♣ 3♣ the slight loss in the second pairing outweighed the first win. The largest difference between actual flop clocks was 2.26%. Exact replay removes dealt-hand variance, while the sample of boards, chosen ranges and system load still matter. These synthetic ranges model partial frequencies. Commercial products and MIT tournament bots were outside this test.

## What improved and where it breaks

- **At 1,000 iterations**, the old panel's edge moved from −0.000019 to +0.000240 chips against f32 and from −0.000074 to +0.000213 against GTO Lab NumPy. The [eight controlled combinations](research/solver/refined.md) show why discounting both signs of regret mattered. Those 24 boards were used during development.
- **On the 12 new rivers**, both seats have seven opening sizes and three raise sizes, with up to three raises. The mean f32 edge moved from −0.001261 to +0.000814, with a board bootstrap interval of −0.001666 to +0.003034 for v1.2. Mean exploitability fell 14.8% versus v1.1. Under the one-second clock, the v1.2 edge was positive with an interval of +0.002677 to +0.014208 but smaller than v1.1’s +0.010285. Against GTO Lab NumPy at equal iterations the mean was positive and the median negative.
- **The connected turn reversed.** Riffle won on J♥ 8♥ 5♠ 7♠ at 64 iterations and lost under the clock. Replaying both solvers at 136 iterations confirmed the loss. The largest change versus the old update came from hands with three of a kind.
- **More flop decisions expose two costs.** J♥ 8♥ 5♠ turned from a small fixed-pass win into a small loss despite a better best-response gap than the peer. On T♣ 5♣ 3♣, expanding the strategy for export took 4.62 seconds. The [flop report](research/solver/flop12.md) separates training from that cost.

[![The two selected river games show sharp temporary losses at different iteration counts](docs/river12-stress.svg)](research/solver/river12.md#what-happened-on-larger-trees)

These two boards were chosen after the initial runs to investigate losses. The [recorded checkpoints](research/solver/river12-stress.ndjson) show why a single endpoint can mislead. Rebuild this image with `node scripts/river12-chart.mjs`. The new river safeguard remembers a complete policy at powers of two from iteration 1,024. Earlier fluctuations and the wide games remain unprotected.

---

# Historical results for Riffle 1.1

**Riffle 1.1 earned positive seat-swapped EV on all six timed flops and all 24 river board averages against poker-flopsolve f32.** The improvements are specific to the matched games and clocks. Riffle still lost some river runs, and its mean river edge was negative when the solvers received equal iteration counts.

## Full flop search

[![Complete passes per second and paired EV for six full flop games](docs/flop-timing.svg)](research/solver/flop11.md)

Regenerate the figure with `node scripts/flop-chart.mjs`. The [profile and complete report](research/solver/flop11.md) include the raw outcomes, controls, all six orders of street substitution and independent policy replays.

- **Speed.** On the six boards the median ratio of completed passes per second was 4.25× versus the released v1.0 package and 1.24× versus poker-flopsolve 0.5.0 f32. Each run used one worker with setup, evaluation and policy export charged to the clock. The slowest relative result was Q♠ 7♠ 2♠, where the peer completed 168 passes to Riffle's 159.
- **Accuracy.** Equal-weight mean exploitability fell from 2.05399 to 0.17451 chips per 100-chip pot. The peer averaged 0.32527. Riffle was lower on five boards. On Q♠ 7♠ 2♠ the peer had the lower gap and Riffle won by just 0.00129 chips.
- **Cross-play.** The mean edge against the same peer policies rose from −0.77064 to +0.09272 chips. K♠ 9♦ 3♣ contributed over half of the total gain above zero. Four boards had appeared during development. A♦ T♦ 4♠ and 8♣ 7♦ 6♥ were fresh and both were positive.
- **Timing limits.** Every engine received the same target per board. The longest and shortest actual times differed by 0.52–3.53%. No board was dropped. The study uses one timing trial per board with one stylized pair of weighted ranges and fixed one-size menus. Extra pressure from competing host processes can change the outcome. Full enumeration here means every private combination and legal ordered board within that betting tree.

**Clock sensitivity.** We froze Riffle's policies and gave the peer [5% more passes, rounded up](research/solver/flop11-sensitivity.ndjson). The mean edge fell to +0.07625 chips. The tiny Q♠ 7♠ 2♠ win turned into a loss of 0.00067 chips. The other five stayed positive. This is a sensitivity check at specified iteration counts.

## River decisions

| Opponent | Riffle edge at a 160 ms deadline | At 1,000 iterations each |
| --- | ---: | ---: |
| poker-flopsolve f32 | +0.000601 | −0.000019 |
| poker-flopsolve f64 | +0.006494 | −0.000019 |
| GTO Lab NumPy | +0.268284 | −0.000074 |

Units are chips per 100-chip pot, with equal board weight after averaging three timed repetitions. These clocks include game setup and training. All engines stop after a completed iteration. The [24-board river report](research/solver/river11.md) separately lists end-to-end times with exact evaluation, uncertainty intervals and every loss. GTO Lab's NumPy implementation is a reference backend. These timings do not cover its Rust engine.

With equal work, high cards and one-pair hands explained 73.7% of the original f32 deficit under the reported substitution order. In-position decisions facing bets were the largest single category. Both folds and calls contributed. Weighting later iterations more heavily and reusing unchanged policy rows improved direct results under a clock. Mean timed exploitability remained close to the original adaptive solver and increased by 0.16%. Losing seven individual f32 runs out of 72 is consistent with winning all 24 board averages.

## Why compressing a policy can make it win

A best response maximizes the opponent's gain at every information set. A fixed solver opponent can miss those gains. The [MIT Pokerbots study](research/solver/mit11.md) found that removing very low-frequency choices could improve paired EV against the source policy while increasing its exposure to a best response. The [shipped codec](research/solver/packed.md) checks both quantities. The 12 binary files totaled 36,924 bytes versus 1,132,368 bytes for the original double-precision tables. Each seat retained at least 99% of both values. Mean exploitability grew to 0.24757 chips from 0.01265 chips.

The MIT teams and GTO Wizard's competition entry played other variants. No result on this page represents a game against them, the GTO Wizard commercial solver, PioSOLVER or a real-money player pool.

---

# Historical results for Riffle 1.0

**Riffle's clearest advantage is its ability to measure how much a simpler strategy costs.** The default river solver reached a smaller average best-response gap than two external solvers on a 24-board comparison. Its direct EV against both was slightly negative. On the flop, Riffle still took substantially longer per iteration. The compression tests also show a limit of the 99% target. It protects a share of the pot, which may be much larger than a player's profit margin.

## Can the small strategy defend itself?

| Test | Result | What the result covers |
| --- | --- | --- |
| [12 weighted rivers](research/solver/playbook.md) | 7,622 hand instances → 359 shared plans. JSON shrank 23.8×. | Both seats on every board passed both 99% checks after serialization. Mean exploitability rose from 0.01135 to 0.49605 chips. |
| [Exact river optimization](research/solver/minimum.json) | Five groups required for 85 hands on K♠ 7♥ 7♦ 4♣ 2♠ | Consecutive showdown-strength intervals with one mixed action plan per interval. HiGHS ruled out four under both EV constraints. The portable heuristic used six groups here. |
| [18 held-out preflop depths](research/solver/preflop.md) | 36/36 charts within 0.005 BB per seat | Separate integer optimization confirmed minimal pure interval counts. At 10 BB there are 14 jam ranges and 8 call ranges. Neural inference averaged a 0.000022 BB gap in this jam/fold game. |
| [JsPoker status3Bot](research/solver/native-bot.md) | +7.0771 chips full, +6.9861 compressed | The unmodified published decision routine played 16 river subgames with both seats swapped. Compression kept 99.84% of gross EV and 98.71% of the incremental edge. |

For each seat the EV test uses the fixed solved opponent. A second test recomputes an unrestricted best response within that exact tree, then compares the resulting floor to the original floor. Neither one certifies profit against an arbitrary new opponent, every individual hand or a real tournament. The status3Bot study includes a check-call control from the MIT starter. MIT champions, GTO Wizard and PioSOLVER were not benchmark opponents. The [earlier design comparison](research/solver/competition.md) covers those projects and public bot write-ups.

## Realistic range sizes on the river

The [three weighted range templates](scripts/panel.mjs) model big blind versus button, big blind versus cutoff and a three-bet pot. They include partial frequencies, card removal, three opening sizes and at most one raise to all-in. Initial stacks behind are 200, 300 and 125 respectively. These are deliberately broad synthetic inputs. No actual player logs or commercial hand charts were used. They are not posterior ranges inferred from the specific line on a prior street.

The comparison spans **54 distinct boards** drawn in three stages. The final 24 have **154–505 hands per seat** and 2,439,961 compatible hand pairs. Hand pairs are weighted within each board. Each board gets equal weight. Edge is Riffle's mean earnings over both seat assignments minus half the starting pot. Gap is mean best-response gain over both seats. Smaller is safer. All postflop values below are chips per 100-chip starting pot. “Positive” counts boards with a strictly positive paired edge, however small.

### Final 24 boards, 1,000 updates per engine

| Reference | Reference mean gap | Riffle adaptive mean gap | Riffle lower gap | Mean edge vs reference | Positive |
| --- | ---: | ---: | ---: | ---: | ---: |
| poker-flopsolve 0.5.0 f32 | 0.004822 | 0.003389 | 16/24 | −0.000334 | 1/24 |
| poker-flopsolve 0.5.0 f64 | 0.005164 | 0.003389 | 16/24 | −0.000304 | 1/24 |
| [GTO Lab, NumPy reference](https://github.com/alfredzimmer/gto-lab/tree/1a5b8bc75efbc004779bc3af0e44186a972b4d79/solver) | 0.003988 | 0.003389 | 23/24 | −0.000450 | 0/24 |

Riffle's head-to-head loss against GTO Lab was about 0.00045% of the pot. The [underlying records](research/solver/final.ndjson) label the uninterrupted adaptive baseline as `previous`. Its edge vector is ordered by opponent, first the split-budget experiment, then poker-flopsolve f64, then GTO Lab. The [timing rerun](research/solver/river-budget.ndjson) includes f32 and the same adaptive baseline. All reported peer implementations are single-worker. GTO Lab uses its Python reference implementation. No performance claim is made for its native Rust or browser build.

### Why lower exploitability can still lose head-to-head

The adaptive setting selects the better worst-case policy per seat from two averages of the same trajectory. A fixed opponent may expose a different weakness. Reweighting the very same 1,000 alternating updates toward recent actions reversed the direction of direct EV against poker-flopsolve f32 on most boards. The average gap got worse. Adding another 250 adaptive updates also changed the result.

| Configuration | Sum of median board times | Mean gap | Mean edge vs f32 at 1,000 | Positive |
| --- | ---: | ---: | ---: | ---: |
| Riffle adaptive, 1,000 | 2.431 s | 0.003389 | −0.000334 | 1/24 |
| Riffle recent, 1,000 | 2.364 s | 0.004104 | +0.000094 | 20/24 |
| Riffle adaptive, 1,250 | 3.016 s | 0.002299 | −0.000007 | 11/24 |
| poker-flopsolve f32, 1,000 | 3.272 s | 0.004822 | — | — |
| poker-flopsolve f64, 1,000 | 9.373 s | 0.005164 | −0.000031 | 12/24 |

At 1,250 adaptive iterations the gap was lower than both peer precisions on **24/24 boards**. That is a follow-up using more iterations and similar aggregate elapsed time to f32. There was no enforced time cutoff per board. The timings use one warm-up followed by three rotating timed runs per board with setup, EV and best responses. Extraction and cross-play are excluded. The same shared Linux AMD EPYC 9V74 environment ran Node 24.24.0. Other loads and hardware change timing.

### Two failed attempts to improve the default

- [Initial 12 boards](research/solver/matched.ndjson), seed 973411, 500 iterations. Adaptive had mean gap 0.01135 and mean edges of −0.000423 vs poker-flopsolve f64 and −0.002029 vs GTO Lab. A search over discount and averaging exponents on these boards suggested 1.35 and 5, called balanced. It also worked on a [separate native batch](research/solver/native.md).
- [Next 18 boards](research/solver/holdout.ndjson), seed 815177, 500 iterations. Balanced had a lower gap than poker-flopsolve f64 on 10 but had a mean gap of **0.02781**, compared with 0.01259 for the peer and 0.01113 for adaptive. A few boards dominated the losses. On 7♦ 2♥ Q♦ 3♣ 3♦ the balanced gap was 0.10774 vs 0.00719 for the peer. This makes it unreliable as a general default.
- [Final 24 boards](research/solver/final.ndjson), seed 661207. To contain that risk, a second experiment divided the 1,000-iteration budget between two 500-iteration solves and took the safer seat from each. The replay confirmed the better of the two floors per seat. The **split** still lost to one uninterrupted adaptive run on all 24 gaps, averaging 0.009432 versus 0.003389. It also lost all 24 direct matches against each external peer. Choosing better seats could not recover the training rounds lost by restarting. Both experiments remain opt-in. The CLI uses uninterrupted adaptive solving by default.

The [native C++ batch](research/solver/native.md) ran 16 independent spots in 305 ms with four threads versus 939 ms with one. This 3.08× improvement is batch throughput. It does not parallelize one betting tree.

## Wide flops and the remaining speed problem

The [four-board study](research/solver/wide.md) compared 48 full passes per engine, including every legal ordered turn and river for each private deal, with poker-flopsolve f32. The largest spot had 734 × 981 combos and 659,293 legal private pairs. It needed 717 MB for Riffle's training tables alone. Each street used a small betting menu. OOP checked the flop and there were no raises.

- Riffle had the smaller gap and positive direct EV on three of four flops. Its mean gap was 0.46186 vs 0.50608 chips, with +0.00851 paired EV. Across the four runs it needed 245.36 seconds vs 149.04 seconds.
- On A♥ 8♥ 4♥, changing the opponent's strategy one street at a time attributed −0.01885 chips to the flop, −0.01784 to the turn and +0.00447 to the river. The decomposition depends on substitution order. Improving only river play would miss the largest losses.
- In a [separate near-time control](research/solver/wide-budget.ndjson) on J♥ 8♥ 5♠, the peer ran 96 iterations in 46.17 seconds while Riffle ran 48 in 44.98. Riffle's paired edge reversed from +0.01276 to **−0.16199 chips**. Riffle's wide traversal still runs in JavaScript with typed arrays. The C++ river batch path cannot speed up its internal branches.

## Reproduce v1

The external GTO Lab code runs separately. Clone the pinned version next to the engine, review it and point Python at its solver. The tests used Python 3.12, NumPy 2.3.5 and SciPy 1.17.0. Native tests require C++17. The [bot adapter](research/solver/native-bot.md) has a separate pinned source check.

```sh
npm ci
python3 -m pip install numpy scipy
git clone https://github.com/alfredzimmer/gto-lab.git ../gto-lab
git -C ../gto-lab checkout 1a5b8bc75efbc004779bc3af0e44186a972b4d79
export PYTHONPATH="$PWD/../gto-lab/solver"
node --import tsx scripts/matched.mjs
node --import tsx scripts/matched.mjs --holdout
node --import tsx scripts/matched.mjs --final
node --import tsx scripts/river-budget.mjs
npm run study:playbook
npm run study:native
npm run study:wide
python3 scripts/preflop-milp.py --all
```

Each external river adapter checks ranges, weights, actions, player order and terminal payoffs. Arena replays the policies in both seat assignments. An additional pairwise evaluator in the three-way comparison checks solver values without using the optimized hand sweep. The largest observed EV or gap discrepancy for those three-way runs was below 2 × 10⁻¹³ chips. The data measure expected values on specific trees. Board samples are small and all three panels reuse range templates.

---

# Earlier v0.5 results

Riffle 0.5 has two useful measures of strategy quality. **Paired edge** tells you what the strategy earns against a particular opponent when it plays both seats. **Exploitability** tells you how much a perfect response can extract if it learns your policy. The two often disagree, especially on wide river ranges.

## Results against poker-flopsolve 0.5.0

The table uses the 64-bit, single-worker peer. Each comparison uses the same pot, effective stack, ranges, card removal, bet menu, raise cap and iteration count. An evaluator integrates all compatible private deals, public continuations and action probabilities. Swapping the policies between seats keeps the deal distribution fixed. Results are expectations under these policies. There is no sampling noise from dealing random hands within a board.

**Every EV in this table is normalized to chips per 100-chip starting pot.** Positive edge favors Riffle. Smaller exploitability favors the corresponding strategy. Each board receives the same weight.

| Panel and Riffle option | Updates | Positive edge | Mean edge | Riffle exploitability | Peer exploitability |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Flop](research/solver/flop-study.md) · standard | 40 | 8/10 | +0.06170 | 0.46854 | 0.85714 |
| Flop · adaptive | 40 | 8/10 | +0.07880 | 0.46291 | 0.85714 |
| [Turn validation](research/solver/turn-study.md) · classic | 100 | 6/8 | +0.002333 | 0.109458 | 0.120865 |
| Turn validation · warm | 100 | 6/8 | +0.003224 | 0.092940 | 0.120865 |
| Turn validation · classic | 500 | 5/8 | −0.000019 | 0.004504 | 0.005898 |
| [River exploration](research/solver/river-study.md) · adaptive | 500 | 10/32 | −0.000654 | 0.007742 | 0.011647 |
| River validation · adaptive | 500 | 7/16 | −0.000133 | 0.007311 | 0.010800 |
| River validation · budgeted | 500 | 11/16 | +0.000256 | 0.007751 | 0.010800 |
| River validation · recent | 500 | 15/16 | +0.000514 | 0.009058 | 0.010800 |

The two validation panels use new boards with previously tested betting and range templates. The flop panel is diagnostic and includes two stacks on the same board. The 32 plus 16 river boards cover 2,490,908 compatible private-hand pairs. These are weighted scenarios in 48 games, not millions of independent matches. The 15/16 result is extremely close to even in absolute chip value.

## Where the strategies lost

- **River, wide ranges.** Riffle’s adaptive profile was safer on all eight wide exploration boards and lost all eight direct matches. Replaying the same training trajectory while changing the weight of late iterations improved the matchup. The recent policy gives up some protection. The budgeted mode caps this sacrifice per seat. See [decision attribution and holdout tests](research/solver/river-study.md).
- **Turn, slow early convergence.** In one 7♦ K♥ A♠ T♥ game, allowing the opponent to adapt on the turn accounted for 0.4285 of the 0.6999-chip normalized gap. Discounting early regrets more aggressively reduced the total to 0.3217, still behind the peer’s 0.2588. Across the validation panel, the warm schedule improved the 100-update result and slightly worsened the mean gap by 500 updates.
- **Flop, a turn betting error.** Both direct losses occurred on A♥ 8♥ 4♥. With 150 behind, Riffle shoved too often against this opponent after a half-pot bet and call. Disabling suit reuse preserved the loss. With 50 behind, faster averaging reduced the gap from 0.01044 to 0.00329 chips. The peer reached 0.00093. [Street-by-street replay](research/solver/flop-study.md) shows what changed when each engine received more iterations.
- **Independent equilibrium test.** On eight small river fixtures an independent [linear program](research/solver/lp.md) solved each seat’s optimization problem separately. Against this particular equilibrium, Riffle adaptive gave up more than the peer in seven cases despite a lower average worst-case gap. This is a second reason to report both metrics.

## Choosing a setting

- For a conservative river comparison, use `solveRiverAuto(spot, 500, { averaging: 'adaptive' })`. This is the reference used in the report. The low-level API without options retains its original quadratic averaging.
- For a controlled trial of later weighting, add `recencyBudget: spot.pot * 0.000025` to the adaptive river options. This allows up to 0.0025 chips of additional worst-case loss per seat in a 100-chip pot **at that checkpoint**. It does not guarantee a gain against another opponent. The `recent` and `cubic` options use fixed exponents without this check.
- For a small turn iteration budget, compare `schedule: 'warm'` with the default `'classic'`. For a flop solve with memory to spare, compare `averaging: 'adaptive'` against the default `'standard'`. These are opt-in changes. Keep the achieved gap and actual iteration count with every result.

## Reproduce

From a clean checkout with Node 24.24 or newer, run `npm ci`. The raw records are checked in. `npm run study:report` checks and summarizes river results without retraining.

```sh
node --import tsx scripts/river-study.mjs > replay.ndjson
node scripts/river-study-report.mjs replay.ndjson
node --import tsx scripts/compare-turn.mjs 500 --study --validation
node --import tsx scripts/compare-flop.mjs 40 --study
node --import tsx scripts/compare-flop.mjs 40 --study --adaptive
```

[River records](research/solver/river-study.ndjson) · [Turn records](research/solver/turn-study.ndjson) · [Flop records](research/solver/flop-study.ndjson) · [LP records](research/solver/lp.ndjson)

The [earlier speed test and design comparison](research/solver/competition.md) covers GTO Wizard, PioSOLVER, MIT Pokerbots, LinkedIn and GitHub projects. Only poker-flopsolve was run as an external solver in these paired matches. The LP is a mathematical reference. We do not claim a result against commercial solvers or competition bots. The paid tools, real-time tournament rules and broader card and bet distributions are outside this test.
