# Wide flop solves

Use `solveWideFlop` for hundreds of combinations per seat. Riffle keeps a separate strategy for each private combination, betting history and ordered public board. It trains both players from the flop through the river. Each street can have its own bet menu and raise cap.

**Read the reported exploitability before using any strategy.** The shipped example uses 48 full passes, takes about 43 seconds on the benchmark host, and reaches a gap of 0.391 chips per 100-chip pot. For a quick interface check, use 12 iterations with eight river samples. That shorter run reaches a gap of 34.728 chips on the same board. More iterations may be necessary for a given accuracy target.

## Example

```js
import { solveWideFlop, cardName } from '@riffle/engine';
import example from '@riffle/engine/wide-example.json' with { type: 'json' };

const game = solveWideFlop({ ...example, iterations: 48, samples: 48 });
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

## How the memory and time budgets work

- `samples: 48` is the API default. Every training pass integrates all 49 public turns and 48 possible public rivers per turn. Removing four private cards leaves 45 × 44 legal ordered completions for each compatible private deal.
- Values from 1 to 47 enable sampled training. Each turn has its own shuffled river deck. Riffle rotates through equal-size batches, reshuffling at the boundaries of complete cycles. Batches contain distinct cards. Within a turn, visit counts differ by at most one. Both player updates use the same batch. At chance, Riffle multiplies each surviving contribution by 48 divided by the batch size before the usual division by 44. Local discounts advance only when a board is visited. Sampling trades training accuracy for time. The default seed is 1947.
- Every final evaluation includes every physical runout, even those never sampled during training. Best responses select actions after integrating hidden opponent hands and unseen cards. The `floorEV` values are per-seat guarantees in this finite tree. `exploitability` equals half of the pot minus half the sum of those guarantees. It measures residual exposure of the returned policy in chips.
- Regrets and reach-weighted action totals use two 32-bit floats per action and live hand. Policy probabilities are derived in scratch space. Payoff arithmetic uses JavaScript numbers. Two-action nodes propagate both child reaches together. Pairs of reversed final cards share showdown ranks and card-removal tables. Positive regrets receive the standard DCFR exponent 1.5, negative regrets retain 20%, and average strategies use exponent 3.
- `strategyBytes` counts the two training tables. The 1 GiB allocation guard excludes cached matchups, hand maps, traversal scratch, runtime overhead and any other solver in memory. Sampling retains all tables and primarily saves compute. Other guards limit the betting skeleton to 50,000 nodes and estimate up to 2,000 decisions per street menu. Multiple bet sizes, raises and deep stacks can still exceed these limits. Limit the tree size before increasing the iteration budget.
- `solveFlopConfig` remains available for the 64-bit reference, suit reductions, adaptive averaging, target-based stopping, action values and conditional runouts. The wide API uses a fixed iteration budget.

## Four matched head-to-heads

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

From a fresh checkout after `npm ci`, the study writes one JSON record per board. Compare the measurements with [the saved results](wide-study.ndjson). The two optional commands repeat the monotone attribution and the two-tone time comparison.

```sh
node --import tsx --test research/solver/wide.test.ts
node --import tsx scripts/wide-study.mjs
node --import tsx scripts/wide-study.mjs monotone 48 48 --trace
node --import tsx scripts/wide-study.mjs twoTone 48 48 --peer=96
```

The tests compare full traversals against a separate 64-bit three-street solve with raises. They independently enumerate weighted check-downs, verify that held-out river policies are charged in best-response calculations, and replay an exported policy against itself.

For your own comparison call `game.versus(policy)`. The synchronous callback receives the numeric `board`, betting-only `line`, acting `player`, action labels and surviving `hands` in their required order. Return probabilities flattened hand first, then action, or return `null` to keep Riffle at the current decision. Each row must sum to one within 0.00001. Treat callback inputs as read-only. The two returned EVs are Riffle as OOP against the supplied IP policy and Riffle as IP against the supplied OOP policy.
