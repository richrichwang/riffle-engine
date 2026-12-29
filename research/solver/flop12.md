# Riffle 1.2 against poker-flopsolve on full, multi-size flops

At **40 passes per engine**, Riffle 1.2 won two of the three boards. Its mean seat-swapped edge was **+0.05791% of the starting pot**, up from +0.05351% for 1.1. The change was small and one previous win became a loss. Mean exploitability was 2.53881% for Riffle versus 2.64122% for the peer, 3.88% lower in relative terms.

The three positions share one range pair, stack and betting tree. Exact expectations remove hand-sampling noise. They leave uncertainty about how these results generalize to other games.

## Forty passes each

All values below are chips per 100-chip starting pot. The peer played the same 40-pass profile in both comparisons. Lower gap means less exploitable. Positive edge means Riffle earned more after swapping seats.

| Flop     | 1.1 gap | 1.2 gap | Peer gap | 1.1 edge | 1.2 edge | Edge change |
| -------- | ------: | ------: | -------: | -------: | -------: | ----------: |
| Jh 8h 5s | 1.82245 | 1.97054 |  1.99109 | +0.03156 | −0.00179 |    −0.03335 |
| Tc 5c 3c | 2.77866 | 2.71000 |  2.40022 | +0.04467 | +0.07845 |    +0.03378 |
| Ah 9c 9d | 3.45273 | 2.93589 |  3.53235 | +0.08428 | +0.09705 |    +0.01277 |
| Mean     | 2.68461 | 2.53881 |  2.64122 | +0.05351 | +0.05791 |    +0.00440 |

Across these three fixed solves Riffle took 127.40 seconds versus 133.71 for the peer. Riffle spent 110.93 seconds training versus 125.87 for the peer, then spent an additional 9.99 seconds exporting the policy across the three boards. Neither engine was faster on every board.

| Flop     | Riffle 1.2 OOP vs peer IP | Riffle 1.2 IP vs peer OOP | Riffle 1.2 seconds | Peer seconds |
| -------- | ------------------------: | ------------------------: | -----------------: | -----------: |
| Jh 8h 5s |                   47.2612 |                   52.7352 |              48.05 |        58.60 |
| Tc 5c 3c |                   49.5916 |                   50.5653 |              31.64 |        26.06 |
| Ah 9c 9d |                   54.6815 |                   45.5126 |              47.71 |        49.05 |

## Equal time targets

At a **60-second target each**, Riffle's mean edge was **+0.16988% of the starting pot**, positive in 5 of 6 pairings. Mean exploitability was 0.99179% versus 1.60841% for the peer. Riffle completed 405 passes in 362.39 seconds and the peer completed 387 in 360.59 seconds. The widest difference between a pair's elapsed times was 2.26%. All trials count equally.

R is Riffle 1.2 and P is poker-flopsolve. The first column after the board shows which engine went first.

| Flop     | First | Passes, R / P | Seconds, R / P | Spread |      Gap, R / P |   R OOP / IP vs P |   R edge |
| -------- | ----- | ------------: | -------------: | -----: | --------------: | ----------------: | -------: |
| Jh 8h 5s | R     |       51 / 42 |  60.57 / 59.89 |  1.13% | 1.1536 / 1.7986 | 47.5674 / 52.9070 | +0.23719 |
| Tc 5c 3c | P     |      102 / 97 |  61.66 / 60.30 |  2.26% | 0.4213 / 0.5554 | 49.8876 / 50.1620 | +0.02482 |
| Ah 9c 9d | R     |       55 / 51 |  59.76 / 60.90 |  1.91% | 1.3335 / 2.3438 | 54.8769 / 45.5624 | +0.21963 |
| Jh 8h 5s | P     |       49 / 45 |  60.52 / 59.91 |  1.01% | 1.2479 / 1.5631 | 47.4530 / 52.7824 | +0.11768 |
| Tc 5c 3c | R     |      92 / 107 |  60.01 / 59.70 |  0.51% | 0.5164 / 0.4979 | 49.8291 / 50.1092 | -0.03085 |
| Ah 9c 9d | P     |       56 / 45 |  59.88 / 59.88 |  0.01% | 1.2779 / 2.8917 | 55.0841 / 45.8174 | +0.45078 |

