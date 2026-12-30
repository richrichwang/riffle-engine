# Fresh trees with longer OpenMP spin waiting

We selected `GOMP_SPINCOUNT=100000` after the [exploratory control](spin20.md)
and fixed it before running either solver on these games. We sent this setting to
both engines. Only Riffle links GNU OpenMP. A longer spin can keep workers
busy on otherwise idle cores and compete with other tasks on shared CPUs.
This is a separate comparison from the [default profile](blind20.md).
It measures performance under one setting. It cannot isolate the effect of
changing the spin count on these boards.

The [generator](../../scripts/dedicated20-fixtures.py) uses seed 2026122997.
The [games](dedicated20-games.json) use six new boards, weighted ranges,
unequal action menus, multiple bet sizes and raises. The action lines and
boards were checked against prior fixtures. The SHA-256 recorded before the
first solve was `6514b2c902437467039c1a8d537d95c7a398cf514fbb76076ad32a8b795f7bdd`. Both executables matched the earlier study.

[Raw pairs](dedicated20.ndjson) · [Preflight checks](dedicated20-audit.ndjson) ·
[Runner](../../scripts/dedicated20.py) · [Report script](../../scripts/dedicated20-summary.py)

## Riffle wins out of six against weston/OpenSolver

| Measure | One thread | Four threads |
|---|---:|---:|
| Lower fixed gap | 5 | 5 |
| Lower timed gap | 6 | 6 |
| Faster at fixed steps | 6 | 6 |
| More steps on the same budget | 6 | 6 |
| Lower fixed peak RSS | 6 | 6 |
| Lower timed peak RSS | 6 | 6 |

## One-to-four-thread scaling

Cells show Riffle / weston/OpenSolver. Fixed-work clocks and peak RSS use
the mean of two measurements per game, engine and thread count. Both fixed
passes produced identical scores. Each speedup divides the one-thread mean
by the four-thread mean. Training time subtracts each solve's setup time
before averaging.

| Board | Hands OOP × IP | Setup plus training | Training alone | One-thread peak MiB | Four-thread peak MiB |
|---|---:|---:|---:|---:|---:|
| Kh Ah Js | 113 × 140 | 2.53 / 3.19 | 3.46 / 3.22 | 30.4 / 39.9 | 30.8 / 40.2 |
| Ad Jc As | 128 × 126 | 2.90 / 3.11 | 3.41 / 3.14 | 31.5 / 41.3 | 31.9 / 41.7 |
| 5s Ac 3s | 149 × 148 | 3.20 / 3.17 | 3.85 / 3.31 | 35.4 / 45.8 | 35.8 / 46.2 |
| 2h Td Kc Qh | 139 × 120 | 1.93 / 2.25 | 2.01 / 2.27 | 7.9 / 10.0 | 8.4 / 10.5 |
| Kh 5s Ts 7s | 133 × 143 | 1.31 / 1.94 | 1.36 / 1.96 | 7.5 / 10.5 | 7.9 / 11.2 |
| 3s 2s 4h 3h | 164 × 168 | 2.40 / 1.58 | 2.44 / 1.59 | 7.9 / 11.2 | 7.9 / 12.0 |

- Including setup, median speedups were 2.47× / 2.68×. Riffle scaled more on 2/6 games.
- Training alone, median speedups were 2.93× / 2.70×. Riffle scaled more on 4/6 games.
- The median four-thread fixed peak RSS ratio was 0.765×, Riffle divided by OpenSolver.

## One thread

| Board | Fixed steps | Fixed gap | Fixed ms | Target ms | Completed steps | Timed gap | Actual ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Kh Ah Js | 32 | 0.178144 / 0.225857 | 916.0 / 2149.6 | 3000 | 104 / 48 | 0.015860 / 0.116465 | 3007.4 / 3046.0 |
| Ad Jc As | 32 | 0.540656 / 0.648063 | 1021.2 / 2252.0 | 3000 | 110 / 50 | 0.061432 / 0.294167 | 3019.1 / 3003.3 |
| 5s Ac 3s | 32 | 0.371309 / 0.656882 | 1275.7 / 2530.6 | 3000 | 89 / 41 | 0.051675 / 0.364793 | 3005.7 / 3097.6 |
| 2h Td Kc Qh | 48 | 0.665998 / 1.111219 | 145.6 / 291.7 | 1000 | 309 / 220 | 0.018874 / 0.044849 | 1001.9 / 1003.5 |
| Kh 5s Ts 7s | 48 | 0.684835 / 0.994852 | 130.6 / 207.4 | 1000 | 315 / 296 | 0.024449 / 0.027790 | 1006.3 / 1000.7 |
| 3s 2s 4h 3h | 48 | 0.709312 / 0.699419 | 124.0 / 205.3 | 1000 | 318 / 279 | 0.026221 / 0.032621 | 1003.5 / 1002.0 |

## Four threads

| Board | Fixed steps | Fixed gap | Fixed ms | Target ms | Completed steps | Timed gap | Actual ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Kh Ah Js | 32 | 0.178144 / 0.225857 | 361.5 / 674.0 | 3000 | 438 / 214 | 0.001523 / 0.009122 | 3005.2 / 3009.1 |
| Ad Jc As | 32 | 0.540656 / 0.648063 | 351.8 / 723.3 | 3000 | 355 / 144 | 0.008133 / 0.039775 | 3002.1 / 3047.2 |
| 5s Ac 3s | 32 | 0.371309 / 0.656882 | 398.0 / 798.0 | 3000 | 276 / 153 | 0.005961 / 0.033307 | 3005.5 / 3010.3 |
| 2h Td Kc Qh | 48 | 0.665998 / 1.111219 | 75.4 / 129.5 | 1000 | 930 / 554 | 0.003291 / 0.008405 | 1000.7 / 1001.0 |
| Kh 5s Ts 7s | 48 | 0.684835 / 0.994852 | 99.4 / 107.1 | 1000 | 902 / 660 | 0.004759 / 0.005863 | 1000.3 / 1000.4 |
| 3s 2s 4h 3h | 48 | 0.709312 / 0.699419 | 51.7 / 129.7 | 1000 | 961 / 312 | 0.005793 / 0.026073 | 1001.0 / 1001.3 |

## Controls and limits

- We compared 378 decision menus on representative
  runouts, weighted hand ranges, uniform-policy EVs and both best-response
  floors before testing. The largest EV or floor difference was
  0.0001661 chip. Each engine measures its own
  exploitability in chips per hand. Lower is better. The policies did not
  play against each other.
- Each fixed pair ran twice, reversing engine order for the second pass.
  Each timed pair ran once. The processes shared affinity settings on an
  AMD EPYC 9V74 80-Core Processor, CPU 4 or CPUs 4, 5, 6, 7.
  Pinning does not reserve the physical cores. Host load and short turn
  runtimes can distort speedup estimates.
- Both clocks include setup, finish complete iterations and exclude startup,
  scoring and strategy export. Actual clocks can exceed the requested budgets.
  Native peak RSS includes scoring and excludes parent processes.
  The [original protocol](blind20.md) details the clocks and memory probes.

## Reproduce

Use the [original build instructions](blind20.md#reproduce) through the
OpenSolver build, then run the following from the repository root. Adjust
the CPU mask to fit the host. The report script checks the archived data.

```sh
python3 scripts/dedicated20-fixtures.py | sha256sum
taskset -c 4-7 python3 scripts/dedicated20.py "$work/solve" "$work/precise" "$work/fresh"
python3 scripts/dedicated20-summary.py
```
