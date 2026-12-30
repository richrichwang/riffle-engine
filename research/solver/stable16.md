# Riffle 1.6.0 on wide turns and flops

**Riffle gained expected chips in all ten games at equal iterations and all ten on matched clocks against poker-flopsolve 0.5.0.** The mean advantage across both seats was +0.9957 and +1.1208 chips per 256-chip pot respectively. The smallest timed edge was 0.0081 chips. These ten games have informed development. The [six separate games](unseen16.md) test how well the result carries over to new boards and menus.

[Full game records](stable16.ndjson) · [Pre-deadline policies](stable16prefix.ndjson) · [Short runs](stable16short.ndjson) · [Longer runs](stable16long.ndjson) · [Riffle mode comparison](stable16modes.ndjson) · [Preview](wide16.md)

## Direct matches

In paired columns the first number is Riffle and the second is poker-flopsolve. A lower gap means lower exploitability. Positive edge favors Riffle. All money amounts are in chips. The fixed limit is 32 updates per flop or 56 per turn. Each update covers both players. The two rightmost columns summarize the policies at the time limit.

| Board | Fixed gap | Fixed edge | Budget, s | Timed steps | Timed gap | Timed edge |
|---|---:|---:|---:|---:|---:|---:|
| Qh 7h 4s 9s | 6.648 / 9.184 | 1.2515 | 30 | 152 / 153 | 1.030 / 1.800 | 0.3306 |
| Kd 9d 5c | 1.104 / 1.676 | 0.2213 | 45 | 237 / 176 | 0.023 / 0.051 | 0.0081 |
| Jc 7c 2d Ts | 6.978 / 9.546 | 1.5472 | 30 | 65 / 57 | 5.640 / 9.269 | 2.0253 |
| As 9s 6s | 14.831 / 16.128 | 0.7673 | 45 | 113 / 99 | 2.109 / 3.268 | 0.3431 |
| Th 9d 4h Qd | 9.421 / 14.648 | 1.6954 | 30 | 69 / 65 | 6.451 / 11.239 | 1.6524 |
| Qh 8h 3h | 12.989 / 15.407 | 1.3775 | 45 | 36 / 38 | 11.047 / 12.115 | 0.7309 |
| Ks Td 7s | 13.488 / 15.388 | 0.6886 | 20 | 24 / 22 | 21.530 / 26.983 | 1.6960 |
| Ah 8d 6h 4s | 8.375 / 8.167 | 0.1231 | 20 | 105 / 79 | 3.109 / 4.792 | 0.8715 |
| 5d 6d 7d | 20.364 / 23.236 | 1.7381 | 20 | 25 / 25 | 28.646 / 34.331 | 2.4426 |
| Tc 9h 8s 7d | 13.878 / 11.950 | 0.5476 | 20 | 79 / 71 | 6.652 / 8.833 | 1.1077 |

Riffle had lower exploitability in 8/10 fixed and 10/10 timed games. A smaller gap measures protection against a best response. It cannot tell us which strategy will profit in a particular pairing. For example, on Tc 9h 8s 7d, Riffle had a worse gap at 56 steps but earned 0.548 chips against this specific policy. Riffle completed more iterations on seven clocks, tied one and trailed on two. The [preview](wide16.md) completed more on nine.

Each solver uses one WebAssembly worker, the same weighted ranges, stack, bet sizes and raise limits, with no rake. The peer uses f32 DCFR. Riffle uses packed prediction on flop starts and compact on turns. Both use suit grouping. The [audit](../../scripts/flop12audit.mjs) checks menus and hand mappings, integrating compatible private holdings, mixed actions and every physical public runout (2,352 from a flop, 48 from a turn). The reported edge is half the sum of Riffle’s two seat returns after subtracting the starting pot once. The gap is half the pot minus half the sum of best-response floors. All fixed Riffle strategies were also scored by replay.

