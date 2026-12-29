# Heads-up turn and river benchmarks

See [the 0.2 river measurements](river-v2.md) for the current speed and accuracy results. The [turn benchmarks](#joint-turn-and-river-benchmarks) below measure the joint two-street solver introduced in 0.2.

## Historical river baseline, version 0.1

At 500 iterations, Riffle's adaptive policy had lower exploitability in 6 of 8 cases against poker-flopsolve 0.5.0 in f32 and 7 of 8 against f64. Both peer configurations ran faster on every case. These results compare a fixed iteration count. They do not establish a win under equal time or for other poker games.

The first four fixtures informed development, including the choice to try a fifth-power average. On four subsequent alternate boards with the same input ranges and betting rules, the split against f32 was 2–2. These eight examples do not constitute an independent population sample.

## Measurements

Gap is exploitability as a percentage of the starting pot, with lower values better. Run times are medians in milliseconds. The f32 and f64 columns refer to the peer solver. Riffle uses 64-bit numbers.

| Fixture           |    Combos | Decisions | Riffle gap % | f32 gap % | f64 gap % | Riffle ms | f32 ms | f64 ms |
| ----------------- | --------: | --------: | -----------: | --------: | --------: | --------: | -----: | -----: |
| example           |   85 × 85 |        10 |    0.0011278 | 0.0011468 | 0.0017079 |     100.0 |   29.8 |   75.0 |
| flush             | 145 × 238 |         6 |    0.0005267 | 0.0012404 | 0.0012404 |     115.2 |   25.9 |   75.5 |
| deep              |  81 × 202 |        28 |    0.0076877 | 0.0156661 | 0.0156662 |     542.1 |  116.4 |  321.2 |
| wide              | 349 × 496 |        14 |    0.0081980 | 0.0086094 | 0.0086074 |     665.3 |  145.5 |  416.6 |
| example-alternate |  91 × 108 |        10 |    0.0069830 | 0.0060972 | 0.0076992 |     115.1 |   32.0 |   83.9 |
| flush-alternate   | 164 × 256 |         6 |    0.0013152 | 0.0009640 | 0.0009641 |     209.0 |   51.8 |  132.6 |
| deep-alternate    |  86 × 211 |        28 |    0.0041026 | 0.0053854 | 0.0046531 |     542.1 |  134.5 |  276.4 |
| wide-alternate    | 335 × 494 |        14 |    0.0189450 | 0.0198211 | 0.0198389 |     919.2 |  206.9 |  560.9 |

Measured with Node 24.24.0 on a shared AMD EPYC 9V74. Both solvers use one worker. Each has two warmup runs followed by seven timed runs in rotating order, with fresh strategies each time. Timing includes setup, training, EV and exploitability. Host load affects timings substantially.

In a separate paired run of the example fixture at 500 iterations, the original Riffle implementation took a median 296.0 ms. The optimized standard solver took 69.8 ms and adaptive took 73.8 ms. The standard path matched the original hand-by-hand strategies, chip EV and exploitability exactly in this case and 12 smaller weighted fixtures. The solver now reuses traversal buffers and avoids rebuilding unchanged strategies.

## Reproduce the cross-check

From the project root after the usual dependency install, add the pinned comparison package locally. It is only needed to run this benchmark.

```sh
npm install --ignore-scripts --no-save --package-lock=false poker-flopsolve@0.5.0
node --import tsx scripts/compare-river.mjs 500 7
```

The script emits one JSON record per line, including every timing, chip EV, percentage gap and audit error. Its two arguments set the fixed iteration budget and number of timed repeats.

The comparison requires identical boards, legal hand combinations, weights, action sizes, decision seats, terminal payouts and tree structure. Riffle counts raises after a bet. The peer's cap includes the bet, so the adapter adds one. An untimed evaluator enumerates compatible hands and computes EV and each seat's best response from the exported policies independently of both solvers' training loops. It maximizes only after summing over hidden opponent cards. The largest absolute mismatch across all 24 evaluations was below 5 × 10⁻¹⁴ chips.

The test measures global exploitability within each tree. Individual hands can have multiple good plays, and infrequently reached decisions may remain inaccurate even when the overall gap is small.

## Joint turn and river benchmarks

Riffle had lower exploitability than poker-flopsolve 0.5.0 on 5 of 8 boards at both 100 and 500 iterations, including 3 of 4 alternate boards. The size of the losses matters. At 100 iterations, the peer had the lower mean gap, largely because Riffle struggled on `7d Kh As Th`. At 500 iterations, Riffle had the lower mean. The peer still led on `raises`, `monotone` and `monotone-alternate`. These runs measured convergence at fixed iteration counts. They did not measure speed.

Each gap is exploitability as a percentage of the starting pot at the stated iteration count. Lower is better. The mean weights each board equally. Decisions count public betting nodes across both streets, including a separate tree for each river card whenever betting can continue.

| Fixture            | Turn board  |  Combos | Decisions | Riffle @ 100 | Peer @ 100 | Riffle @ 500 | Peer @ 500 |
| ------------------ | ----------- | ------: | --------: | -----------: | ---------: | -----------: | ---------: |
| paired             | Ks 7h 7d 4c |  12 × 8 |       580 |    0.0423989 |  0.0537919 |    0.0021470 |  0.0086103 |
| draws              | Ah Jh 8d 4s | 14 × 14 |       582 |    0.0491203 |  0.0695090 |    0.0014094 |  0.0022966 |
| raises             | Qc Js Td 6h | 13 × 10 |      1254 |    0.0897817 |  0.0642465 |    0.0166883 |  0.0154899 |
| monotone           | 9s 8s 7s 2s | 16 × 14 |      1252 |    0.3475626 |  0.3254441 |    0.0131668 |  0.0123401 |
| paired-alternate   | Ac Qh 9d 4s | 10 × 12 |       580 |    0.0270976 |  0.0478245 |    0.0031794 |  0.0059334 |
| draws-alternate    | Kd 9c 6c 3h | 15 × 15 |       582 |    0.0306910 |  0.0441430 |    0.0010600 |  0.0030516 |
| raises-alternate   | 8d 8h Ts 2c | 12 × 13 |      1254 |    0.0967814 |  0.1488157 |    0.0039511 |  0.0142199 |
| monotone-alternate | 7d Kh As Th | 12 × 12 |      1252 |    0.6998915 |  0.2588141 |    0.0137776 |  0.0130715 |
| Mean               |             |         |           |    0.1729156 |  0.1265736 |    0.0069225 |  0.0093767 |

The first three boards helped tune Riffle's discount schedule. The fourth was also tested during development. The four alternate boards were chosen after fixing the schedule. They reuse the original range strings, pots, stacks and betting menus. Only the public cards change, which changes which hands are legal. The ranges are small and these boards are a limited sample.

### What the comparison checks

Both sides ran single-threaded Discounted CFR with 64-bit numbers. The peer used its JavaScript reference engine with suit isomorphism disabled so the audit could inspect every river. Riffle discounts positive regrets with exponent 1.5, retains 20% of negative regrets each iteration and applies cubic averaging weighted by the player's own probability of reaching each decision. The peer's default DCFR strategy average omits that reach weight to improve play on rarely visited lines. This benchmark measures overall exploitability within the chosen betting trees. It cannot establish which solver plays rare lines better.

The script matches board cards, private combinations, weights, actions, sizes and acting seats. It converts the peer's cumulative bet amounts into amounts for the current street and adds one to its raise cap to count the opening bet. An evaluator independent of both training loops reads the exported strategies on the peer's tree. It checks showdown ranks with both card evaluators and enumerates all compatible hand pairs. Of the 48 possible public river cards, exactly 44 are legal for each pair. The best response sums over hidden opposing hands before choosing an action, and over future river cards before choosing a turn action.

Exploitability is the mean gain available to the two players from switching individually to a best response. In chips, the out-of-position player's game value lies between `pot − best IP payoff` and `best OOP payoff`. The two strategies' intervals overlapped in all 16 comparisons. The largest absolute difference in their out-of-position EVs was 0.049715 chips at 100 iterations and 0.000187 chips at 500. The audit separately reproduced each solver's own EV and exploitability within 10⁻⁸ chips. It also checked Riffle's hand reach weights, weighted action EVs, river probabilities and weighted river payoffs.

### Reproduce the turn comparison

From the project root with dependencies installed, run the following commands. The optional peer install is shared with the river benchmark.

```sh
npm install --ignore-scripts --no-save --package-lock=false poker-flopsolve@0.5.0
node --import tsx scripts/compare-turn.mjs 100
node --import tsx scripts/compare-turn.mjs 500
node --import tsx --test research/solver/turn-audit.test.ts
```

Each comparison prints one JSON record per board. Compute each table entry as `100 * exploitability / pot`. The final command runs a separate closed-form check that a player facing an all-in on the turn must decide before seeing the river.
