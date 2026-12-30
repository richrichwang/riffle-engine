# Wide flop and turn solves

Start with `solveWideTurn` for four public cards and `solveWideFlop` for three. The turn API takes the opening menu at the top level and a nested `river` menu. It integrates all 48 public rivers with blocker-aware payoffs. There are 44 legal rivers per fixed pair of hands. Training, scoring, inspection, replay and optional time budgets use the same API as the wide flop solver. See the [turn comparison](turn12.md) and [large flop trees](flop12.md).

```js
import { solveWideTurn } from '@riffle/engine';
import config from '@riffle/engine/wide-turn-example.json' with { type: 'json' };
const game = solveWideTurn(config);
console.log(game.inspect(config.line).actions, game.exploitability);
```

Use `solveWideFlop` for hundreds of combinations per seat. Riffle keeps a separate strategy for each private combination, betting history and ordered public board. It trains both players from the flop through the river. Each street can have its own bet menu and raise cap.

**Read the reported exploitability before using any strategy.** In v1.1, full passes use a C++/WebAssembly kernel when SIMD is available. The [timed study](flop11.md) includes matched solver clocks, street-by-street cross-play and a separate v1.0 control. Sampled runs still use TypeScript. A short sampled run can have a large best-response gap.

## Example

```js
import { solveWideFlop, cardName } from '@riffle/engine';
import example from '@riffle/engine/wide-example.json' with { type: 'json' };

const game = solveWideFlop({ ...example, iterations: 10000, samples: 48, timeBudgetMs: 20000 });
console.log(game.backend, game.iterations, game.representatives, game.timingMs);
console.log(game.hands, game.ev, game.floorEV, game.exploitability);
console.log(game.runoutsTrained, game.runoutsEvaluated, game.strategyBytes);
const decision = game.inspect(['check']);
console.table(
  decision.rows.slice(0, 5).map(({ hand, mix }) => ({
    hand: hand.map(cardName).join(' '),
    ...Object.fromEntries(decision.actions.map((label, j) => [label, mix[j]])),
  })),
);
const turn = game.inspect(['check', 'bet 50', 'call', '2c']);
console.log(turn.actions);
```

For the command line, create an input file and edit its iteration budget if needed. The example assumes that the out-of-position player checks the flop. Its `"line": ["check"]` setting selects the first discretionary bet.

```sh
npx riffle-engine --wide --example > wide.json
npx riffle-engine --wide wide.json --json > results.json
```

The JSON result includes the root, plus the chosen decision in `selected`. The JavaScript API supports arbitrary subsequent `inspect(line)` calls. Each row lists its two numeric card IDs and probabilities in action order. Rows include all combinations surviving the public cards, even when a prior action has zero reach. A row with no accumulated mass defaults to uniform play. Actions are local to the current street. After a completed betting round, specify the next card in the path.

## Full-tree execution

`backend` accepts `'auto'`, `'wasm'` or `'typescript'`. The default selects the SIMD kernel on supported runtimes when `samples` is 48. Forcing WASM on a sampled solve is an error. `hasWideWasm()` checks availability. No compiler or network is required.

The hot path handles a whole turn-to-river batch. It copies reaching hands into stable strength order and stores each action contiguously for two-lane SIMD updates. On a one-size, no-raise river, the five terminal actions previously repeated many of the same card lookups. One new traversal accumulates the two fold amounts together, then sweeps all three showdown reaches together. Opponent card removal, the identical-hand correction, ties, stack caps and both seats' own action probabilities remain in the calculation. Wider menus use a general recursive kernel. Flop and turn choices remain in TypeScript.

On full WASM solves a suit swap must preserve the input flop and both complete weighted ranges. When mapping equivalent rivers it must also fix the turn. The parent accumulates the value of every physical deal with private hands permuted back into place. `representatives` counts river boards evaluated directly in a complete pass. For example, J♥ 8♥ 5♠ with the example ranges uses 1,429 representatives for 2,352 ordered runouts. Inspection and cross-play use physical hands and boards. To disable grouping, use `suitIsomorphism: false`.

