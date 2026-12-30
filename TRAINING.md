# Earlier Riffle training runs

**Keep `match` as the competition default.** This report covers a resumable self-play trainer, compressed playbooks, an updated analysis engine and experimental policies. The 3.22 billion-hand policy beat earlier checkpoints. In a larger independent match test, the existing competition player won 90 of 96 matches, ahead of the selective version's 86. For the current price-aware trainer, see [the v3 report](UPGRADES.md).

## What trained

[Training log](competition/train22/training.ndjson) · [Implementation and commands](competition/train22/README.md) · [Independent deal evaluation](competition/train22/arena.ndjson)

The C++ trainer learns preflop bets, both ordered public discards, and postflop bets through the river in 2026 Toss or Hold’em. It uses outcome-sampling Monte Carlo CFR+ with action baselines, a restricted betting menu, and buckets that merge some distinct histories. The trainer sees ten distinct cards per deal. Each decision uses only that player's private cards and public observations.

| Count in the supplied checkpoint | Value |
|---|---:|
| Sampled training trajectories | 3,221,225,472 |
| Decisions | 19,252,550,175 |
| Individual public discards | 3,724,793,104 |
| Showdowns | 658,493,208 |
| Synchronized strategy updates | 12,288 |
| Internal training time across four stages | 437.44 seconds |
| Aggregate training rate | 7.36 million trajectories/s |
| Peak process memory | 74.4 MiB |

A trajectory can end in a fold. The counter includes exploratory actions. No pilot, timing trial, separate Hold’em exercise or evaluation match is counted toward the checkpoint. The run represents about **0.107% of three trillion**. At the full run's average rate, three trillion trajectories would require about 4.7 days of continuous compute, assuming unchanged performance. The counter accepts targets through 10¹⁵. A larger target alone makes no prediction about strength.

Each comparison below used two million paired deals from a separate random stream, playing each deal in both seats. The comparisons share evaluation deals. The arena uses the unrounded average policy, a uniform fallback on untrained rows and the training menu without any lead protection. A positive score favors the final checkpoint. SE is the standard error across deal pairs.

| Earlier checkpoint | Final policy edge in big blinds per 100 hands | SE |
|---|---:|---:|
| 1,048,576 | +447.85 | 2.35 |
| 67,108,864 | +93.84 | 1.41 |
| 1,073,741,824 | +13.96 | 0.83 |

These scores measure how the checkpoints play against one another. They leave the full game's exploitability unknown.

## What happened against independent bots

Each match used the pinned [MIT engine and public opponents](competition/pins.json), two starting seats per seed and 1,000 hands per match. An opponent is a public team entry called Agent-1.2 or an independent CFR+ bot. Neither is a championship bot. Across the three panels, a total of 416 matches reused 40 distinct deal sequences. Matches on the same sequence are correlated. The final panel uses new deals against the same two opponents.

| Panel | Independent seeds | Original | Learned | Hybrid | Blended | Selective |
|---|---:|---:|---:|---:|---:|---:|
| [Initial](competition/train22/matches.ndjson) | 8 | 31/32 | 14/32 | 28/32 | 29/32 | — |
| [First selective test](competition/train22/held.ndjson) | 8 | 26/32 | 11/32 | — | — | 28/32 |
| [Confirmation](competition/train22/confirm.ndjson) | 24 | 90/96 | — | — | — | 86/96 |

The standalone table served 59,303 of 60,216 initial queries. It raised 6,927 times against Agent-1.2 versus the original's 1,869. It often put too much at risk. Against the independent bot it also lost substantial amounts in hands that stayed below half a stack. These are diagnostics. Changing an early action changes which later situations are reached.

The hybrid hands post-discard play to an adaptive policy. The selective mode restricts table interventions to close discards and small wagers, preserves the baseline's value raises, and includes final-hand recovery. It changed 3,326 decisions in the confirmation panel. Against Agent-1.2 it went 46–2 versus 47–1. Against CFR+ it went 40–8 versus 43–5. Resampling paired seeds gives descriptive 95% intervals for selective minus original chip rate of −3.1 to +1.1 and −11.7 to +6.6 big blinds per 100 hands. Neither establishes an improvement. The largest Riffle clock charge in this panel was 4.94 seconds for a 1,000-hand match. [Reproduce the comparisons](competition/train22/README.md).

## Capacity and scaling

The old four-worker examples were benchmark settings. The previous native API cap was 64. The trainer and the updated native Hold’em API allow **1–256 CPU workers**. The trainer supports that range per MPI rank. Native river batches default to available CPUs bounded by batch size and 256. For a single native flop or turn solve set `threads` explicitly. The default is one. The wide solver now checks that OpenMP actually provided the requested team.

The test host exposed nine logical CPUs on an AMD EPYC 9V74. Four rotated trials per combination used 16,777,216 hands each. Timings count training and checkpoint writes and exclude process setup. Numbers below are median millions of trajectories per second. Shared host load varied substantially. The second series follows the addition of sparse buffers for larger teams. Both series used dense buffers at four and nine workers.

