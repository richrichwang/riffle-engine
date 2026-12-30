# Riffle 2.0 against poker-flopsolve 0.5.0

Each game starts with 256 chips in the pot. The score is exploitability in chips per deal, computed as half the sum of both best-response gains. Lower scores indicate better protection against a best response. This test measures the quality of each solution on the same game. It does not measure direct winnings between the two solvers.

**A♥ 8♦ 6♥ 4♠ improved from 8.2542 to 7.1242 at 56 iterations.** The peer scored 8.1675. Both seats had better guarantees in Riffle, 123.1394 versus 121.8185 out of position and 118.6122 versus 117.8465 in position. This was a known loss used to develop the update. See the [matched results](#matched-results) for the separate six-game holdout.

## Why the A♥ 8♦ 6♥ 4♠ result changed

In the [1.9 archive](match19.ndjson) Riffle lost game 7 at 56 iterations by 0.08670 chips, with scores of 8.25415 for Riffle and 8.16746 for poker-flopsolve. The [three wide turn controls](stable18.ndjson) have fifteen requested raise sizes on the turn. A size of 64 requests a wager large enough to go all in. Each tree has 36 turn decisions and 916 river decisions per river card.

Riffle adds the current action's advantage to cumulative regret. A negative total is then multiplied by `min(0.95, t / (t + retentionRamp))` at iteration `t`. A smaller ramp keeps a larger fraction of negative regret. At update 12, reducing the ramp from 32 to 12 retains half the deficit instead of 27.3%. A recently unprofitable action needs more positive evidence to return to the mix when other actions have positive regret. The revised training schedule changes this one parameter for turn menus with raises enabled and five or more raise sizes. The board, ranges and requested number of iterations do not enter the choice.

The [street ablation](menu20-ablation.ndjson) used a temporary build of 1.9 with separate turn and river discounts. The matched rows held the tree, prediction, start policy and averaging rule fixed. OOP is the out-of-position player. IP is the in-position player. A guarantee is the EV against the other seat’s best response.

| Turn ramp | River ramp | OOP guarantee | IP guarantee | Gap at 56 |
| ---: | ---: | ---: | ---: | ---: |
| 32 | 32 | 122.0383 | 117.4533 | 8.2542 |
| 8 | 32 | 122.8463 | 118.1550 | 7.4994 |
| 32 | 8 | 122.4344 | 117.9921 | 7.7867 |
| 8 | 8 | 123.4838 | 118.8055 | 6.8553 |
| 12 | 32 | 122.4707 | 117.7468 | 7.8913 |
| 32 | 12 | 122.3331 | 117.8804 | 7.8933 |
| 12 | 12 | 122.9783 | 118.4557 | 7.2830 |
| 16 | 32 | 122.0872 | 117.4732 | 8.2198 |
| 32 | 16 | 122.2666 | 118.0752 | 7.8291 |
| 16 | 16 | 122.4786 | 118.1223 | 7.6995 |

At a ramp of 12, changing only the turn recovered 0.3629 chips. Changing only the river recovered 0.3609. Updating both streets gained 0.9712 and improved the guarantee for each seat. The joint improvement exceeds the sum of the separate gains by 0.2474 chips. This interaction matters because the river strategy determines the value of each turn continuation. At a ramp of 16, most of the gain came from changing the river.

### Full float32 sensitivity

The [1.9 sweep](menu20-pilot.ndjson) covered ten ramp values on each control. Ramp 8 was strong in float32 and beat 32 at all seven tested checkpoints for game 7, from 16 to 112 iterations. At a ramp of 2, too much negative regret persisted and the gap rose on every control relative to ramp 32.

| Ramp | J♣ 7♣ 2♦ T♠ | A♥ 8♦ 6♥ 4♠ | T♣ 9♥ 8♠ 7♦ | Mean |
| ---: | ---: | ---: | ---: | ---: |
| 2 | 10.6738 | 9.7063 | 18.9347 | 13.1049 |
| 4 | 7.3264 | 6.8837 | 12.5990 | 8.9364 |
| 8 | 6.6309 | 6.8553 | 11.0969 | 8.1944 |
| 12 | 6.4378 | 7.2830 | 11.1750 | 8.2986 |
| 16 | 6.6710 | 7.6995 | 11.5189 | 8.6298 |
| 24 | 6.9561 | 8.2013 | 11.9016 | 9.0197 |
| 32 | 7.1234 | 8.2542 | 11.2998 | 8.8924 |
| 48 | 7.2437 | 8.4797 | 11.5217 | 9.0817 |
| 64 | 8.1145 | 8.6050 | 12.2238 | 9.6478 |
| 96 | 7.5937 | 8.7877 | 11.2687 | 9.2167 |

| Steps on A♥ 8♦ 6♥ 4♠ | Ramp 8 | Ramp 32 |
| ---: | ---: | ---: |
| 16 | 57.2700 | 60.9528 |
| 32 | 19.3808 | 23.3331 |
| 48 | 9.1797 | 11.3224 |
| 56 | 6.8553 | 8.2542 |
| 64 | 5.5175 | 6.4215 |
| 80 | 3.8551 | 4.4256 |
| 112 | 2.4160 | 2.6024 |

### Compact storage sensitivity

The ranking changed under compact storage. Rounding a predicted policy can alter reach probabilities and later predictions. The [compact development sweep](menu20-compact.ndjson) checked five candidates on all three games.

| Ramp | J♣ 7♣ 2♦ T♠ | A♥ 8♦ 6♥ 4♠ | T♣ 9♥ 8♠ 7♦ | Mean |
| ---: | ---: | ---: | ---: | ---: |
| 8 | 6.6426 | 6.7904 | 11.9793 | 8.4707 |
| 12 | 6.4925 | 7.1242 | 10.7603 | 8.1256 |
| 16 | 6.5074 | 7.6776 | 11.7337 | 8.6396 |
| 24 | 7.0571 | 8.0302 | 11.6495 | 8.9123 |
| 32 | 7.0261 | 8.1839 | 13.1816 | 9.4639 |

Ramp 12 minimized the mean gap on these three compact controls. Choosing 8 to optimize only the old loss would have made game 9 lose to poker-flopsolve by 0.0289. Keeping 32 on compact storage would also have lost game 7. The revised discount accounts for the reversal even when holding the storage format fixed.

An earlier development build produced mean gaps of 8.6719, 8.5226, 8.5019, 9.0307 and 8.8767 for ramps 8, 12, 16, 24 and 32 respectively. Its preliminary preference for 16 changed as the implementation evolved. Only the later compact sweep is archived. Three related controls cannot establish a universally optimal discount.

## Matched results

[Raw records](menu20.ndjson) include one uniform scoring check, one fixed-iteration pair and one timed pair per game. Columns with two numbers always give Riffle first and poker-flopsolve second. The first three games were used for tuning. This panel covers three of the 28 prior games and six new ones. The other 25 prior games were outside this study.

| Board | Steps | Fixed gap | Fixed seconds | Limit | Timed steps | Actual seconds | Timed gap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Jc 7c 2d Ts | 56 | 6.4925 / 9.5464 | 13.303 / 33.512 | 30 s | 123 / 45 | 30.023 / 30.112 | 2.0372 / 13.9850 |
| Ah 8d 6h 4s | 56 | 7.1242 / 8.1675 | 5.315 / 12.246 | 20 s | 187 / 85 | 20.017 / 20.033 | 1.1467 / 4.3987 |
| Tc 9h 8s 7d | 56 | 10.7603 / 11.9504 | 8.558 / 17.000 | 20 s | 139 / 54 | 20.106 / 20.066 | 2.4364 / 12.6159 |

### Held-out games

| Board | Steps | Fixed gap | Fixed seconds | Limit | Timed steps | Actual seconds | Timed gap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Kd 8c 7h | 20 | 8.0899 / 9.2822 | 1.778 / 5.342 | 4 s | 42 / 14 | 4.041 / 4.192 | 1.7420 / 15.0451 |
| Ks Ac 8s Kh | 56 | 6.1820 / 7.7665 | 2.594 / 6.205 | 4 s | 110 / 47 | 4.035 / 4.040 | 2.0816 / 10.9509 |
| Jh 3h 5d | 20 | 7.7907 / 9.4803 | 2.121 / 5.196 | 4 s | 49 / 18 | 4.023 / 4.128 | 1.2369 / 11.5111 |
| Ah Kd Ks 6h | 56 | 2.6716 / 4.3995 | 0.694 / 1.697 | 4 s | 289 / 136 | 4.004 / 4.010 | 0.2219 / 1.0727 |
| 5d 4d Jc | 20 | 6.7112 / 6.6014 | 1.661 / 4.431 | 4 s | 55 / 17 | 4.082 / 4.152 | 0.7381 / 9.7755 |
| 2c 7h Jc 6c | 56 | 6.1044 / 8.5942 | 1.809 / 3.117 | 4 s | 140 / 70 | 4.033 / 4.030 | 1.2431 / 5.7209 |

**Riffle had the smaller gap on five of six held-out games at fixed iterations and all six at the four-second limit.** It completed the fixed workload faster and finished more timed iterations in every pair. Median paired gap reductions were 19.1% at fixed iterations and 84.7% at the time limit. The median ratio of peer to Riffle setup and training time at fixed iterations was 2.45×.

**The remaining loss was 5♦ 4♦ J♣ at 20 iterations.** Riffle gained 0.9978 chips of protection out of position but gave up 1.2175 chips in position. That difference explains its 0.1098-chip disadvantage in the average. With the four-second limit Riffle completed 55 updates to the peer's 17. This is a flop game, so the revised wide turn schedule was inactive. The engine was left unchanged after observing the result.

### Scope and checks

The [six new inputs](menu20-games.json) were recorded before the discount sweep. The file's SHA-256 is `ecb12db40ef0ce1805d0f9e04be5e75a54a104c989114d0a6789fd55696df83c`. The boards were sampled in file order using Python's `random.Random(20192062)`, with a fresh deck ordered by ascending rank and then suits `shdc` for each sample. Ranges and menus were chosen by hand. The panel includes three flops, two turns with wide raise menus and one turn with a smaller menu allowing two raises. The engines' scores on these six games stayed out of the development sweep. This is an internal holdout with six distinct menus. It cannot establish broad superiority.

The [comparison script](../../scripts/menu20.mjs) checks the peer's private weights, action labels, chip targets, players, street transitions and terminal payoffs against Riffle's TypeScript tree. It also checks native decision counts and hand counts. The uniform control uses the peer's zero-update fallback and Riffle's first saved pre-update strategy with a uniform prior. EVs, guarantees and exploitability must all agree within 0.001 chips. The largest observed difference in either seat’s EV or guarantee was 0.000239 chips. The trained strategies use each engine's own best-response calculation. They were not independently rescored.

Each pair ran sequentially on one pinned logical CPU. Independent games ran concurrently on three CPUs of a shared EPYC 9V74 host. Engine order reversed between fixed and timed runs. Riffle used the native default and poker-flopsolve used single-worker WebAssembly float32 DCFR. Each timed pair used the same budget for setup and training and stopped after the first complete update crossing it. The table includes actual clocks so the overrun is visible. Process startup, module loading, final policy reconstruction and scoring are outside these clocks. The raw `elapsed` fields include reconstruction and scoring. Native RSS excludes its Node caller while peer RSS includes Node. One observation per limit cannot resolve small timing differences reliably.

## Reproduce

From a source checkout run `npm ci` and compile the native code on Linux with GCC. This example runs the same comparisons sequentially. The archived run assigned `old2 3` to CPU 0, `old7 2 5 0` to CPU 1 and `old9 1 4` to CPU 2.

```sh
g++ -std=c++17 -O3 -ffp-contract=off -march=native -pthread -fopenmp research/solver/native.cpp -o /tmp/riffle20
for id in old2 old7 old9 0 1 2 3 4 5
do
  for mode in uniform fixed timed
  do
    taskset -c 0 node --import tsx scripts/menu20.mjs "$id" "$mode" /tmp/riffle20
  done
done
```

The following commands rerun the discount studies. Set `V19` to a separate source checkout of the 1.9.0 tag. The ablation script checks the original header's SHA-256 before editing a temporary copy.

```sh
g++ -std=c++17 -O3 -ffp-contract=off -march=native -pthread -fopenmp "$V19/research/solver/native.cpp" -o /tmp/riffle19
node scripts/menu20-pilot.mjs /tmp/riffle19
python3 scripts/menu20-ablation.py "$V19"
node scripts/menu20-pilot.mjs /tmp/riffle20 --compact
```
