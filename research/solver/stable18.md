# Riffle 1.8 against poker-flopsolve 0.5.0

**Riffle’s two-seat expected value was positive on all 28 games at matched updates and all 28 on matched clocks.** The average advantage was +0.9456 and +2.2681 chips respectively per 256-chip pot. Exploitability was lower in 28 fixed and 26 timed games. The six new games had positive edge and lower gaps in both comparisons. Games are equally weighted.

[Original ten](stable18.ndjson) · [Additional eighteen](unseen18.ndjson) · [Speed](compiled18.ndjson) · [32-step runs](compiled18long.ndjson) · [Peak memory](memory18.ndjson) · [Fresh rivers](fresh18.md) · [Other solvers](external18.md)

## What changed on the previous losses?

- On **Ah 8d 6h 4s** and **Tc 9h 8s 7d**, the [1.7 default](stable17.md) used compact training without a forecast. At 56 updates it was especially vulnerable in position. Both trees have 15 configured turn raise sizes. In exploratory runs packed prediction with coefficient 0.25 closed both gaps. Applying it to every turn introduced a loss on Tc Js 8c 8s. The new default enables packed prediction on turns with raising enabled and at least five configured raise sizes. Others keep compact on multi-action games. Five is a heuristic between the observed menu widths. These data do not establish an optimal cutoff.
- On **Ks Td 7s**, the [1.7 packed strategy](stable17.md) regressed from 13.4879 to 13.9736. The first-pass acceleration and smaller averages alone gave 13.9740 in a development check. Increasing positive regret power from 1.4 to 1.5 preserves more accumulated positive regret. That change brought the gap down to 13.2998. It applies to all packed flop starts. The forecast weight is still 0.20.
- On the original ten, the mean fixed head-to-head advantage fell from +1.2660 in 1.7 to +1.2238 chips while the count of smaller gaps rose from eight to ten. A better guarantee against a best response can still earn less against one particular policy.

## How to read the comparisons

Both engines used one WebAssembly worker on the same weighted ranges, stacks, menus and raise caps. No rake or chance sampling. The peer uses f32 DCFR. Riffle used its defaults, including automatic small river sums where eligible. The [replay](../../scripts/flop12audit.mjs) maps all legal actions and integrates the mixed policies over compatible private deals and every physical public runout, including 2,352 ordered turn and river pairs or 48 rivers before private blockers. Edge equals the sum of Riffle’s seat returns against the peer, less the pot, divided by two. Gap is the pot less the sum of both best-response guarantees, divided by two. Lower gap is better.

Tables give Riffle first. Time limits include setup and training through the first complete two-player update crossing the clock. Scoring, returning the policy and audit are extra. Actual times differ. The largest overruns were 555 ms for Riffle and 876 ms for the peer. Riffle completed more updates on 22 clocks, tied on two and trailed on four. These are exact policy evaluations within finite games with floating-point arithmetic. They cannot establish a universal solver ranking.

The ten development games and twelve earlier additional games were available during development. We also ran a new six-game panel with seed 18180231 after choosing the defaults. All comparisons ran on a shared AMD EPYC 9V74 with Node 24.24.0. Each game used one pinned logical CPU. Some jobs ran concurrently on separate CPUs. The host killed one attempt each at fixed and timed Qh 8h 3h and timed Jc 7c 2d Ts under memory pressure. We repeated both sides of each interrupted pair with reduced overlap, keeping the first complete result. The paired process can retain both engines. Times represent one completed pair per game and budget.

### Original games

