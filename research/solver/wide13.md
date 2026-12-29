# Wide turn and flop study for Riffle 1.3

**Recommendation.** Keep the balanced opening on multi-size refined turns. At 136 passes, all four turn gaps were lower than both 1.2 and the peer, with four positive edges. The balanced prior is **opt-in on flops**. It flipped the development board from −0.00179 to +0.10194 chips at 40 passes, but the unseen `Th 7h 2d` went from +0.03715 to −0.10750 and the gap rose from 1.83237 to 2.23964. The new compact exporter works under either setting. With the turn default, seven of eight clock trials had both a positive edge and a lower gap than the peer. The two trials on `Ad Td 6s 9s` disagreed on both measures.

With the balanced start selected on all six boards, Riffle 1.3 scored a positive seat-swapped edge against poker-flopsolve in **5 of 6 equal-iteration matches** and **9 of 10 equal-budget trials**. The gap was lower than the peer’s in 14 of 16 trials. Relative to 1.2, the gap decreased in 11 trials and edge against the same opponent increased in 11. All three measured clocks were within 5% of one another on each timed board. These are expected values from exhaustive enumeration of two fixed trees on a small sample. They do not establish a ranking in a poker tournament.

## What changed

At the first visit, uniform initialization treats every size as a separate choice. Adding bets of 25%, 50% and 100% gives the player a 75% total betting frequency before any learning. Facing a bet with two raises available, half the mass goes to raising. Moreover, during an alternating update the second seat can already see the first seat’s new regrets.

The new `openingPrior` option fixes an initial policy for both seat updates **only on the starting street of the first pass**. With `balanced`, check receives 50% and bets share 50%. Facing a bet, fold receives 35%, call 45%, and raises split 20%. If there is no raise, call receives 65%. Forced actions stay forced. The ordinary alternating updates then take over. There are no permanent action restrictions or opponent-specific exceptions.

The default is `balanced` for refined turn solves with split bet sizes or raises. On flops, the default remains `uniform`. The benchmark explicitly opts into `balanced` for every Riffle 1.3 game to make the candidate’s tradeoffs visible. Explicit `uniform` restores the 1.2 initialization and its ordinary alternating first pass. Sampled flops, single-size no-raise defaults and older averaging schedules keep their earlier behavior. Discounting and accumulation are unchanged, with refined positive-regret exponent 1.4, negative retention 0.25 and fifth-power averaging.

The original connected turn and two-tone flop were development boards. We explored discount changes, reduced turn trees and several starting mixes. Applying the balanced start to both flop and turn in a flop solve was a clear failure. On `Jh 8h 5s` at 40 passes, that version had a 2.24488 gap and −0.08342 edge. Restricting it to the starting street lowered the gap to 1.82452 and raised edge to +0.10194. To reproduce the rejected experiment in a scratch checkout, change the board-length condition in `usePrior` from `frame.board.length === boardLength` to `frame.board.length < 5` and run `twoTone fixed`. The three new boards `Ad Td 6s 9s`, `Qd 6c 5h Td` and `Th 7h 2d` were held out of prior selection. `Ks 9d 3c 2h` is an additional historical control.

## Equal iterations

Units are chips per deal. Gap is two-player exploitability, half the sum of best-response losses. Lower is better. Edge is the mean of the two seat EVs against the same frozen peer, less half the starting pot. Positive favors Riffle. Riffle versions are each matched to that peer, so a larger edge is not a direct match win over the older version.

| Board | Passes (1.2 / 1.3 / peer) | Gap (1.2 / 1.3 / peer) | 1.2 edge | 1.3 edge | Seconds (1.2 / 1.3 / peer) |
| --- | --- | --- | --- | --- | --- |
| `Jh 8h 5s 7s` | 136 / 136 / 136 | 1.1625 / 0.6589 / 0.8584 | -0.17246 | +0.10879 | 14.550 / 13.478 / 13.946 |
| `Ad Td 6s 9s` | 136 / 136 / 136 | 1.2452 / 0.6815 / 0.8820 | -0.25060 | +0.02018 | 13.525 / 12.521 / 14.263 |
| `Qd 6c 5h Td` | 136 / 136 / 136 | 0.6985 / 0.6107 / 1.4823 | +0.28679 | +0.31310 | 18.567 / 19.177 / 23.191 |
| `Ks 9d 3c 2h` | 136 / 136 / 136 | 1.1991 / 0.7773 / 1.1391 | -0.09060 | +0.06116 | 21.577 / 19.854 / 24.071 |
| `Jh 8h 5s` | 40 / 40 / 40 | 1.9705 / 1.8245 / 1.9911 | -0.00179 | +0.10194 | 50.056 / 47.321 / 48.193 |
| `Th 7h 2d` | 40 / 40 / 40 | 1.8324 / 2.2396 / 1.9448 | +0.03715 | -0.10750 | 52.139 / 48.177 / 64.811 |

