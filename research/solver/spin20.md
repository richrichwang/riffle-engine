# Exploratory spin-waiting control

After seeing the [held-out results](blind20.md) and [timing repeats](scaling20.md),
we replayed all three fixed-work passes with `GOMP_SPINCOUNT=100000` for both
processes. The only intentional configuration change was the environment
variable. Riffle links GNU OpenMP and normally requests 500 spins on four
threads. The tested weston/OpenSolver executable does not link GNU OpenMP.
A higher setting lets waiting OpenMP workers busy-wait longer before sleeping,
which can use additional CPU time.

[Raw pairs](spin20.ndjson) · [Runner and checks](../../scripts/spin20.py)

The six games, binaries, CPU masks, thread counts and engine order match the
36 default fixed-work pairs. Each flop used 32 updates and each turn used 48.
All recorded solver outputs except times and process peak RSS matched the
corresponding default runs exactly, including both EVs, both best-response
floors and exploitability. This control does not repeat the time-budget tests.

Each paired cell shows Riffle / weston/OpenSolver. Clocks in milliseconds are
the median of three passes per game, engine and thread count. Speedup divides
the one-thread median by the four-thread median. Lower clocks and larger
speedups are better. Summary speedups take the median over the six boards.

## Setup and training

| Board | Setting | One thread (ms) | Four threads (ms) | Speedup |
|---|---|---:|---:|---:|
| Jc 3h 7s | Default | 2087.7 / 3937.4 | 803.2 / 1284.1 | 2.60× / 3.07× |
| Jc 3h 7s | 100000 | 2111.5 / 3811.1 | 631.4 / 1219.0 | 3.34× / 3.13× |
| As Qh 6s | Default | 1396.6 / 2753.9 | 493.7 / 936.4 | 2.83× / 2.94× |
| As Qh 6s | 100000 | 1353.8 / 2795.3 | 470.5 / 925.7 | 2.88× / 3.02× |
| 7s 9s 8s | Default | 570.7 / 1010.1 | 302.7 / 313.3 | 1.89× / 3.22× |
| 7s 9s 8s | 100000 | 544.2 / 1165.7 | 205.3 / 399.9 | 2.65× / 2.92× |
| 7d Td As 7h | Default | 159.2 / 183.4 | 85.8 / 105.6 | 1.86× / 1.74× |
| 7d Td As 7h | 100000 | 135.5 / 147.4 | 53.9 / 123.0 | 2.51× / 1.20× |
| 3h 7s Qh Ks | Default | 152.5 / 273.6 | 84.0 / 131.1 | 1.81× / 2.09× |
| 3h 7s Qh Ks | 100000 | 172.9 / 272.3 | 64.7 / 206.0 | 2.67× / 1.32× |
| Tc Ah 2d 3s | Default | 305.1 / 268.1 | 89.2 / 160.6 | 3.42× / 1.67× |
| Tc Ah 2d 3s | 100000 | 251.8 / 262.4 | 87.0 / 176.7 | 2.89× / 1.48× |

- Default gave median speedups of 2.24× / 2.51×. Riffle scaled more on 2/6 games. Riffle was faster on 5/6 with one thread and 6/6 with four.
- 100000 gave median speedups of 2.77× / 2.20×. Riffle scaled more on 4/6 games. Riffle was faster on 6/6 with one thread and 6/6 with four.
- Riffle’s four-thread clock fell on 6/6 games with 100000 spins. The median percentage change was -22.2%.

## Training alone

Setup is subtracted from each clock before taking medians.

| Board | Setting | One thread (ms) | Four threads (ms) | Speedup |
|---|---|---:|---:|---:|
| Jc 3h 7s | Default | 1987.4 / 3916.7 | 751.5 / 1272.3 | 2.64× / 3.08× |
| Jc 3h 7s | 100000 | 1948.4 / 3657.9 | 540.0 / 1206.4 | 3.61× / 3.03× |
| As Qh 6s | Default | 1365.1 / 2742.6 | 419.3 / 927.7 | 3.26× / 2.96× |
| As Qh 6s | 100000 | 1324.9 / 2784.1 | 384.3 / 917.0 | 3.45× / 3.04× |
| 7s 9s 8s | Default | 546.3 / 991.7 | 232.9 / 307.0 | 2.35× / 3.23× |
| 7s 9s 8s | 100000 | 526.0 / 1156.1 | 188.3 / 392.4 | 2.79× / 2.95× |
| 7d Td As 7h | Default | 156.2 / 181.7 | 81.2 / 103.6 | 1.92× / 1.75× |
| 7d Td As 7h | 100000 | 128.5 / 145.8 | 51.6 / 120.1 | 2.49× / 1.21× |
| 3h 7s Qh Ks | Default | 144.9 / 271.6 | 66.0 / 129.5 | 2.19× / 2.10× |
| 3h 7s Qh Ks | 100000 | 170.1 / 271.2 | 61.7 / 204.3 | 2.76× / 1.33× |
| Tc Ah 2d 3s | Default | 278.2 / 266.3 | 85.5 / 159.0 | 3.25× / 1.67× |
| Tc Ah 2d 3s | 100000 | 245.0 / 261.3 | 83.0 / 174.3 | 2.95× / 1.50× |

- Default gave median speedups of 2.49× / 2.53×. Riffle scaled more on 4/6 games. Riffle was faster on 5/6 with one thread and 6/6 with four.
- 100000 gave median speedups of 2.87× / 2.22×. Riffle scaled more on 5/6 games. Riffle was faster on 6/6 with one thread and 6/6 with four.
- Riffle’s four-thread clock fell on 6/6 games with 100000 spins. The median percentage change was -13.8%.

These are later measurements on the same shared host. The two settings ran
in separate blocks, so scheduling noise and changes in machine load affect
the comparison. The OpenSolver times and the single-thread clocks serve as
controls. These results do not establish a causal effect or replace the
original default measurements.
