# Riffle v1.1 wide flop comparison

Riffle v1.1 earned a positive direct edge on all six tested flops against both poker-flopsolve 0.5.0 and Riffle v1.0. The mean against poker-flopsolve moved from −0.77064 to **+0.09272 chips per 100-chip pot**. Riffle v1.1 had the smaller exploitability on five boards. These comparisons use one betting tree and a common time target per board. Actual clock spreads ranged from 0.52% to 3.53%.

The original J♥ 8♥ 5♠ loss reversed from −0.17414 to +0.00666 against the same peer policy. Riffle completed 209 passes in 42.24 seconds, up from 48 in 41.99 seconds. The peer completed 167 in 42.06 seconds. This is a small lead at one checkpoint. K♠ 9♦ 3♣ alone accounts for more than half of the six-board sum of edges.

## Which policies won

Values are chips per 100-chip starting pot. Gap is exploitability, the average loss against best responses across seats. Edge is the average of Riffle’s out-of-position and in-position EVs against the specified opponent minus 50. Positive values favor the first engine. These are integrated policy EVs over all legal deals, without Monte Carlo noise.

| Flop     | v1.0 gap | v1.1 gap | Peer gap | v1.0 vs peer | v1.1 vs peer | v1.1 vs v1.0 |
| -------- | -------: | -------: | -------: | -----------: | -----------: | -----------: |
| J♥ 8♥ 5♠ |  0.39118 |  0.02442 |  0.03618 |     −0.17414 |     +0.00666 |     +0.17588 |
| K♠ 9♦ 3♣ |  3.02220 |  0.46254 |  0.98608 |     −0.86696 |     +0.31434 |     +1.08229 |
| Q♠ 7♠ 2♠ |  2.80238 |  0.05341 |  0.05154 |     −1.23287 |     +0.00129 |     +1.24657 |
| 9♣ 9♥ 6♦ |  2.93425 |  0.18235 |  0.33831 |     −1.10681 |     +0.09492 |     +1.15078 |
| A♦ T♦ 4♠ |  1.86226 |  0.08099 |  0.12664 |     −0.72809 |     +0.02642 |     +0.73404 |
| 8♣ 7♦ 6♥ |  1.31166 |  0.24333 |  0.41284 |     −0.51498 |     +0.11267 |     +0.58550 |
| Mean     |  2.05399 |  0.17451 |  0.32527 |     −0.77064 |     +0.09272 |     +0.82918 |

Each board counts equally. Budgets differ between rows. The [full results](flop11.ndjson) retain the individual EVs by seat, worst-case returns, measured clocks, independent checks and every street substitution.

## What fit in the clock

Each engine column shows full passes / elapsed seconds. Representatives are the number of final public boards trained explicitly by both v1.1 and the peer. Exact suit mapping restores all 2,352 ordered boards. v1.0 trains all 2,352 directly.

| Flop     | Representatives |        v1.0 |         v1.1 |         Peer | Spread |
| -------- | --------------: | ----------: | -----------: | -----------: | -----: |
| J♥ 8♥ 5♠ |            1429 | 48 / 41.994 | 209 / 42.240 | 167 / 42.060 |  0.58% |
| K♠ 9♦ 3♣ |            2352 | 20 / 18.531 |  50 / 18.940 |  39 / 18.597 |  2.21% |
| Q♠ 7♠ 2♠ |             675 | 20 / 18.414 | 159 / 19.063 | 168 / 18.480 |  3.52% |
| 9♣ 9♥ 6♦ |            1476 | 20 / 18.369 |  85 / 18.734 |  60 / 18.095 |  3.53% |
| A♦ T♦ 4♠ |            1429 | 24 / 23.583 | 117 / 24.114 |  96 / 23.590 |  2.25% |
| 8♣ 7♦ 6♥ |            2352 | 24 / 23.096 |  63 / 23.160 |  51 / 23.215 |  0.52% |

The 2% spread target was met on two boards. All six fell within 5%. Riffle v1.1 had slightly more wall time than the peer on five boards. End-to-end passes per second increased by 2.45× to 7.68× over v1.0. The peer remained faster on Q♠ 7♠ 2♠ and had a smaller gap there. Riffle’s small +0.00129 edge on that board deserves caution given the time difference.

## Where the edge came from

These contributions average all six orders of substituting the opponent’s streets. Values sum to v1.1’s edge over the peer up to rounding.

| Flop     | Flop play | Turn play | River play |
| -------- | --------: | --------: | ---------: |
| J♥ 8♥ 5♠ | −0.000004 | +0.001220 |  +0.005447 |
| K♠ 9♦ 3♣ | +0.043661 | +0.104891 |  +0.165786 |
| Q♠ 7♠ 2♠ | −0.000112 | +0.000067 |  +0.001338 |
| 9♣ 9♥ 6♦ | +0.009653 | +0.026073 |  +0.059198 |
| A♦ T♦ 4♠ | +0.000176 | +0.007395 |  +0.018847 |
| 8♣ 7♦ 6♥ | +0.002603 | +0.029791 |  +0.080278 |