## Equal budgets

Each turn solver got a 12-second target and each flop solver got 35 seconds. The clocks cover construction, full passes, scoring and policy export. Stop estimates reserve scoring and export time and finish on a whole iteration. Evaluation of a frozen matchup runs outside both clocks. Spread equals 100 times the ratio of longest to shortest wall time minus 100.

| Board | Passes (1.2 / 1.3 / peer) | Gap (1.2 / 1.3 / peer) | 1.2 edge | 1.3 edge | Seconds (1.2 / 1.3 / peer) |
| --- | --- | --- | --- | --- | --- |
| `Jh 8h 5s 7s` | 105 / 106 / 100 | 2.0966 / 0.9767 / 1.5175 | -0.19432 | +0.27771 | 11.987 / 12.019 / 12.053 |
| `Ad Td 6s 9s` | 99 / 86 / 109 | 1.4248 / 1.7171 / 1.3444 | -0.13379 | -0.20408 | 11.903 / 11.965 / 12.098 |
| `Qd 6c 5h Td` | 85 / 76 / 60 | 1.8117 / 2.0071 / 4.8601 | +1.12523 | +1.07384 | 11.826 / 12.096 / 12.116 |
| `Ks 9d 3c 2h` | 68 / 78 / 61 | 3.5953 / 2.3739 / 5.3661 | +0.72143 | +0.97170 | 11.789 / 11.986 / 11.949 |
| `Jh 8h 5s` | 27 / 28 / 25 | 4.5625 / 3.7858 / 4.7776 | +0.27086 | +0.54962 | 35.235 / 34.476 / 34.908 |
| `Th 7h 2d` | 25 / 26 / 21 | 5.0472 / 5.8956 / 6.6215 | +0.72044 | +0.38632 | 33.906 / 35.353 / 33.826 |

### Reversed turn order

We added a second trial on every turn after observing that Riffle 1.3 used only 88.6% CPU time relative to wall time in the `Ad Td 6s 9s` timed run, against 98.8% for the peer. Both original clocks and losses stay in the records. The check reversed the order of the Riffle versions on another pinned CPU and kept the same evaluator and deadline.

| Board | Passes (1.2 / 1.3 / peer) | Gap (1.2 / 1.3 / peer) | 1.2 edge | 1.3 edge | Seconds (1.2 / 1.3 / peer) |
| --- | --- | --- | --- | --- | --- |
| `Jh 8h 5s 7s` | 106 / 109 / 92 | 2.0552 / 0.9325 / 1.7961 | -0.08364 | +0.41378 | 12.093 / 11.924 / 12.106 |
| `Ad Td 6s 9s` | 108 / 101 / 105 | 1.2951 / 1.3294 / 1.4284 | -0.01247 | +0.01846 | 11.827 / 12.041 / 12.048 |
| `Qd 6c 5h Td` | 80 / 84 / 64 | 2.0700 / 1.5944 / 4.3397 | +0.75346 | +0.98900 | 11.838 / 12.076 / 11.926 |
| `Ks 9d 3c 2h` | 80 / 79 / 66 | 2.6326 / 2.3193 / 4.6286 | +0.75662 | +0.71056 | 11.864 / 12.229 / 12.049 |

The largest measured spread was 4.51%. On the 10 rows within 5% Riffle 1.3 had 9 positive edges and 9 lower gaps than the peer. Each turn received two timed trials and each flop one. Differences of fractions of a second and a pass or two can reflect scheduling, garbage collection or clock estimation.

## Where the turn edge moved

Each component averages the effect of substituting the peer’s policy on one street in both possible street orders. Together they recover the total seat-swapped edge. The decomposition is descriptive because the later street sees different ranges when earlier decisions change.

| Turn | Turn edge 1.2 → 1.3 | River edge 1.2 → 1.3 |
| --- | --- | --- |
| `Jh 8h 5s 7s` | -0.12530 → +0.03586 | -0.04716 → +0.07293 |
| `Ad Td 6s 9s` | -0.14365 → +0.01762 | -0.10695 → +0.00256 |
| `Qd 6c 5h Td` | +0.13038 → +0.14358 | +0.15641 → +0.16952 |
| `Ks 9d 3c 2h` | -0.06292 → +0.03061 | -0.02767 → +0.03056 |

