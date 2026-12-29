# Riffle 0.2 river performance

Across eight heads-up river scenarios, 0.2 achieved a **1.57× median speedup** over 0.1 with identical strategies, expected values and exploitability. The main changes are precomputed showdown order and tie boundaries, compact card arrays, faster normalization for two and three choices, and fewer passes over the strategy tables.

## Matched comparison with poker-flopsolve 0.5.0

With 500 iterations per solve, Riffle had lower exploitability in 6 of 8 scenarios against the peer in 32-bit mode and 7 of 8 against its 64-bit mode. Riffle uses 64-bit arithmetic throughout. It finished faster than the peer’s f64 mode in 7 of 8 scenarios, with a median speedup of 1.25×. The peer’s f32 mode was faster in all eight, with a median speedup of 2.07× over Riffle.

Gap measures the average of each seat’s gain from switching to a perfect response, expressed as a percentage of the starting pot. Lower is better. Times include range parsing, setup, strategy training, expected value and both best responses. Riffle used adaptive averaging and the peer used its DCFR algorithm. Each speedup is the median of the eight ratios of per-scenario times.

| Scenario          | Riffle gap % | f32 gap % | f64 gap % | Riffle ms | f32 ms | f64 ms |
| ----------------- | -----------: | --------: | --------: | --------: | -----: | -----: |
| example           |    0.0011278 | 0.0011468 | 0.0017079 |      45.7 |   23.5 |   55.3 |
| flush             |    0.0005267 | 0.0012404 | 0.0012404 |      68.9 |   24.9 |   83.1 |
| deep              |    0.0076877 | 0.0156661 | 0.0156662 |     376.0 |  112.9 |  328.6 |
| wide              |    0.0081980 | 0.0086094 | 0.0086074 |     392.3 |  172.8 |  506.0 |
| example-alternate |    0.0069830 | 0.0060972 | 0.0076992 |      53.7 |   27.8 |   75.7 |
| flush-alternate   |    0.0013152 | 0.0009640 | 0.0009641 |      58.9 |   34.8 |   68.5 |
| deep-alternate    |    0.0041026 | 0.0053854 | 0.0046531 |     314.9 |  194.9 |  414.6 |
| wide-alternate    |    0.0189450 | 0.0198211 | 0.0198389 |     385.7 |  176.2 |  525.5 |

The four original boards informed the averaging design. The four alternate boards reuse those range and action menus. On those alternate boards the f32 comparison split 2–2 on exploitability. This is a small fixed-iteration benchmark. The results do not establish superiority at a given time budget, on other games or in live play.

The benchmark checks every legal combo and weight, actor, action amount and terminal payout. An independent untimed audit enumerates compatible hands and evaluates the exported policies. It sums over hidden opponent cards before choosing a best response. Across 24 solver and scenario combinations, chip EV and exploitability each agreed with the audit within 5 × 10⁻¹⁴ chips.

## Paired comparison with Riffle 0.1

Both versions received the same parsed input in the same process, so this measurement excludes range parsing. Each adaptive solve ran for 500 iterations. The EVs, exploitability and every returned action probability matched exactly on all eight scenarios. Speedup is the old median divided by the new median for each row.

| Scenario          | 0.1 ms | 0.2 ms | Speedup |
| ----------------- | -----: | -----: | ------: |
| example           |  148.2 |  124.0 |   1.19× |
| flush             |  128.8 |   82.7 |   1.56× |
| deep              |  533.7 |  274.1 |   1.95× |
| wide              |  948.2 |  598.7 |   1.58× |
| example-alternate |  142.5 |   65.8 |   2.16× |
| flush-alternate   |  137.1 |   99.6 |   1.38× |
| deep-alternate    |  800.6 |  423.2 |   1.89× |
| wide-alternate    |  953.0 |  735.6 |   1.30× |

Both experiments used Node 24.24.0 on a shared AMD EPYC 9V74, with one worker, two warmups and five timed solves per scenario per implementation. Solver order rotated each round. Times are medians in milliseconds. Machine load varied substantially between experiments. Compare timings **within** each table only.

## Reproduction

From the repository root with dependencies installed, add the optional comparison package locally and run the comparison.

```sh
npm install --no-save --package-lock=false --ignore-scripts poker-flopsolve@0.5.0
node --import tsx scripts/compare-river.mjs 500 5
```

The script prints machine information followed by one JSON line per scenario with every timing and audit error. For the paired measurement, load the 0.1 solver from commit `e5188e1` alongside the current solver. Reuse the eight `spots` in `scripts/compare-river.mjs`. For each scenario, construct the input once as in `riffle(c)`, and time only each call to `solveRiver(spot, 500, { averaging: 'adaptive' })`. Alternate which solver runs first, discard both warmup rounds and take the median of five more. Check both EVs, exploitability and the strategy rows for corresponding decision ids outside the timed calls.