Symmetry changes the order of floating-point sums. A near-zero regret at a tie can change a later action, especially on small ranges. Compare the returned policy against `game.replay()` to check both seat EVs and best responses via TypeScript over every physical board, outside the training clock. The tests also compare ungrouped WASM with TypeScript through split sizes and raises. In the small J♠ 7♠ 3♠ regression game, the grouped and ungrouped trajectories differed by about 0.003 chips of OOP EV after five passes under the pilot schedule. Each trajectory must be scored against its own policy.

## How the memory and time budgets work

- `iterations` sets the hard cap. `timeBudgetMs` is an optional positive, soft wall-clock budget. It starts before setup. The solver completes at least one full alternating update and estimates the remaining work for scoring and restoring hand order. A single long update, export or scheduling delay can exceed the requested time. Inspect `timingMs` and the returned iteration count. Cross-play and optional replay are separate.
- `trainingBudgetMs` provides an alternative soft clock for setup and training alone. Use only one clock at a time. `game.replay(callback)` can rescore both seats of an external policy. Return `null` at any decision to retain Riffle there.
- Full runs with multiple sizes on any street or raises enabled use [packed prediction on flops and on turns with at least five configured raise sizes and raises enabled](stable18.md). Other multi-action turns use compact. Both use two training vectors, negative retention growing to 0.95 and fifth-power averaging. Positive regret power is 1.5 on packed flops and 1.4 on packed turns and compact games. `packedPredictive` stores the discounted regret and its forecast with 16 bits each. The forecast coefficient is 0.20 on the flop and 0.25 on the turn. `compact` disables prediction. Pass `averaging: 'predictive'` for [full precision](wide15.md). Existing custom schedules with `prediction`, `positivePower`, `averagePower` or `negativeRetention` and no explicit averaging mode retain the previous default. In predictive mode the forecast coefficient is 0.25 on turn starts and 0.20 on flop starts, with positive regret powers 1.2 and 1.4 respectively. Negative retention grows with visits up to 0.95. Choose [refined](refined.md) to restore v1.4 with constant 0.25 retention and positive power 1.4. All these schedules for multi-action games weight the strategy by own reach and the fifth power of the visit count. The wide solvers retain only the final average. Other full trees default to `'accelerated'` with fourth-power weights and 50% retention. Sampled runs default to `'cubic'` and 20%. The latter two modes use 1.5 for positive regrets. Set `negativeRetention` in [0, 1] to override the multiplier. For v1.0 arithmetic choose `backend: 'typescript'` and `averaging: 'cubic'`.