Averaging the two trials per board gives **+0.17743** on Jh 8h 5s, **−0.00301** on Tc 5c 3c and **+0.33521** on Ah 9c 9d. The paired board contributes most of the aggregate gain. The monotone board changed sign when the run order reversed. Training on that board took 541 versus 604 ms per pass in the first pair, then 606 versus 544 ms in the second. Small differences in elapsed time can conceal a substantial change in the number of completed passes. Two repetitions cannot separate order effects from shared-host variability.

## Why the iteration score can move against Riffle

The new default for full, multi-size games changes the strategy average from iteration weight t⁴ to t⁵, the positive-regret exponent from 1.5 to 1.4 and the negative regret carried forward from 50% to 25%. On a 40-pass root with constant reach, the last five passes now contribute 54.65% of the average, up from 48.26%. The first twenty contribute 1.68%, down from 3.32%. Deeper in the tree each player's own reach also affects these weights. Recent strategy changes matter more, including ones that are still oscillating. The side-by-side results measure the combined change. They cannot identify how much each parameter contributed.

Jh 8h 5s shows why the two metrics need separate reporting. At pass 40 Riffle's gap is 1.97054, below the peer's 1.99109. Swapping the peer into the opposite seat costs Riffle 0.01413 chips out of position relative to self-play and gains it 0.01056 in position. Half their sum is **−0.00179**. With the same peer strategy, the old release earned 0.02477 more OOP and 0.04193 more IP. The full policy replay confirms the self-play values. This comparison locates the change by seat. It does not identify a single action as the cause.

Tc 5c 3c goes the other way. At 40 passes Riffle wins **+0.07845** even though the peer has the smaller gap. It also shows the cost of exporting a dense policy. The training loops differ by 0.75 seconds. Riffle spends 4.62 seconds expanding the policy, most of the 5.57-second elapsed-time difference. The compact representation saves work during training, while the public hand-order tables still cover every physical board.

## What the solvers played

Each solve starts with 100 chips in the pot and 275 more per player, no rake. Both positions use the same menu on each street. The out-of-position player can lead. The in-position player can open after a check.

| Street | Opening bets, % pot | Raise increment, % pot after call | Public decisions | Action branches | Raises | Of which non-all-in |
| ------ | ------------------- | --------------------------------- | ---------------: | --------------: | -----: | ------------------: |
| Flop   | 33, 100             | 75                                |               10 |              26 |      4 |                   2 |
| Turn   | 50, 100             | 75                                |            2,646 |           6,566 |    784 |                  98 |
| River  | 50, 150             | 75                                |          324,576 |         738,528 | 47,040 |               4,704 |
| Total  |                     |                                   |          327,232 |         745,120 | 47,828 |               4,804 |

The cap allows one raise after an opening bet on each street, including check-raises. Bet 33 into 100 and a full raise goes to 158. Bet 100 and that raise hits the 275-chip stack. Whole-chip rounding, the minimum legal raise, clipping at the remaining stack and merging duplicate targets apply throughout. Riffle counts raises beyond the opener. The peer counts the opener, so the caps are 1 and 2 respectively. The peer uses `chipScale: 1` and adds no discretionary shove.

The 327,232 decision count includes each distinct ordered public board and action history, before accounting for private hands. That is 5.76 times the 56,842 in the [v1.1 comparison](flop11.md). The stack, ranges and action menu changed, so elapsed times across those two studies measure different work. The old engine also plays the **new** game here for a direct control.

Both seats use the mixed-frequency three-bet template in [panel.mjs](../../scripts/panel.mjs), with its stack overridden to 275. Frequencies include 25% premium hands in position and 50% marginal hands. These are constructed ranges. No opponent-specific training, hand bucketing, sampling or hand-history data entered the match. Later entries override earlier frequencies in the range strings.

```text
OOP 77+,A8s+,A2s:0.5,A3s:0.5,A4s,A5s,K9s+,QTs+,JTs,T9s,98s:0.5,87s:0.5,AJo+,KQo,ATo:0.5,KJo:0.5
IP  44+,A8s+,A5s,A4s,K9s+,Q9s+,J9s+,T8s+,98s,87s,76s,65s,AJo+,KQo,AA:0.25,KK:0.25,AKs:0.25,AKo:0.5,44:0.5
```