| Board | Steps | Fixed gap | Edge | Budget, s | Actual, s | Timed steps | Timed gap | Edge |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Qh 7h 4s 9s | 56 | 6.661 / 9.184 | +1.3139 | 30 | 30.014 / 30.024 | 146 / 145 | 1.232 / 1.998 | +0.3715 |
| Kd 9d 5c | 32 | 0.967 / 1.676 | +0.3257 | 45 | 45.002 / 45.188 | 211 / 159 | 0.029 / 0.063 | +0.0495 |
| Jc 7c 2d Ts | 56 | 7.725 / 9.546 | +1.1421 | 30 | 30.288 / 30.534 | 49 / 44 | 9.744 / 14.483 | +2.4011 |
| As 9s 6s | 32 | 13.410 / 16.128 | +1.5123 | 45 | 45.344 / 45.339 | 120 / 100 | 1.614 / 3.232 | +0.8312 |
| Th 9d 4h Qd | 56 | 9.491 / 14.648 | +1.7267 | 30 | 30.304 / 30.107 | 72 / 58 | 5.940 / 13.746 | +2.6887 |
| Qh 8h 3h | 32 | 12.208 / 15.407 | +1.9901 | 45 | 45.555 / 45.876 | 41 / 31 | 8.388 / 16.153 | +3.7317 |
| Ks Td 7s | 32 | 13.300 / 15.388 | +0.9325 | 20 | 20.544 / 20.061 | 30 / 23 | 14.848 / 25.377 | +3.1720 |
| Ah 8d 6h 4s | 56 | 8.080 / 8.167 | +0.2784 | 20 | 20.124 / 20.113 | 96 / 83 | 3.007 / 4.531 | +0.6274 |
| 5d 6d 7d | 32 | 18.164 / 23.236 | +2.7748 | 20 | 20.264 / 20.458 | 35 / 28 | 15.752 / 28.645 | +5.3884 |
| Tc 9h 8s 7d | 56 | 11.635 / 11.950 | +0.2416 | 20 | 20.005 / 20.061 | 75 / 59 | 6.526 / 11.072 | +1.7905 |

### Additional games from 1.6

| Board | Steps | Fixed gap | Edge | Budget, s | Actual, s | Timed steps | Timed gap | Edge |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 4s 2c Tc | 20 | 5.549 / 6.731 | +0.4311 | 4 | 4.084 / 4.132 | 21 / 22 | 4.718 / 5.597 | +0.2368 |
| Ah 6d 3d | 20 | 7.314 / 8.313 | +1.3218 | 4 | 4.019 / 4.230 | 16 / 12 | 8.461 / 13.992 | +3.7460 |
| 3s 9c Kh | 20 | 7.731 / 10.290 | +1.2617 | 4 | 4.095 / 4.081 | 13 / 14 | 14.588 / 14.406 | +1.9305 |
| 2s 4s Ks 5h | 56 | 2.628 / 3.222 | +0.4638 | 4 | 4.001 / 4.026 | 58 / 50 | 2.486 / 4.031 | +1.0057 |
| Qc 9s 8d Ac | 56 | 3.551 / 4.211 | +0.5925 | 4 | 4.008 / 4.001 | 89 / 103 | 1.438 / 1.715 | +0.1306 |
| 8h Tc Td 8d | 56 | 5.184 / 6.016 | +0.8606 | 4 | 4.099 / 4.004 | 48 / 37 | 6.977 / 12.669 | +2.9607 |

### Additional games from 1.7

| Board | Steps | Fixed gap | Edge | Budget, s | Actual, s | Timed steps | Timed gap | Edge |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 9c Kh 2h | 20 | 6.215 / 9.245 | +1.4326 | 4 | 4.120 / 4.176 | 26 / 21 | 4.158 / 8.615 | +1.9569 |
| As Jd 9c | 20 | 3.931 / 5.596 | +0.9188 | 4 | 4.182 / 4.201 | 8 / 9 | 22.330 / 18.220 | +1.1036 |
| Ac Kh Js | 20 | 6.336 / 9.193 | +1.4697 | 4 | 4.013 / 4.094 | 24 / 16 | 4.718 / 11.339 | +3.1437 |
| 4h Kc 4s 6s | 56 | 3.422 / 4.143 | +0.4485 | 4 | 4.028 / 4.128 | 36 / 22 | 8.305 / 19.892 | +5.1562 |
| Tc Js 8c 8s | 56 | 3.049 / 3.579 | +0.4106 | 4 | 4.002 / 4.013 | 137 / 131 | 0.547 / 0.844 | +0.1218 |
| Tc As 9d 2c | 56 | 3.405 / 4.824 | +0.6972 | 4 | 4.027 / 4.010 | 41 / 41 | 6.967 / 9.031 | +1.1999 |

### New games