On J♥ 8♥ 5♠, v1.0 lost 0.01799 on flop play, 0.08371 on the turn and 0.07244 on the river. The turn and river together explain nearly 90% of that loss. In v1.1 both contributions became positive. River play contributed the most to v1.1’s edge against the peer on each board.

## How sensitive are the wins to the clock?

In a separate [fixed-count check](flop11-sensitivity.ndjson), Riffle keeps the timed policy. The peer continues for 5% more passes, rounded up. The harness checks both original gaps and Riffle’s original OOP EV, then replays the new match from both seats in Riffle. This deliberately favors the peer in work allocated. It cannot convert the measured time differences into an exact correction.

| Flop     | Peer passes before → after | Original edge |  New edge |
| -------- | -------------------------: | ------------: | --------: |
| J♥ 8♥ 5♠ |                  167 → 176 |     +0.006664 | +0.005246 |
| K♠ 9♦ 3♣ |                    39 → 41 |     +0.314338 | +0.264705 |
| Q♠ 7♠ 2♠ |                  168 → 177 |     +0.001292 | −0.000666 |
| 9♣ 9♥ 6♦ |                    60 → 63 |     +0.094923 | +0.079553 |
| A♦ T♦ 4♠ |                   96 → 101 |     +0.026418 | +0.021020 |
| 8♣ 7♦ 6♥ |                    51 → 54 |     +0.112672 | +0.087626 |

Riffle’s mean edge was +0.076247. It remained positive on 5 of 6 boards. The sign change on Q♠ 7♠ 2♠ shows why its small timed advantage is inconclusive.

## How a smaller gap still loses

Exploitability measures what each seat could lose against a best response. A match measures what two particular policies earn against one another. For a direct edge `e` from Riffle’s perspective, the two gaps only imply `−gap(Riffle) ≤ e ≤ gap(peer)`. Even a smaller gap leaves room for a loss.

A [fixed-pass diagnostic](flop11-control.ndjson) on J♥ 8♥ 5♠ isolates the average strategy. It uses a checkpoint where a preliminary run lost despite lower exploitability. Both Riffle policies use the same WebAssembly kernel, 22 iterations, 20% negative-regret retention and the same 24-iteration peer. Only the power of the iteration weight changes. This checkpoint was chosen to investigate that loss and is excluded from the timed averages.

| Weight  |     Gap | Direct edge |     Flop |     Turn |    River |
| ------- | ------: | ----------: | -------: | -------: | -------: |
| Cubic   | 1.86018 |    −0.05112 | −0.02698 | −0.04319 | +0.01905 |
| Quartic | 1.77296 |    +0.08033 | −0.00757 | +0.01125 | +0.07665 |

The peer’s gap was 1.86421. Against its policy, cubic Riffle lost 0.00473 chips out of position and 0.09751 in position relative to its own self-play EVs. The turn accounted for the largest negative contribution. Giving later iterations more weight moved the turn contribution above zero and increased the river gain. Quartic also earned +0.15016 directly against cubic. The control isolates an averaging effect at this checkpoint. It does not show that quartic wins at every horizon.

## Earlier timing misses

The [four-board pilot](flop11-pilot.ndjson) used quartic averaging, 20% negative-regret retention and the earlier policy export. It ran with two board processes. The peer reserved a full extra iteration beyond its two scoring calls. Riffle won two of the four direct comparisons. It lost 0.00941 on J♥ 8♥ 5♠ and 0.02366 on 9♣ 9♥ 6♦. The first loss concentrated on river play, the second on turn play. The monotone and paired results had clock spreads of 8.01% and 5.59%. Rebuilding the public policy after symmetry reduction took up to 1.89 seconds. The release reuses indexed lookup buffers during this conversion. The pilot remains separate because the algorithm, clock estimator, software and scheduling changed.

## Why the flop took so long

On J♥ 8♥ 5♠ the ranges contain 284 and 256 hands after removing board cards. There are 64,616 compatible deals. Each can complete in 45 × 44 ordered ways. That gives 127,939,680 legal private deals with turn and river cards before betting branches. The engine evaluates hands as vectors, so it can avoid directly comparing every pair.

The costly repetition is on the river. Two flop lines continue and each has three ways to reach the river. Over 49 × 48 ordered public deals that means 14,112 river betting trees. Their 56,448 discretionary public decisions account for 99.3% of the 56,842 across all streets. In v1.0 each full alternating iteration makes 84,672 river showdown calls and 56,448 river fold calls. Every one reads many private hands. On this board the dense training tables alone occupy 215.3 MiB.

A [separate CPU profile](flop11-profile.json) of 12 v1.0 passes took 12.07 seconds. Setup took 1.02 s, the first pass 1.74 s, subsequent passes averaged 0.758 s and scoring took 0.973 s. Of 10,794 V8 self samples, 53.6% were in the tree walk and 37.9% in showdown. Initial hand ranking accounted for 1.4% and garbage collection 1.2%. Inlining can place work in the caller. These samples locate the expensive loops without assigning an exact cost to each source line.