| Board    | OOP × IP combos | Legal private deals | Representative runouts | Dense strategy and regret tables, MiB |
| -------- | --------------: | ------------------: | ---------------------: | ------------------------------------: |
| Jh 8h 5s |       180 × 183 |              28,621 |                  1,429 |                                 948.8 |
| Tc 5c 3c |       187 × 192 |              31,307 |                    675 |                                 990.6 |
| Ah 9c 9d |       162 × 169 |              23,785 |                  1,476 |                                 865.2 |

All 49 × 48 ordered public runouts are integrated. A particular legal private deal leaves 45 × 44 ordered runouts. Exact suit symmetries reduce the training work, most on the monotone board. Table bytes describe Riffle's logical two-float storage before symmetry reduction. Peak process RSS also includes both profiles, JavaScript, WASM and the audit.

## What was measured

A trial starts a new Node process. Riffle uses its full-flop WASM backend with 48 rivers per turn. The peer is `poker-flopsolve@0.5.0`, WASM DCFR, f32, one worker. A reported iteration updates both players. Equal passes can have different arithmetic, memory traffic and wall time.

- **Fixed** uses 40 iterations per engine on each board. The v1.1 control uses that release's source on the same fixture. Replaying it loads the checked-in, checksum-verified 1.1.0 archive.
- **Timed** uses two independent 60,000 ms targets per board and engine. Order reverses on the second pair. Setup, solving, profile scoring and export or snapshot count. Node startup, module imports, explicit garbage collection between runs, and subsequent cross-play do not. Each solver finishes whole passes, estimating the remaining work for scoring and export. The peer reserves two passes for scoring and rounds to the nearest full pass. This is a soft budget. Spread is 100 × (longer time / shorter time − 1).
- The machine reported AMD EPYC 9V74, Node 24.24.0 on Linux. Each pairing ran sequentially on one pinned logical CPU. Two pairings could run concurrently on CPUs 2 and 4 with shared host resources. A low-priority regression test also shared CPU 2 during the paired fixed solve and the beginning of the first two-tone clock trial. The process CPU and wall measurements are both in the raw records. Repetition measures timing variability. Two repetitions of one position do not add another board to the sample.

### Scoring checks

The [audit](../../scripts/flop12audit.mjs) expands public boards, checks combination weights, compares both engines' action order, players, transitions, pots and terminal payoffs, then maps both hole cards through each board's suit permutation. It queries the peer's average strategy and replays both seating assignments through Riffle's TypeScript traversal. This includes zero-reach branches. Every physical decision must be visited exactly once across the two seating assignments, and the total number of action probabilities must match Riffle's dense table size. For each fixed v1.2 profile a separate TypeScript traversal of its exported policy must reproduce WASM self-play EV, both security floors and exploitability within 0.0001 chips. This is a single cross-play scorer. The peer independently supplies its own exploitability.

Each seat value includes half the starting pot. Riffle's edge = (Riffle OOP versus peer IP + Riffle IP versus peer OOP − 100) / 2. A positive value favors Riffle. Its exploitability is (100 − OOP security floor − IP security floor) / 2. Every seat must earn at least its security floor, and the edge must fall between minus Riffle's exploitability and plus the peer's exploitability. Those bounds allow either sign. A smaller best-response gap need not win against a particular approximate strategy.

## Reproduction

From the source repository root with dependencies installed, run the entire comparison serially or select a pairing. The serial command uses the same matchups and order within each pair. The published schedule ran both fixed two-tone and paired games, then both two-tone clock games on CPU 2. CPU 4 ran the monotone fixed game and alternated paired and monotone clock games, starting with paired. The two files [flop12.ndjson](flop12.ndjson) and [flop12-v11.ndjson](flop12-v11.ndjson) preserve individual results. Replay mode uses the recorded iteration counts to check the numerical outcomes without trying to repeat the wall clock. Within a board, row 0 is fixed and rows 1 and 2 are the clock trials.

```sh
node --expose-gc --import tsx scripts/flop12bench.mjs
node --expose-gc --import tsx scripts/flop12bench.mjs twoTone fixed 40 peer
node --expose-gc --import tsx scripts/flop12bench.mjs monotone timed 60000 current
node --expose-gc --import tsx scripts/flop12bench.mjs paired replay 1
node --expose-gc --import tsx scripts/flop12bench.mjs monotone baseline
node --import tsx --test research/solver/flop12.test.ts
```