The wall clock starts at setup and covers training until the first complete update at or after the budget. Final scoring, export and review are extra. The largest observed overshoots were 843 ms for Riffle and 1,069 ms for the peer. To check whether the crossing step decided a match, we solved both policies again at exactly one step less than each timed count. Those counts correspond to the last completed updates before each clock ran out. Riffle retained positive edge and lower exploitability on 10/10, averaging +1.1470 chips. The [reconstruction](stable16prefix.ndjson) measures these earlier policies, with clocks from independent fixed-count reruns.

## Accuracy per byte

In the [preview](wide16.md), removing prediction saved one of three training vectors and hurt all five fixed-step flops. The new [TypeScript](wide.ts) and [WebAssembly](wasm/wide.cpp) updates store discounted cumulative regret and its one-step forecast together in the former regret slot. Each gets the eight exponent bits and seven fraction bits of bfloat16, with magnitude rounded up at a midpoint. The forecast adds 0.20 times the latest regret increment to the discounted accumulator. Only action selection reads the forecast. Positive discounting uses power 1.4, negative retention ramps to 0.95 and the reach-weighted strategy average keeps a full float32 vector with fifth-power weights.

| Flop at 32 updates | Preview compact gap | 1.5 predictive gap | 1.6 packed gap | Packed training MB |
|---|---:|---:|---:|---:|
| Kd 9d 5c | 1.2172 | 1.0823 | 1.1042 | 99.8 |
| As 9s 6s | 15.0796 | 14.9769 | 14.8313 | 230.5 |
| Qh 8h 3h | 13.7828 | 13.1823 | 12.9891 | 663.4 |
| Ks Td 7s | 14.5108 | 14.2453 | 13.4879 | 369.5 |
| 5d 6d 7d | 22.7657 | 20.4504 | 20.3638 | 362.2 |
| Mean | 13.4712 | 12.7875 | 12.5553 | |

Two 32-bit words per cell match compact and save one third versus the three in full prediction. The retained policy size is unchanged. Totals exclude game trees, hand maps, scratch space, caches and runtime overhead. These are default-to-default comparisons including any changes to traversal arithmetic. The solver can follow a different trajectory after rounding, especially near zero regret. There is no universal accuracy bound.

- On As 9s 6s, the [same 91-step peer](wide16loss.ndjson) earned 0.6265 chips against compact. [Packed prediction](stable16loss.ndjson) turned that into a Riffle gain of 0.1896 chips. Its gap was 2.9168 versus 6.3622 for compact and 3.0266 for predictive. Full prediction earned slightly more against the peer at +0.1990.
- On Kd 9d 5c, full prediction still won on accuracy. A [256-step follow-up](stable16precision.ndjson) scored 0.01700 for predictive, 0.01965 for compact and 0.01997 for packed. Choose `averaging: 'predictive'` for an unquantized reference. All three modes support full policy replay.

## Why short solves changed

[Paired profiling](setup16.md) isolated repeated hand ranking, sorting, card maps and allocation. Reusing board masks and private hand scores, sorting typed keys and building child indices in one pass reduced median relative setup time by 54.5% against the preview. The paired controls reproduced the same EVs and floors. For eligible packed flops the WebAssembly kernel also counts wins minus losses for each compatible private pair on turn all-ins. Multiplying by the current opponent reach still happens on every visit. This saves repeated river sweeps at a setup cost. The cache requires at least eight showdown roots and at most 8 MiB in total.

Each time below is a median of four fresh-process solves including setup and training at identical step counts. Differences are relative to poker-flopsolve. Negative percentages favor Riffle. The first solver alternates in an ABBA pattern for each game. The short counts come from the earlier panel and the longer counts are four times as large.