| Board | Steps | Fixed gap | Edge | Budget, s | Actual, s | Timed steps | Timed gap | Edge |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2h Tc 6c | 20 | 6.630 / 7.464 | +0.2316 | 4 | 4.094 / 4.096 | 21 / 19 | 5.890 / 8.246 | +0.6576 |
| Kc 4s 3h | 20 | 5.590 / 6.573 | +0.4554 | 4 | 4.075 / 4.149 | 7 / 5 | 34.372 / 55.340 | +7.4136 |
| Kd 4s 9h | 20 | 7.708 / 10.289 | +1.2622 | 4 | 4.181 / 4.104 | 19 / 13 | 7.455 / 16.772 | +3.9902 |
| 6d Td 8h 6s | 56 | 2.859 / 4.034 | +0.5950 | 4 | 4.177 / 4.083 | 37 / 24 | 6.005 / 15.933 | +4.8590 |
| 9s Qd 9h 2s | 56 | 3.570 / 3.812 | +0.2865 | 4 | 4.013 / 4.005 | 94 / 81 | 1.342 / 2.551 | +0.4905 |
| Kh 4d 8c Th | 56 | 2.851 / 4.794 | +1.0980 | 4 | 4.010 / 4.053 | 38 / 38 | 6.785 / 10.579 | +2.3520 |

### Why two four-second games still have a larger gap

