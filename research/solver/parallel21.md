# Native setup after Riffle 2.0

**Parallelizing startup helped some games, with much smaller savings over the whole solve.** Across six four-worker trees, median paired setup time fell 24.1% and the fixed-work clock fell 2.3% against v2.0. With one worker, the corresponding medians rose 7.1% and 2.1%. On the four-worker 3d 6h Jh 7h control, fixed time increased from 116.8 to 196.9 ms. More repetitions on dedicated hardware would be needed before relying on the size of any gain.

[Inputs](parallel21-games.json) · [Audit](parallel21-audit.ndjson) · [Raw timings and scores](parallel21.ndjson) · [Runner](../../scripts/parallel21.py) · [Summary checker](../../scripts/parallel21-summary.py)

## Changes

The old native implementation computed showdown ranks, blockers and all-in payoffs serially before its regular parallel passes. The candidate plans storage in order and fills independent board tables on workers. A separate phase handles turn–river reversals after the original tables exist. Ordered histories still have separate strategy rows. Byte counts hold all-in wins and ties by turn because at most 44 rivers remain after both hands and four board cards are known. Flop aggregation uses ordered reductions. The first update parallelizes independent branches without combining fold payoffs from different histories.

The [forecast experiment](accuracy21.md) is available with `solveWideNative({ ...spot, predictionSchedule: 'damped' }, { binary, threads: 4 })`. Leaving out the option keeps the v2.0 forecast. Damping gradually halves the prediction coefficient from step 65 through 128. It applies to both compact and float32 storage. The six fixed wins also occur with the released binary. Damping has no effect at 32 steps and only a partial effect at 96. In the timed trials both throughput and convergence matter. In particular, both timed losses occur on 6c 8s Qd Tc where OpenSolver completed more steps. With one worker v2.0 edged ahead of OpenSolver on this tree and the candidate fell behind.

## Parallel setup and convergence on six new trees

Each entry lists Riffle v2.0 / candidate with damping / weston/OpenSolver. Times are milliseconds. Setup and fixed clocks are medians of three rotated runs per tree. Timed entries use one solve each. The two Riffle builds agreed on both EVs and floors in all 12 fixed controls with the original forecast. One-step uniform checks covered 378 action menus.

| Workers | Median 1→4 speedup | Lower gap vs OpenSolver, fixed | Lower gap vs OpenSolver, timed | Higher timed iterations vs OpenSolver | Faster fixed clock vs OpenSolver | Lower peak vs OpenSolver, fixed |
|---|---:|---:|---:|---:|---:|---:|
| 1 | — | 6 / 6 | 6 / 5 | 5 / 5 | 6 / 5 | 6 / 6 |
| 4 | 2.37× / 2.44× / 2.17× | 6 / 6 | 4 / 5 | 4 / 5 | 6 / 6 | 6 / 6 |

Counts are wins out of six, v2.0 / candidate. The speedup column gives the three engines in order.

### 1 worker

| Board | Fixed steps | Setup | Fixed clock | Fixed gap | Peak MiB | Timed steps | Timed gap | Actual clock |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| As Ks Qh | 32 | 22.2 / 21.1 / 13.3 | 742.5 / 831.7 / 1953.1 | 0.137175 / 0.137175 / 0.217723 | 29.5 / 29.5 / 39.1 | 127 / 123 / 45 | 0.005817 / 0.003881 / 0.061526 | 3007.5 / 3005.2 / 3000.4 |
| Kh 2d Kc | 32 | 25.9 / 60.1 / 11.3 | 1150.1 / 987.7 / 2546.9 | 0.798525 / 0.798525 / 1.219326 | 34.5 / 34.5 / 45.0 | 88 / 83 / 39 | 0.117438 / 0.136023 / 0.968005 | 3011.1 / 3013.5 / 3010.1 |
| As 6c 7s | 32 | 34.4 / 41.0 / 10.3 | 911.4 / 1064.6 / 2216.3 | 0.221411 / 0.221411 / 0.358956 | 34.9 / 34.9 / 45.0 | 98 / 92 / 44 | 0.023402 / 0.024640 / 0.170229 | 3019.4 / 3029.5 / 3014.5 |
| 6c 8s Qd Tc | 96 | 2.5 / 5.6 / 1.1 | 277.9 / 317.1 / 306.9 | 0.252562 / 0.232566 / 0.275399 | 8.1 / 8.2 / 10.2 | 339 / 295 / 353 | 0.027042 / 0.028431 / 0.027126 | 1002.4 / 1000.7 / 1000.5 |
| 3d 6h Jh 7h | 96 | 2.9 / 2.7 / 1.3 | 287.3 / 222.8 / 361.9 | 0.234940 / 0.217497 / 0.313881 | 7.7 / 7.9 / 11.3 | 379 / 316 / 289 | 0.023670 / 0.025777 / 0.050406 | 1000.5 / 1002.1 / 1000.5 |
| 3d 9d Ah 3h | 96 | 3.4 / 2.0 / 1.4 | 219.7 / 202.4 / 304.3 | 0.225962 / 0.211826 / 0.361608 | 8.6 / 8.5 / 10.3 | 385 / 346 / 315 | 0.018736 / 0.018506 / 0.032117 | 1000.1 / 1000.7 / 1002.0 |

Median paired setup change vs v2.0 was +7.1%. The candidate used less time on 3/6 trees.

Median paired clock change vs v2.0 was +2.1%. The candidate used less time on 3/6 trees.

### 4 workers