| Board | Steps | Short ms | Change | Steps | Longer ms | Change |
|---|---:|---:|---:|---:|---:|---:|
| Qh 7h 4s 9s | 10 | 2108 / 2089 | 0.9% | 40 | 6651 / 6538 | 1.7% |
| Kd 9d 5c | 8 | 2384 / 2433 | -2.0% | 32 | 7802 / 9997 | -22.0% |
| Jc 7c 2d Ts | 4 | 2534 / 2479 | 2.2% | 16 | 8394 / 10150 | -17.3% |
| As 9s 6s | 4 | 1969 / 2074 | -5.1% | 16 | 6184 / 7375 | -16.1% |
| Th 9d 4h Qd | 4 | 2099 / 2132 | -1.6% | 16 | 7375 / 7813 | -5.6% |
| Qh 8h 3h | 3 | 5203 / 5359 | -2.9% | 12 | 16158 / 16093 | 0.4% |
| Ks Td 7s | 3 | 2378 / 2814 | -15.5% | 12 | 8682 / 10906 | -20.4% |
| Ah 8d 6h 4s | 10 | 2192 / 2528 | -13.3% | 40 | 7638 / 9004 | -15.2% |
| 5d 6d 7d | 3 | 2738 / 2355 | 16.3% | 12 | 7881 / 9261 | -14.9% |
| Tc 9h 8s 7d | 7 | 2227 / 2531 | -12.0% | 28 | 8524 / 10418 | -18.2% |

Riffle was quicker on **7/10 short games** (preview 3/10) and **8/10 longer games** (preview 7/10). The median ratio of per-game times was 0.975 short and 0.843 longer. Training alone was 2.4% slower short and 13.5% faster longer. On 5d 6d 7d, setup was 20.8% faster but the first three updates cost 20.9% more than the peer. At 12 steps Riffle was faster overall. Process peak RSS was about 1.77 times the peer on short runs and 1.75 times on longer runs. Peak includes scoring and export where performed. The peer speed runner stops after training. These peaks describe these particular processes, with different work after the timed portion.

A separate [45-run test](stable16modes.ndjson) rotated the three Riffle modes at the short flop counts, with the same source loader and setup improvements. Median per-board ratios for packed versus full prediction were 0.840 for time and 0.790 for process peak RSS. Against compact they were 1.044 and 1.001 respectively. Packed beat full prediction on time on five boards and compact on two. Packed training alone was 3.2% quicker than compact at the median, while setup cost 14.7% more. Compact remains useful on short jobs.

Runs used Node 24.24.0 on a shared AMD EPYC 9V74. Each pair ran sequentially on a pinned logical CPU. Other games ran concurrently. All observations, including stalls, are retained. One fixed-step turn was contending with a diagnostic process. Use the separate repeated timings for speed. Small margins can move with machine load. The ten games, plus six [held-out controls](unseen16.md), cover one opponent and selected trees. [Published reference scores](external16.md) do not establish a commercial or championship match result.

## Reproduce

Use a Node 24 checkout on Linux with several GiB free and a permitted CPU number. The Python reporter reads archived observations. The commands below write new observations to standard output. Prefix replay uses the archived budgets’ step counts.

```sh
npm ci
python3 scripts/stable16report.py
games="turn flop rust-turn rust-flop deep-turn deep-flop rust-a-flop rust-a-turn rust-b-flop rust-b-turn"
for g in $games; do
  case "$g" in
    turn|flop|rust-flop|deep-turn|rust-b-turn) fixed=peer,stable; timed=stable,peer ;;
    *) fixed=stable,peer; timed=peer,stable ;;
  esac
  taskset -c 0 node --expose-gc --import tsx scripts/wide15bench.mjs "$g" fixed "$fixed"
  taskset -c 0 node --expose-gc --import tsx scripts/wide15bench.mjs "$g" timed "$timed"
  taskset -c 0 node --expose-gc --import tsx scripts/wide15bench.mjs "$g" prefix stable,peer
done
taskset -c 0 sh scripts/stable16speed.sh 1 $games
taskset -c 0 sh scripts/stable16speed.sh 4 $games
taskset -c 0 sh scripts/stable16modes.sh flop rust-flop deep-flop rust-a-flop rust-b-flop
node --import tsx scripts/wide16loss.mjs 91 91 packedPredictive
for mode in compact predictive packedPredictive; do
  node --import tsx scripts/stable16precision.mjs "$mode"
done
node --import tsx --test research/solver/stable16.test.ts research/solver/packedPredictive16.test.ts
```
