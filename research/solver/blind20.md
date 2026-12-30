# Six held-out games against weston/OpenSolver

December 29, 2026

These six weighted games were generated before measuring either solver. The
[inputs](blind20-games.json) were withheld from tuning. The
[generator](../../scripts/blind20-fixtures.py) fixes seed 2026122920, three flop
textures and three turns, distinct asymmetric cumulative wager lines and raise
trees. None of the six board strings occurred in the 1.9 benchmark logs. All
six results are included. New games test sensitivity to changes in boards,
ranges and betting trees together.

The SHA-256 recorded before tuning the release was `83e0981def549a9c789b6fc11c9c1abdfa345ddd93eade9960956d3330a85cdd`.

[Raw pairs](blind20.ndjson) · [Preflight checks](blind20-audit.ndjson) ·
[Runner](../../scripts/blind20.py) · [Report script](../../scripts/blind20-summary.py)

## Summary

Each result compares native Riffle with
[weston/OpenSolver](https://github.com/weston/OpenSolver/tree/91580f6b6b0b536d4e92b95d886576ac9a35b680)
on the same tree. A lower exploitability gap means a better guarantee against
a best response. Gaps are in chips per hand. The compared policies were not
played directly against one another.

| Riffle wins out of six | One thread | Four threads |
|---|---:|---:|
| Lower gap at fixed steps | 5 | 5 |
| Lower gap at equal clock | 5 | 5 |
| Faster at fixed steps | 6 | 6 |
| More steps at equal clock | 5 | 6 |
| Lower peak at fixed steps | 6 | 6 |
| Lower peak at equal clock | 6 | 6 |

## Scaling and memory

Speedup is one-thread time divided by four-thread time for the same number
of steps, including setup. Median speedup across trees was **2.16×
for Riffle and 1.96× for OpenSolver**. Riffle had the larger speedup
on 2 of six games. Absolute throughput is also
shown separately below. The median ratio of four-thread fixed peak RSS was
0.781×, Riffle divided by OpenSolver.

All paired entries give Riffle first and OpenSolver second.

| Board | Hands OOP × IP | Menus | Speedup | One-thread peak MiB | Four-thread peak MiB |
|---|---:|---:|---:|---:|---:|
| Jc 3h 7s | 149 × 165 | 62 | 2.67× / 3.10× | 58.4 / 73.4 | 58.9 / 74.0 |
| As Qh 6s | 152 × 148 | 71 | 2.60× / 1.81× | 41.5 / 53.5 | 42.0 / 54.2 |
| 7s 9s 8s | 158 × 172 | 57 | 1.82× / 4.79× | 20.4 / 27.5 | 20.9 / 27.6 |
| 7d Td As 7h | 145 × 131 | 54 | 1.59× / 1.61× | 7.9 / 9.5 | 8.0 / 10.2 |
| 3h 7s Qh Ks | 150 × 151 | 68 | 0.89× / 1.18× | 8.3 / 12.7 | 8.6 / 13.3 |
| Tc Ah 2d 3s | 161 × 146 | 79 | 2.50× / 2.11× | 12.1 / 14.3 | 12.5 / 15.2 |

## One thread

| Board | Fixed steps | Fixed gap | Fixed ms | Target ms | Completed steps | Timed gap | Actual ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Jc 3h 7s | 32 | 0.829935 / 0.814447 | 2145.6 / 3937.4 | 3000 | 49 / 25 | 0.269429 / 1.491246 | 3012.9 / 3071.2 |
| As Qh 6s | 32 | 0.644319 / 0.969992 | 1545.4 / 2763.0 | 3000 | 62 / 29 | 0.151213 / 1.210739 | 3020.2 / 3055.8 |
| 7s 9s 8s | 32 | 0.205861 / 0.270362 | 570.7 / 2297.7 | 3000 | 140 / 73 | 0.008203 / 0.035516 | 3013.3 / 3008.7 |
| 7d Td As 7h | 48 | 0.738140 / 1.215990 | 159.2 / 401.3 | 1000 | 240 / 201 | 0.033461 / 0.059431 | 1002.7 / 1001.2 |
| 3h 7s Qh Ks | 48 | 0.767761 / 0.900744 | 152.5 / 315.7 | 1000 | 290 / 177 | 0.165253 / 0.051143 | 1000.9 / 1009.9 |
| Tc Ah 2d 3s | 48 | 0.793618 / 1.093060 | 305.1 / 365.4 | 1000 | 175 / 191 | 0.058216 / 0.060850 | 1002.5 / 1001.5 |

## Four threads

| Board | Fixed steps | Fixed gap | Fixed ms | Target ms | Completed steps | Timed gap | Actual ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Jc 3h 7s | 32 | 0.829935 / 0.814447 | 803.2 / 1271.0 | 3000 | 113 / 72 | 0.044775 / 0.122682 | 3011.1 / 3001.3 |
| As Qh 6s | 32 | 0.644319 / 0.969992 | 593.4 / 1530.1 | 3000 | 213 / 98 | 0.010653 / 0.090247 | 3031.7 / 3007.9 |
| 7s 9s 8s | 32 | 0.205861 / 0.270362 | 313.3 / 479.5 | 3000 | 392 / 250 | 0.001454 / 0.003055 | 3006.0 / 3004.4 |
| 7d Td As 7h | 48 | 0.738140 / 1.215990 | 100.1 / 248.9 | 1000 | 815 / 202 | 0.005094 / 0.059299 | 1000.8 / 1001.5 |
| 3h 7s Qh Ks | 48 | 0.767761 / 0.900744 | 171.9 / 266.4 | 1000 | 647 / 289 | 0.008145 / 0.020771 | 1001.1 / 1000.1 |
| Tc Ah 2d 3s | 48 | 0.793618 / 1.093060 | 122.1 / 173.4 | 1000 | 447 / 442 | 0.016144 / 0.012298 | 1001.2 / 1001.3 |

## Controls and limits

- The [cross-check](../../scripts/blind20.mjs) verifies all 391
  action menus on a representative public sequence per game. Menus are static
  across runouts. Checks cover exact weighted root combo sets, Riffle's active
  hands on the sampled runouts, an initial uniform policy, EV and both best-response
  floors. The largest absolute difference across all EVs and floors is
  0.0001090 chip. Each solver scores its own
  final strategies. Differences at the scale of numerical noise are inconclusive.
- Each program runs once from scratch per game, budget and core count. Each
  pair uses the same CPU affinity. One thread uses CPU 4 and
  four threads use CPUs 4, 5, 6, 7 on a shared
  AMD EPYC 9V74 80-Core Processor. The harness reverses order across games, modes
  and core counts. Games run in reverse order on four threads. Individual clock
  ratios are sensitive to machine load, especially for small turns.
- The OpenSolver harness verifies the pinned sources and relinks the upstream
  objects after increasing only the six printed UPI score and time fields
  to nine decimals. It uses the upstream running time plus measured UPI setup.
  Riffle uses the native clock through training. Both include setup, stop
  after complete iterations and exclude process startup, scoring and export.
  Exact durations vary, including overshoots. Lower timed gaps and higher
  step counts answer separate questions.
- Peak RSS includes final scoring. Linux VmHWM measures the OpenSolver process
  before shutdown. Riffle reports getrusage on the native process itself.
  Parent processes are excluded. These are process peaks, including runtime
  overhead. The tests cover two specific implementations and six trees.

## Reproduce

Build the [pinned OpenSolver source](open19.md) with GCC on Linux and set
OPENSOLVER to its absolute path. Start at the Riffle repository root with
Node 24 and Python 3. Use an available set of four CPU IDs on your machine.

```sh
npm ci
work=$(mktemp -d)
node --import tsx --input-type=module -e 'import {buildNative} from "./research/solver/native.ts"; buildNative(process.argv[1])' "$work/solve"
python3 scripts/blind20-fixtures.py | sha256sum
python3 scripts/blind20.py build "$OPENSOLVER" "$work"
taskset -c 4 python3 scripts/blind20.py audit "$OPENSOLVER" "$work" "$work/solve" > "$work/audit.ndjson"
taskset -c 4-7 python3 scripts/blind20.py study "$OPENSOLVER" "$work" "$work/solve" > "$work/pairs.ndjson"
python3 scripts/blind20-summary.py
```

The last command checks and summarizes the archived data. The first two
benchmark commands write fresh observations to a temporary directory.