| Board | Fixed steps | Setup | Fixed clock | Fixed gap | Peak MiB | Timed steps | Timed gap | Actual clock |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| As Ks Qh | 32 | 29.9 / 11.8 / 10.9 | 273.3 / 266.7 / 686.0 | 0.137175 / 0.137175 / 0.217723 | 29.9 / 29.9 / 39.7 | 355 / 342 / 285 | 0.001059 / 0.000910 / 0.001567 | 3001.6 / 3006.4 / 3005.6 |
| Kh 2d Kc | 32 | 71.7 / 56.5 / 8.0 | 483.8 / 473.4 / 1013.5 | 0.798525 / 0.798525 / 1.219326 | 35.0 / 35.0 / 45.2 | 300 / 316 / 164 | 0.015133 / 0.011378 / 0.053545 | 3002.9 / 3000.2 / 3015.0 |
| As 6c 7s | 32 | 30.4 / 32.0 / 9.1 | 475.7 / 470.2 / 842.0 | 0.221411 / 0.221411 / 0.358956 | 35.3 / 35.4 / 45.3 | 307 / 283 / 137 | 0.003036 / 0.002748 / 0.020774 | 3008.2 / 3008.0 / 3006.3 |
| 6c 8s Qd Tc | 96 | 3.6 / 5.2 / 2.4 | 150.7 / 106.2 / 241.7 | 0.252562 / 0.232566 / 0.275399 | 8.5 / 8.5 / 10.8 | 326 / 333 / 444 | 0.030395 / 0.023209 / 0.016047 | 1004.7 / 1001.4 / 1001.2 |
| 3d 6h Jh 7h | 96 | 3.1 / 2.2 / 1.8 | 116.8 / 196.9 / 197.8 | 0.234940 / 0.217497 / 0.313881 | 7.8 / 7.9 / 12.0 | 651 / 983 / 715 | 0.010317 / 0.004723 / 0.008717 | 1000.1 / 1000.6 / 1000.3 |
| 3d 9d Ah 3h | 96 | 3.5 / 2.0 / 2.6 | 93.3 / 77.4 / 187.9 | 0.225962 / 0.211826 / 0.361608 | 8.2 / 7.7 / 11.2 | 980 / 1075 / 595 | 0.004581 / 0.003400 / 0.009802 | 1000.5 / 1000.1 / 1000.5 |

Median paired setup change vs v2.0 was -24.1%. The candidate used less time on 4/6 trees.

Median paired clock change vs v2.0 was -2.3%. The candidate used less time on 5/6 trees.

## Protocol and limitations

- The reference is the heads-up poker project [weston/OpenSolver](https://github.com/weston/OpenSolver/tree/91580f6b6b0b536d4e92b95d886576ac9a35b680). The [2.0 harness](blind20.md#controls-and-limits) changes only output precision in its reporting interface. Both programs score their own average strategies. The gap in chips per deal is half the starting pot minus half the sum of the guaranteed payoffs against perfect responses for the two seats. This measures vulnerability in the specified betting tree. It does not measure match wins.
- The [fixture generator](../../scripts/parallel21-fixtures.py) fixes weighted ranges and three flop and three turn boards with asymmetric bets, raises and all-ins. The inputs use SHA-256 `ba20cf21b373836dc027a39c3ef77c6e54ddcc960b2956f005185b22487d5c26`. The runner rejects overlaps with the five listed earlier fixture sets by board or exact wager line. The input set was fixed before the first comparison. A preliminary run stopped on a v2.0 parity failure on tree four. Batching first-step folds had changed floating-point reduction order. The complete rerun used the original addition order, identical settings and the same six inputs. These are new trees, with some seen during that correction. They no longer qualify as an untouched holdout.
- Each fixed cell uses three processes per solver with each solver appearing once in each position. One timed trial per cell gives only a snapshot. The budget includes setup and stops after a complete iteration, so runs can exceed the 3,000 ms flop or 1,000 ms turn target. The clocks exclude process startup, scoring and export. Peak Linux resident memory includes final scoring. We used CPU 4 and CPUs 4–7 of a shared AMD EPYC 9V74 with GCC 14.2 and Node 24. This small study has no dedicated machine or hardware performance counters.
- For the additional parity controls we compared v2.0 to the new implementation with the default prediction schedule. We checked both seat values, both best-response guarantees and the shape of the tree. This checks these endpoints and does not establish equality for every game.

## Reproduce

Verify the archives with Python 3 from the repository root. To measure afresh, build the pinned reference as in [OpenSolver setup](open19.md) and set OPENSOLVER to the absolute source directory containing its build objects. Use four available CPUs. Set RELEASE to the tag or the public commit 5d855f8cb436a4561366ac59179ce17a075ce9c0.

```sh
python3 scripts/parallel21-summary.py
python3 scripts/parallel21-fixtures.py | sha256sum
work=$(mktemp -d)
git worktree add --detach "$work/release" "${RELEASE:-v2.0.0}"
build_native() {
  node --import tsx --input-type=module -e 'import {buildNative} from "./research/solver/native.ts"; buildNative(process.argv[1])' "$1"
}
npm ci
build_native "$work/candidate"
(cd "$work/release" && npm ci && build_native "$work/base")
python3 scripts/blind20.py build "$OPENSOLVER" "$work"
taskset -c 4-7 python3 scripts/parallel21.py "$work/base" "$work/candidate" "$work/precise" "$work/run"
python3 scripts/parallel21-summary.py "$work/run"
git worktree remove "$work/release"
```