- `samples: 48` is the API default. Every training pass integrates all 49 public turns and 48 possible public rivers per turn. Removing four private cards leaves 45 × 44 legal ordered completions for each compatible private deal.
- Values from 1 to 47 enable sampled training. Each turn has its own shuffled river deck. Riffle rotates through equal-size batches, reshuffling at the boundaries of complete cycles. Batches contain distinct cards. Within a turn, visit counts differ by at most one. Both player updates use the same batch. At chance, Riffle multiplies each surviving contribution by 48 divided by the batch size before the usual division by 44. Local discounts advance only when a board is visited. Sampling trades training accuracy for time. The default seed is 1947.
- Every final evaluation includes every physical runout, even those never sampled during training. Best responses select actions after integrating hidden opponent hands and unseen cards. The `floorEV` values are per-seat guarantees in this finite tree. `exploitability` equals half of the pot minus half the sum of those guarantees. It measures residual exposure of the returned policy in chips.
- The first pass in packed multi-action flops and compact multi-action turns splits the opening mix evenly between checking and betting. Facing a bet with raises available it assigns 35% to folding, 45% to calling and 20% to raising. The aggressive share is divided among sizes. Pass `openingPrior: 'uniform'` for equal mass on each legal action.
- Training uses a 32-bit regret slot and a 32-bit reach-weighted action total per action and live hand. In `packedPredictive` the regret slot holds two bfloat16 values. `predictive` adds a separate float32 forecast when its coefficient is nonzero. Policy probabilities are derived in scratch space. Payoff arithmetic uses double precision. Two-action nodes propagate both child reaches together. Pairs of reversed final cards share showdown ranks and card-removal tables.
- [Memory options](memory17.md) apply to both wide solvers. The WebAssembly compact and packed kernels group private hands only under swaps that preserve the starting board, both weighted ranges, and every subsequently dealt card. The scorer retains physical hands for blocker checks. Starting with 1.8, packed and compact WebAssembly solves default to `smallSums: true` when `strategyBytes` is at least 32 MiB and the iteration cap is at most 512 or a clock is at most 60 seconds. Both the size condition and one of the budget conditions must hold. Set `smallSums: false` for full precision, especially on long runs. With small sums enabled, the WebAssembly river kernel rounds each nonnegative running strategy sum to eight exponent and eight fraction bits. Earlier streets and regrets retain their normal formats. This affects averages, including EV and best responses. It leaves the training policy unchanged at a fixed step count. Sampling and TypeScript reject this option.
- WebAssembly results own the solver workspace. `workspaceBytes` includes both river policy arrays and obsolete training data. Call `releaseWorkspace()` to copy only the policy and allow the workspace to be collected. The call is idempotent. It temporarily raises peak memory. Skip it when discarding the result soon. JavaScript and process memory are separate from these counters.
- `strategyBytes` reports two equivalent ungrouped tables before padding or suit savings. `trainingBytes` counts the actual training vectors including any forecast. `policyBytes` is the size of the strategy vectors retained after export. TypeScript limits the vectors to 1 GiB. WASM accepts up to 4 GiB of equivalent two-table layouts on multi-action games (1 GiB otherwise), then enforces a separate 2 GiB linear memory limit after suit and blocker compaction. Vector accounting excludes cached matchups, hand maps, traversal scratch, runtime overhead and any other solver in memory. Sampling retains all tables and primarily saves compute. Other guards limit the betting skeleton to 50,000 nodes and estimate up to 2,000 decisions per street menu. Multiple bet sizes, raises and deep stacks can still exceed these limits. Limit the tree size before increasing the iteration budget.
- `solveFlopConfig` remains available for the 64-bit reference, suit reductions, adaptive averaging, target-based stopping, action values and conditional runouts.

## Development checks on the regret schedule

For each run below, hold the average at fourth power, use `wide-example.json` with the stated board and iteration count, and change only `negativeRetention`. The table shows the best-response gap per 100 chips, lower is better. These were development runs. The schedule was fixed before measuring the last two new boards in the [timing panel](flop11.md).

| Flop | Passes | Retain 20% | Retain 50% |
| --- | ---: | ---: | ---: |
| J♥ 8♥ 5♠ | 64 | 0.240079 | 0.202574 |
| A♥ 8♥ 4♥ | 64 | 0.279161 | 0.249408 |
| A♣ 6♦ 2♠ | 64 | 0.224273 | 0.289005 |
| J♥ 8♥ 5♠ | 165 | 0.085498 | 0.037240 |

Retaining more negative regret makes an action that previously underperformed take longer to return to the mix. This reduced the gap on the original two-tone problem and regressed on A♣ 6♦ 2♠. In the 165-pass two-tone sweep the other tested multipliers 0 and 0.35 gave gaps 0.050984 and 0.062764. The clock benchmark uses the same 0.5 setting across all textures.

## Historical v1.0 comparisons

Riffle had a smaller best-response gap and a positive seat-swapped edge on three of the four boards. Across boards with equal weight, mean exploitability was 0.462 chips for Riffle and 0.506 for the peer. Mean edge was +0.00851 chips per 100-chip pot. Riffle took longer to run on every board.

| Flop     | OOP × IP combos | Legal deals | Riffle gap | Peer gap | Riffle edge | Riffle seconds | Peer seconds |
| -------- | --------------: | ----------: | ---------: | -------: | ----------: | -------------: | -----------: |
| Jh 8h 5s |       284 × 256 |      64,616 |    0.39118 |  0.41804 |    +0.01276 |          42.53 |        22.34 |
| Ac 6d 2s |       292 × 254 |      65,882 |    0.43932 |  0.54323 |    +0.04690 |          41.78 |        23.60 |
| Ah 8h 4h |       290 × 255 |      65,675 |    0.47504 |  0.45189 |    -0.03223 |          43.05 |        23.65 |
| Ts 6d 6c |       734 × 981 |     659,293 |    0.54190 |  0.61116 |    +0.00661 |         117.99 |        79.45 |