The new WebAssembly path processes river boards together for each turn history. On this tree the training kernel combines the card-removal work of two folds and the strength sweeps of three showdowns. It also uses SIMD to update two hands together. Exact suit permutations avoid repeating equivalent deals where the weighted ranges allow it. A rainbow flop with no interchangeable suits tests speed without that shortcut. Returning a queryable profile still costs time because the engine restores the full physical hand ordering. The clock includes that cost. The full-runout default weights each iteration’s play in proportion to its own reach and `t⁴` instead of `t³`. It retains 50% of negative regret from one update to the next, up from 20%. Timed gains therefore combine throughput and schedule changes.

## What we matched

All six games use the [same synthetic weighted ranges](wide-example.json), a pot of 100 and 350 behind. OOP checks the flop, IP can bet half pot, both can bet three quarters pot on the turn and pot on the river, capped at the remaining stack. There are no raises or rake. The original two-tone fixture uses 48 v1.0 passes. The rainbow, monotone and paired flops use 20 each. A♦ T♦ 4♠ and 8♣ 7♦ 6♥ each use 24. Those last two were added after the pilot and selected before running the final comparison. These boards exercise different blockers and suit symmetries in one narrow tree. They cannot estimate performance across all flops, ranges or bet menus.

Every timed leg includes constructing the game, training and evaluating the average strategy and both best responses. Module loading, the benchmark harness, cross-play and independent scoring are outside the clock. Each board runs in a fresh Node process. The unchanged v1.0 tarball runs first and sets the common budget to its elapsed time rounded down to whole milliseconds. The other engines alternate order across fixtures. They run one at a time within a board. The recorded batch used three concurrent board processes pinned to different cores of a shared AMD EPYC 9V74 host, Node 24.24.0.

Riffle v1.1 uses the WebAssembly backend with its soft time budget and a 10,000-pass ceiling. The peer is poker-flopsolve 0.5.0, single-worker WebAssembly DCFR, f32. Both can exploit exact suit symmetry. All three train on every physical runout without sampling or bucketing. The peer stops at the nearest estimated whole iteration. It reserves two pass times for its scoring calls and takes another pass if at least half a pass remains. Its rolling average gives the newest pass 25% weight. Both deadlines can miss because complete passes and final scoring take variable time. All trial rows are retained. Spread is the slowest elapsed time divided by the fastest, minus one. One timed run per board and engine cannot establish the variance of these measurements.

## Independent replay

The harness checks the hand indices and weights, the full ordered boards, every action and terminal amount. It resolves the peer's suit representatives back to real boards and private hands. Each Riffle engine then prices both seats against the exported peer strategy. A separate untrained peer instance with symmetry disabled scores the three imported profiles on all 2,352 physical boards. It recomputes each OOP EV and exploitability, checks both seat EVs of each Riffle versus peer match within 0.0001 chip, and scores v1.1 versus v1.0. It also checks the per-seat security floors and the exploitability bounds. Tiny differences from storing action probabilities as f32 are expected.

To locate the swing, keep a Riffle seat fixed and start the opposing seat on Riffle's own play. Substitute peer play on every subset of streets. The record's `subsetEdges` uses bit 1 for flop, 2 for turn, 4 for river. The entry at 0 is self-play and 7 is the whole peer. `edgeByStreet` averages marginal changes across all six orders of switching the three streets. These Shapley values allocate interactions symmetrically and add to the independently scored edge. They describe these fixed policies. They do not predict the gain from retraining any one street in isolation.

## Reproduction

From the repository root with Node 24, npm and tar installed, run the following commands. The archive loader checks the SHA-256 of the bundled v1.0 package. Only the profiler adds two timing markers to a temporary extracted copy. The match uses the original release code.

```sh
npm ci
node scripts/flop11profile.mjs > profile.json
node --import tsx scripts/flop11bench.mjs > comparison.ndjson
node --import tsx scripts/flop11control.mjs > control.ndjson
node --import tsx scripts/flop11sensitivity.mjs > sensitivity.ndjson
node --import tsx --test research/solver/flop11.test.ts
```

The default command runs all boards sequentially. For one row, append a board name from the commands below, optionally followed by a v1.0 iteration count. For deterministic verification, use `twoTone --replay` or `twoTone --replay-pilot` in place of a count. This checks the recorded iteration counts and outcomes without making new speed claims. The recorded scheduling used Linux with cores 2, 4 and 6 available.

```sh
( for b in twoTone paired; do taskset -c 2 node --import tsx scripts/flop11bench.mjs "$b" > "$b.ndjson" || exit 1; done ) &
lane1=$!
( for b in rainbow high; do taskset -c 4 node --import tsx scripts/flop11bench.mjs "$b" > "$b.ndjson" || exit 1; done ) &
lane2=$!
for b in monotone connected; do taskset -c 6 node --import tsx scripts/flop11bench.mjs "$b" > "$b.ndjson" || exit 1; done
wait "$lane1"
wait "$lane2"
cat twoTone.ndjson rainbow.ndjson monotone.ndjson paired.ndjson high.ndjson connected.ndjson > comparison.ndjson
```
