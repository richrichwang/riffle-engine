# Riffle 2.0 against Shark 2.0

**Riffle earned 2.1478 chips per hand on the flop and 0.5269 on the turn at equal iteration counts** against [Anubhav Parida’s Shark 2.0](https://github.com/24parida/shark-2.0/tree/23e5915f4c6dc6c1c88257f037f61704ca189221). Riffle also earned chips at both time limits. We exchanged seats and evaluated both complete strategies on each game. These are expected values for two specific 128-chip pots, with no sampled hands.

[Games](peer20-games.json) · [All runs](peer20.ndjson) · [Seat-swapped replays](peer20-replay.ndjson) · [Runner](../../scripts/peer20.py)

## Direct matches

Riffle first played out of position against Shark’s in-position policy, then in position against Shark’s out-of-position policy. Each EV is a share of the pot including net betting gains. The average edge is half the sum of those two shares less half the starting pot. A positive value favors Riffle.

| Board | Limit | Steps Riffle / Shark | Riffle OOP EV | Riffle IP EV | Edge, chips per hand |
|---|---|---:|---:|---:|---:|
| Q♥ 9♥ 3♥ | 12 steps | 12 / 12 | 50.0735 | 82.2221 | +2.1478 |
| Q♥ 9♥ 3♥ | 3 s, first | 95 / 11 | 51.2374 | 83.7416 | +3.4895 |
| Q♥ 9♥ 3♥ | 3 s, second | 102 / 11 | 51.2409 | 83.7278 | +3.4843 |
| 9♠ 8♣ 4♠ T♣ | 32 steps | 32 / 32 | 57.7663 | 71.2874 | +0.5269 |
| 9♠ 8♣ 4♠ T♣ | 2 s, first | 97 / 17 | 61.7995 | 74.6191 | +4.2093 |
| 9♠ 8♣ 4♠ T♣ | 2 s, second | 94 / 17 | 61.8045 | 74.6257 | +4.2151 |

The [snapshot exporter](../../scripts/peer20-export.cpp) regenerated Shark’s average strategy at each measured step count. Its best responses matched the original runs. The [replay](../../scripts/peer20-replay.cpp) regenerated Riffle’s solution at its recorded count, converted Shark’s card IDs, mapped suits and checked every decision’s actor, ordered actions, live hands and frequencies. It checked pot values and terminal types before combining strategies. The two fixed trials had identical scores, so each fixed pairing was replayed once.

| Game | Starting hands OOP × IP | Decisions | Terminals | Live rows with a choice | Mapped probabilities |
|---|---:|---:|---:|---:|---:|
| Flop | 114 × 133 | 17,878 | 25,303 | 2,033,854 | 4,533,778 |
| Turn | 319 × 275 | 4,934 | 7,851 | 1,405,128 | 3,456,894 |

Counts use representative boards after suit reduction. All legal runouts contribute to the final EV. Riffle’s evaluator reproduced its own guarantees at printed precision and Shark’s two best-response guarantees within 0.00003 chip. The one-step uniform controls also agreed within 0.00013 chip per seat. The direct scores use Riffle’s evaluator, with Shark’s independent scoring as a check on the imported policy.

## Convergence, time and memory

Each pair below is Riffle / Shark. Gap is exploitability in chips per hand, half the sum of both players’ possible gains against the average strategy. Lower is better.

| Game | Fixed gap | Fixed ms, first | Fixed ms, second | Timed gap, first | Timed gap, second | Maximum native peak MiB |
|---|---:|---:|---:|---:|---:|---:|
| Flop | 10.6513 / 11.1926 | 384 / 3,937 | 365 / 3,881 | 0.1907 / 12.7381 | 0.1613 / 12.7381 | 37.40 / 42.87 |
| Turn | 4.0918 / 4.7174 | 643 / 4,027 | 686 / 4,297 | 0.4093 / 11.4494 | 0.4317 / 11.4494 | 29.14 / 30.42 |

Each fresh native process ran on the same logical CPU of a shared AMD EPYC 9V74. Both orders were tested. The clock includes input, setup and training through the first complete alternating iteration crossing the limit. Startup, final scoring, policy export and replay are outside it. The 3 s targets took 3.007–3.023 s for Riffle and 3.239–3.278 s for Shark. The 2 s targets took 2.003–2.012 s and 2.105–2.113 s. Peak resident memory includes final scoring. Two repeated pairs give limited timing precision.

We chose new weighted games for this comparison, separately from the registered panel. These use custom menus in both solvers. The monotone flop has 192 behind. It allows a half-pot bet on each street, an additional pot bet on the river and a pot raise. The turn game has 384 behind, quarter-, half- and full-pot bets on the turn, half- and full-pot bets on the river and half- and full-pot raises on both streets. The stack caps raises. Both seats can lead and all-in conversion occurs only at the stack. Bet amounts are exact integer chips under both sizing rules. These experiments do not rank the products across all games or measure the Shark GUI.

## What Shark does differently

Shark [scales signed 16-bit regrets per decision](https://github.com/24parida/shark-2.0/blob/23e5915f4c6dc6c1c88257f037f61704ca189221/src/trainer/DCFR.hh#L19-L72) and uses compressed strategy sums on the flop and float32 sums on the turn in this run. The scale adapts to the largest magnitude. Its [discount update](https://github.com/24parida/shark-2.0/blob/23e5915f4c6dc6c1c88257f037f61704ca189221/src/trainer/DCFR.cpp#L190-L277) combines decoding and discounting. Those choices save strategy memory without discarding legal actions. Overall RSS also includes node storage and scratch.

Shark’s [traversal](https://github.com/24parida/shark-2.0/blob/23e5915f4c6dc6c1c88257f037f61704ca189221/src/solver/CFRHelper.cpp#L100-L261) schedules actions and cards with oneTBB, allocates vectors during recursion and [enumerates remaining cards for all-ins](https://github.com/24parida/shark-2.0/blob/23e5915f4c6dc6c1c88257f037f61704ca189221/src/solver/CFRHelper.cpp#L373-L419). Riffle reuses worker scratch, packs compatible showdown calculations and caches signed counts for forced runouts. These are plausible explanations for differences on this one-core panel. Relative contributions were not measured. On the fixed flop, Shark actually protected the out-of-position seat better by 0.7526 chip. Riffle’s corresponding in-position advantage was 1.8352 chips.

## Reproduce

Use a reviewed Linux x86-64 checkout, GCC 14, Python 3.11 or newer, pip, Node 24 and Riffle’s development dependencies. The [build script](../../scripts/peer20-build.sh) verifies [36 files](../../scripts/peer20.sha256) from two external repositories and pinned Intel oneTBB wheels. It compiles the CPU modules directly with C++20, native instruction selection and Shark’s fast-math setting. It leaves those third-party files in the temporary directory. The [harness](../../scripts/peer20.cpp) uses Shark’s [public iteration callback](https://github.com/24parida/shark-2.0/blob/23e5915f4c6dc6c1c88257f037f61704ca189221/src/solver/ParallelDCFR.cpp#L78-L119) to stop after both seats update. A large iteration ceiling defers intermediate scoring past the measured steps. All code in those Shark modules is unchanged.

```sh
work=$(mktemp -d)
git clone https://github.com/24parida/shark-2.0.git "$work/shark"
git -C "$work/shark" checkout 23e5915f4c6dc6c1c88257f037f61704ca189221
git clone https://github.com/HenryRLee/PokerHandEvaluator.git "$work/ph"
git -C "$work/ph" checkout 338c8cf48769c25669810b741b7bca55c4b0e8a1
bash scripts/peer20-build.sh "$work/shark" "$work/ph" "$work/build"
node --import tsx --input-type=module -e \
  'import {buildNative} from "./research/solver/native.ts"; buildNative(process.argv[1])' "$work/riffle"
g++ -std=c++17 -ffp-contract=off -O3 -march=native -fopenmp -pthread \
  scripts/peer20-replay.cpp -o "$work/play"
taskset -c 8 python3 scripts/peer20.py "$work/riffle" "$work/build/shark" > "$work/runs.ndjson"
taskset -c 8 python3 scripts/peer20-replay.py "$work/build/export" "$work/play" \
  --results "$work/runs.ndjson" > "$work/matches.ndjson"
```

Choose an available logical CPU in both commands. To replay the exact iteration counts in this report, omit the `--results` option and its argument. The [replay driver](../../scripts/peer20-replay.py) defaults to the committed runs.