On the connected turn the biggest improvement came from hands already holding trips. Their combo-weighted contribution moved from −0.13291 to +0.08522 chips. High-card hands deteriorated from +0.02071 to −0.06835. This is a finite-iteration sensitivity to early reaches, and reducing exploitability alone cannot guarantee a positive head-to-head result.

## Cost of producing a usable policy

| Board | Hands (OOP / IP) | River representatives | Training seconds 1.2 → 1.3 | Export ms 1.2 → 1.3 | Policy MiB 1.2 → 1.3 |
| --- | --- | --- | --- | --- | --- |
| `Jh 8h 5s 7s` | 273 / 250 | 35 | 14.05 → 13.22 | 222.8 → 15.7 | 43.34 → 31.72 |
| `Ad Td 6s 9s` | 265 / 227 | 35 | 12.99 → 12.27 | 209.1 → 29.6 | 40.77 → 29.85 |
| `Qd 6c 5h Td` | 268 / 238 | 48 | 18.05 → 18.76 | 244.8 → 16.7 | 41.93 → 42.01 |
| `Ks 9d 3c 2h` | 289 / 256 | 48 | 21.03 → 19.53 | 147.3 → 21.6 | 45.16 → 45.24 |
| `Jh 8h 5s` | 180 / 183 | 1429 | 45.21 → 43.75 | 2483.3 → 1119.9 | 474.40 → 290.89 |
| `Th 7h 2d` | 184 / 192 | 1429 | 46.43 → 45.00 | 3776.5 → 729.6 | 491.39 → 301.12 |

The old WebAssembly exporter reordered every river action into hand-major rows, duplicating suit-equivalent boards. Riffle now copies only the accumulated action columns from the WebAssembly arena. It keeps a hand-index permutation for each physical river and reconstructs rows when requested, including double suit swaps across the turn and river. The arena, regrets and scratch space can then be released. Every legal decision remains queryable.

`policyBytes` counts retained action sums. It excludes permutation indices, matchup data, other objects and temporary allocations. For 1.2 it equals half of `strategyBytes`, the dense training capacity. With no equivalent suits, padding odd-length vectors can make the compact action columns slightly larger. On the two full flop games, training still accounts for 92.46% and 93.40% of 1.3 elapsed time. On `Qd 6c 5h Td` the faster export saved roughly 0.23 s, but the training phase took 0.71 s longer. The total solve still slowed down.

## Protocol

One fresh Node v24.24.0 process per board and budget on AMD EPYC 9V74 80-Core Processor, pinned to one logical core per process. Independent jobs ran on separate logical CPUs (turns on 4, repeat on 1, flops on 2). Each process first froze poker-flopsolve 0.5.0 (one WebAssembly worker, f32 DCFR), then alternated the order of the two Riffle versions across boards and protocols. The 1.2 implementation is imported from the SHA-256 checked release archive. All games traverse every legal remaining public card, with exact suit equivalence during training. The independent turn evaluator checks both versions’ EVs, gaps, and both seat matchups. The flop evaluator checks the physical action maps, both matchups and, on fixed rows, each Riffle version’s full physical-board replay and best responses.

The 200-chip turn tree uses a 1,000-chip stack, 25/50/100% bets and 50/100% raises up to two raises on both streets. It has 16,838 physical decision nodes. The 100-chip flop tree uses a 275-chip stack with 33/100%, 50/100% and 50/150% bets, plus one 75% raise per street. It has 327,232 physical decision nodes and 2,352 ordered runouts. The script fixes the weighted ranges and exact peer sizing conversions. The records include both seat values, every clock, policy size and replay audits.

## Reproduce

```sh
npm ci
node --expose-gc --import tsx scripts/wide13bench.mjs > /tmp/wide13.ndjson
node --expose-gc --import tsx scripts/wide13bench.mjs connected replay-timed
node --expose-gc --import tsx scripts/wide13bench.mjs twoTone replay-fixed
node --import tsx --test research/solver/wide13.test.ts
```

The [benchmark script](../../scripts/wide13bench.mjs) accepts `connected`, `draw`, `high`, `dry`, `twoTone`, `low`. The modes `fixed`, `timed` and (turns only) `repeat` start new runs. Prefix any mode with `replay-` to replay the iteration counts from the [raw records](wide13.ndjson) and check the numerical results without a deadline. The historical 1.2 scripts select `uniform` explicitly.