| Series | Hands per update | 4 workers | 9 workers |
|---|---:|---:|---:|
| [Initial](competition/train22/sustained.ndjson) | 262,144 | 7.75 | 6.61 |
| Initial | 1,048,576 | 8.46 | 11.46 |
| [Final build](competition/train22/sustained-final.ndjson) | 262,144 | 5.08 | 8.18 |
| Final build | 1,048,576 | 6.52 | 8.47 |

The larger batch gives four times fewer updates at fixed hand count. Use 262,144 to reproduce the bundled training. The [short trials](competition/train22/scaling.ndjson) also show a case where four workers beat nine. Core count, batch size and machine load all matter.

The original 256-worker process was killed during a dense run. The new default above 32 workers allocates update pages on demand. The same 128-worker job dropped from [846.5 MiB](competition/train22/oversubscribed.ndjson) to [110.4 MiB](competition/train22/max-team.ndjson) with byte-identical state. The 256-worker path ran a fresh batch at 144.1 MiB and separately resumed the bundled checkpoint for four updates at 156.9 MiB. These are oversubscription checks on nine CPUs. Memory grows with the number of rows visited per worker.

The separate Hold’em engine repeated three earlier flop control trees three times at 32 iterations in each configuration. Per-tree median training times yielded median speedups of [3.25× and 5.26×](research/solver/native-scale22.ndjson) over one worker at four and nine requested workers. A [second run with team verification](research/solver/native-checked22.ndjson) measured **3.32× and 4.41×**. EV, both best-response floors and exploitability matched at all worker counts. These are within-engine controls on known trees.

[Distributed training](competition/train22/README.md) sums all rank updates before clipping regrets. Two local MPI ranks with one thread each matched a two-thread checkpoint exactly. Regrouping sums can change the strategy. The accelerator kernel passed a CPU-host parity test. Real GPU throughput and multi-machine scaling remain unmeasured.

## What else is usable

| Component | Measured outcome | Boundary |
|---|---|---|
| [Policy compression](competition/train22/certificate.json) | 96,341 bytes versus a 1,697,280-byte dense double table including unreachable rows. The conservative rounding bound is 0.0999563 chip per hand, rounded up. | Applies to additional worst-case loss per seat with the same abstract menu and fallback. No absolute equilibrium guarantee or 99% EV claim. |
| [Exact response audit](competition/train22/response.ndjson) | Eight restricted chance games. Largest observed additional loss due to compression was 0.001240 chip. | Tiny supports make the underlying strategy vulnerable to distribution shift. Full-deck best responses are unresolved. |
| [Betting history and match utility](competition/belief22/README.md) | History improved revealed-pair log loss by 0.13 and 0.61 bits on a separate four-seed pilot. | Showdown observations are selected. Future chip swings use a normal approximation. |
| [Neural turn values](research/value22/README.md) | 12.54× median speedup over iterative DCFR on 60 held-out turns. 99.23% weighted call/fold agreement with a linear-programming reference. | Heads-up fixed-range closing call, check/shove rivers. A separate fallback reached 99.98% agreement by re-solving 7.77% of hand mass. |
| [Two to nine seats](research/preflop22/README.md) | Weighted ranges, blockers, unequal stacks, raises, short all-ins and side pots. Six seats covered 44.64% of rows after 40M deals. Nine-seat jam-only coverage reached 32.32% after 20M. | All postflop actions are checks. Most larger-game rows remain unvisited. |

## Reproduce

Use the repository's Node dependencies, Python with NumPy and a Linux C++17/OpenMP toolchain. See each linked component for the optional fitting and evaluation dependencies. The first command checks the stored results and policy with only Python's standard library. Add the checkpoint argument to verify the bound against the original probabilities. The last command can take a prepared competition cache path to add official-engine tests.

```sh
python3 competition/train22/verify.py
python3 competition/train22/verify.py --checkpoint ../Riffle-3B.ckpt
node --import tsx --test --test-concurrency=2 research/solver/*.test.ts
bash scripts/check-training.sh
```

To repeat the long training series on a Linux machine with at least nine available CPUs, use the same compiler and CPU family for the closest numerical comparison. The runtime scheduling and compiler can change floating-point results. The training seed is 22022027. The original process was bound to CPUs 0–8. The test runner uses a distinct evaluation seed.

```sh
make -C competition/train22
d=build/train22
export OMP_PROC_BIND=true OMP_WAIT_POLICY=active
"$d/train" --threads 9 --batch 262144 --seed 22022027 --every 256 --hands 1048576 --out "$d/1048576.ckpt"
prev=1048576
for hands in 67108864 1073741824 3221225472
do
  "$d/train" --threads 9 --resume "$d/$prev.ckpt" --every 256 --hands "$hands" --out "$d/$hands.ckpt"
  prev=$hands
done
for rival in 1048576 67108864 1073741824
do
  "$d/arena" "$d/3221225472.ckpt" "$d/$rival.ckpt" 2000000 9 9592837
done
python3 competition/train22/sustained.py "$d/train"
node --import tsx scripts/native-scale22.mjs
```

The [v3 release](README.md#models-and-training) preserves these checkpoints in Training History and the policy exports in Models. There is no matched comparison against a commercial solver or an MIT champion in these results.
