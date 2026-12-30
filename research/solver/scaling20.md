# Sensitivity of one-to-four-thread scaling

The first fixed-work pass is the [held-out comparison](blind20.md).
[Two additional repetitions](scaling20.ndjson) use identical inputs, binaries
and CPU affinity. The second and third passes reverse game order, which engine
starts each pair, and which thread count runs first on each tree.
The [runner](../../scripts/scaling20.py) reads both executable digests from the
original archive and checks them before and after the runs.

The speedup on each board divides the one-thread clock by the four-thread
clock for the same workload. The three-pass estimate first takes the median
clock for each engine, game and thread count. These clocks include setup and
training through 32 flop or 48 turn updates. Each pair shows Riffle first,
then weston/OpenSolver. Lower elapsed time and larger speedup are better.

| Board | First speedup | Three-pass speedup | Median one-thread ms | Median four-thread ms |
|---|---:|---:|---:|---:|
| Jc 3h 7s | 2.67× / 3.10× | 2.60× / 3.07× | 2087.7 / 3937.4 | 803.2 / 1284.1 |
| As Qh 6s | 2.60× / 1.81× | 2.83× / 2.94× | 1396.6 / 2753.9 | 493.7 / 936.4 |
| 7s 9s 8s | 1.82× / 4.79× | 1.89× / 3.22× | 570.7 / 1010.1 | 302.7 / 313.3 |
| 7d Td As 7h | 1.59× / 1.61× | 1.86× / 1.74× | 159.2 / 183.4 | 85.8 / 105.6 |
| 3h 7s Qh Ks | 0.89× / 1.18× | 1.81× / 2.09× | 152.5 / 273.6 | 84.0 / 131.1 |
| Tc Ah 2d 3s | 2.50× / 2.11× | 3.42× / 1.67× | 305.1 / 268.1 | 89.2 / 160.6 |

- First pass gave median speedups of 2.16× / 1.96×. Riffle scaled more on 2 of six boards.
- Three passes gave median speedups of 2.24× / 2.51×. Riffle scaled more on 2 of six boards.
- Across three passes Riffle had the lower median four-thread clock on 6 of six boards.

## Training alone

These estimates subtract the measured setup from every fixed clock before
taking any median. They isolate iteration throughput after initialization.

| Board | First speedup | Three-pass speedup | Median one-thread ms | Median four-thread ms |
|---|---:|---:|---:|---:|
| Jc 3h 7s | 2.64× / 3.11× | 2.64× / 3.08× | 1987.4 / 3916.7 | 751.5 / 1272.3 |
| As Qh 6s | 2.71× / 1.81× | 3.26× / 2.96× | 1365.1 / 2742.6 | 419.3 / 927.7 |
| 7s 9s 8s | 1.90× / 4.88× | 2.35× / 3.23× | 546.3 / 991.7 | 232.9 / 307.0 |
| 7d Td As 7h | 1.77× / 1.62× | 1.92× / 1.75× | 156.2 / 181.7 | 81.2 / 103.6 |
| 3h 7s Qh Ks | 0.78× / 1.19× | 2.19× / 2.10× | 144.9 / 271.6 | 66.0 / 129.5 |
| Tc Ah 2d 3s | 2.37× / 2.12× | 3.25× / 1.67× | 278.2 / 266.3 | 85.5 / 159.0 |

- First pass gave median speedups of 2.14× / 1.96×. Riffle scaled more on 3 of six boards.
- Three passes gave median speedups of 2.49× / 2.53×. Riffle scaled more on 4 of six boards.
- Across three passes Riffle had the lower median four-thread clock on 6 of six boards.

Clock ratios are particularly sensitive to shared-host load and subsecond turns.
A solver can run faster at four threads despite gaining less from the extra
cores. These repeats use the same games and measure timing variability.
All timed quality comparisons still use the original single pass.