All four scenarios are synthetic. The first three use the same weighted ranges and 350 chips behind, with different public blockers. The last models a 25 BB heads-up single-raised pot. At 20 chips per big blind, the button opens to 2.5 BB and the big blind calls. Both retain 450 chips. The big blind defends widely and gives some premium combinations reduced weight to reflect reraises before the flop. The ranges are illustrative assumptions. They were neither taken from a commercial chart nor estimated from player logs.

Each pot starts at 100. OOP checks the flop, IP may bet half pot, either player may bet three-quarters pot on the turn and pot on the river. Bets are capped by stacks. No raises, rake or suit reduction were used. The full-runout study compares 48 alternating passes to 48 iterations of poker-flopsolve 0.5.0 DCFR with one worker and f32 precision. Each engine computed its own exploitability. The comparison verifies private card indices and weights, ordered public boards, every action and terminal amount. Riffle then evaluates the external policy at 56,842 non-forced public decision points and swaps seats. Edge is the average of the two Riffle seat EVs minus 50. It prices the fixed strategies directly, without simulating a finite match.

Times include setup, training, EV and exploitability and exclude the cross-play replay. They are one run per engine on a shared AMD EPYC 9V74 host using Node 24.24. Riffle ran first. Other processes were active. Each scenario used one solver worker. Treat the timings as indicative. The reported process memory peak includes both engines. These fixtures compare convergence at a fixed iteration count. They don't establish superiority under equal time or generalize to arbitrary betting trees.

### Where the monotone flop loses

On A♥ 8♥ 4♥ the opponent started with Riffle's policy. We switched that opponent to the peer's policy from the river backward while keeping the Riffle seat fixed. Replacing the river alone added 0.00447 chips to Riffle's paired score. Switching the turn as well cost 0.01784 chips. The final change on the flop cost another 0.01885 chips. The resulting −0.03223 chips locates the loss in the earlier decisions under this substitution order. Policy interactions mean a different order could assign different amounts.

### Speed changes the two-tone result

On J♥ 8♥ 5♠ we gave the faster peer 96 iterations against Riffle's 48. The observed times were within three percent of each other. Riffle took 44.983 seconds and the peer took 46.174 seconds. The peer reduced its exploitability to 0.10359 chips, well below Riffle's 0.39118. Riffle's paired edge reversed from +0.01276 to **−0.16199 chips**. At this budget, throughput accounted for more than Riffle's advantage per iteration on this board. This was one separate [time comparison](wide-budget.ndjson) using fixed iteration counts. Neither process was cut off by a timer.

## Reproduce and test

Use tag v1.0.0 for these historical fixed-iteration numbers. From a fresh checkout after `npm ci`, the study writes one JSON record per board. Compare the measurements with [the saved results](wide-study.ndjson). The two optional commands repeat the monotone attribution and the two-tone time comparison.

```sh
node --import tsx --test research/solver/wide.test.ts
node --import tsx scripts/wide-study.mjs
node --import tsx scripts/wide-study.mjs monotone 48 48 --trace
node --import tsx scripts/wide-study.mjs twoTone 48 48 --peer=96
```

The tests compare full traversals against a separate 64-bit three-street solve with raises. They independently enumerate weighted check-downs, verify that held-out river policies are charged in best-response calculations, and replay an exported policy against itself.

For your own comparison call `game.versus(policy)`. The synchronous callback receives the numeric `board`, betting-only `line`, acting `player`, action labels and surviving `hands` in their required order. Return probabilities flattened hand first, then action, or return `null` to keep Riffle at the current decision. Each row must sum to one within 0.00001. Treat callback inputs as read-only. The two returned EVs are Riffle as OOP against the supplied IP policy and Riffle as IP against the supplied OOP policy.