Both finished one update behind. We [retrained at the peer's actual count](shortfall18.ndjson), keeping the original measured rows in the table. On As Jd 9c, step nine lowered Riffle’s gap from 22.330 to 16.702 against 18.220. On 3s 9c Kh, step fourteen reduced the gap from 14.588 to 14.524, still above 14.406. Extra work explains one reversal. The second board also has a small early convergence deficit. Both strategies earned positive chips against the actual opponent.

## Packed versus compact

Every river starts with a uniform policy on the first out-of-position update. On that pass, all terminal values on a given board and line are linear combinations of compatible mass and net showdown mass. The [packed flop kernel](wasm/wide.cpp) now computes those two vectors once, then propagates the coefficients through the tree. The next player sees the updated strategy immediately, so this shortcut ends after that first half-step. Every later update still evaluates both seats, all river actions and all public runouts.

The [short runs](compiled18.ndjson) use four fresh-process repeats per mode per board in a balanced Latin square. A and B are 1.7 compact and packed from the released package. C and D are 1.8 compact and packed from compiled source. The [32-update runs](compiled18long.ndjson) reverse C and D on the second repeat. Both 1.8 modes use identical short sums and step counts. For each board, divide median packed time by median control time. The table reports the median percentage change across the five boards. Negative means faster.

| 1.8 packed versus | Steps | Training | Setup + training | Through score and return | Faster through training |
|---|---:|---:|---:|---:|---:|
| 1.7 compact | 3–8 | −17.2% | −16.4% | −17.4% | 5/5 |
| 1.7 packed | 3–8 | −8.1% | −5.3% | −2.6% | 5/5 |
| 1.8 compact | 3–8 | −14.7% | −15.6% | −15.7% | 5/5 |
| 1.8 compact | 32 | −4.4% | −4.9% | −4.9% | 5/5 |

Training alone at 3–8 steps was slower on Qh 8h 3h by 4.1%. Setup brought that comparison to a narrow 0.7% advantage. The 32-step comparison favored packed in training alone on all five boards. CPU time through return was 16.9% lower at the median for short runs and 5.8% lower for 32 updates versus current compact. These are small panels on a shared host. Timing includes scheduling effects and differences in memory traffic and opening strategy.

Accuracy depends on solve length. At 3–8 steps, packed had lower exploitability on just two flops. At 32 it led compact on all five. Its 32-step gap improved against 1.7 packed on four of five. As 9s 6s went from 13.4089 to 13.4103 chips.

## Default peak memory

The [memory archive](memory18.ndjson) uses separate fresh Node processes on the same machine. After three complete updates, each solver computes EV and both best responses, returns a queryable policy and answers a root query. We compare the high-water mark in MiB through that point. Each entry is one observation. These runs isolate memory from the higher cost of keeping both opponents live for replay.

| Board | 1.7 | 1.8 default | poker-flopsolve | 1.8 vs peer |
|---|---:|---:|---:|---:|
| Qh 7h 4s 9s | 141.0 | 120.4 | 135.9 | -11.4% |
| Kd 9d 5c | 216.5 | 203.6 | 167.4 | +21.6% |
| Jc 7c 2d Ts | 364.7 | 289.3 | 360.6 | -19.8% |
| As 9s 6s | 248.7 | 213.1 | 209.8 | +1.6% |
| Th 9d 4h Qd | 285.4 | 233.2 | 270.7 | -13.9% |
| Qh 8h 3h | 565.5 | 457.5 | 499.7 | -8.4% |
| Ks Td 7s | 427.0 | 352.3 | 375.2 | -6.1% |
| Ah 8d 6h 4s | 172.1 | 145.2 | 169.7 | -14.4% |
| 5d 6d 7d | 342.9 | 283.9 | 301.2 | -5.7% |
| Tc 9h 8s 7d | 224.5 | 182.8 | 220.4 | -17.1% |

Median peak fell 17.3% versus 1.7, with reductions on all ten games. The median ratio against the peer was 0.901. The strategy vectors themselves took 23.8% fewer bytes at the median, lower on all ten. Two full-process peaks still lost. On Kd 9d 5c, training used 63.3 MiB versus 82.3 MiB, yet peak RSS reached 203.6 versus 167.4 MiB. On As 9s 6s, training used 117.3 versus 147.3 MiB while peak RSS reached 213.1 versus 209.8 MiB. The remaining overhead includes the JavaScript board tree, hand maps, WASM scratch and runtime allocations. RSS alone cannot attribute it to individual objects.

The [1.7 study](memory17.md) identified a duplicate export and redundant suit-equivalent hands. This release keeps those fixes and selects short river averages automatically for full packed and compact WebAssembly games with at least 32 MiB of ungrouped vectors if the iteration ceiling is at most 512 or the time limit at most 60 s. The new default stores each river average in two bytes with eight fraction and eight exponent bits. Regret precision is unchanged. The threshold is an engineering choice. Accuracy can vary. Set `smallSums: false` to keep float32 averages, including on fast machines that could run many updates inside a short budget. Long fixed runs keep float32 by default. Rounding affects exported probabilities. The solver never reads those averages to choose the next training strategy.

The result still owns its training workspace. Calling `releaseWorkspace()` copies out the policy and can temporarily increase peak memory. After detaching and requesting garbage collection, retained RSS was lower than the peer on all ten games, by 48.6% at the median. The table above counts the peak before detaching.


## Reproduce from the checkout

Use Linux, Node 24 and a permitted logical CPU in place of 0. The summary reads the committed measurements. The remaining commands run fresh comparisons. Use several GiB of available memory for the two-engine replays. Run the games sequentially on memory-limited hosts.

```sh
npm ci
npm run build
python3 scripts/stable18report.py
work=$(mktemp -d)
games="turn flop rust-turn rust-flop deep-turn deep-flop rust-a-flop rust-a-turn rust-b-flop rust-b-turn"
taskset -c 0 sh scripts/stable17.sh "$work/main" $games
for seed in 16 17 18; do
  RIFFLE_PANEL=$seed taskset -c 0 node --import tsx scripts/unseen16.mjs > "$work/$seed.ndjson"
done
taskset -c 0 node --import tsx scripts/shortfall18.mjs
tar -xzf downloads/riffle-engine-1.7.0.tgz -C "$work"
for game in flop rust-flop deep-flop rust-a-flop rust-b-flop; do
  taskset -c 0 node scripts/compiled18.mjs "$work/package" build/river "$game"
  RIFFLE_STEPS=32 taskset -c 0 node scripts/compiled18.mjs "$work/package" build/river "$game"
done
for game in $games; do
  taskset -c 0 node --expose-gc scripts/memory17.mjs peer "$game" . 3
  taskset -c 0 node --expose-gc scripts/memory17.mjs 1.8.0 "$game" build/river 3
  taskset -c 0 node --expose-gc scripts/memory17.mjs 1.7.0 "$game" "$work/package" 3
done
```
