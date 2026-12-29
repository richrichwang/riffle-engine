# What did rounding a wager cost?

Suppose you study a 100-chip river pot. After a check, your original model allows bets of 33 or 150. The actual hand history shows a bet of 73. Which response changes if you solve again with the observed wager?

```ts
import { runSizingAudit } from '@riffle/engine';

const result = runSizingAudit({
  board: 'Ks 7h 7d 4c 2s',
  pot: 100, stack: 200,
  oop: 'AA, KK, AK, KQ, KJ, QQ, JJ, TT, 99, A7s, 76s, QJs, JTs, T9s',
  ip: 'KK, AK, KQ, KJ, KT, 77, 44, A7s, 87s, QQ, JJ, TT, 98s, 65s',
  betSizes: [[0.33, 1.5], [0.33, 1.5]],
  raiseSizes: [1], maxRaises: 1, iterations: 2000,
  line: ['check'], total: 73,
});

console.log(result.nearest, result.observed, result.coverage, result.delta);
console.table(result.rows.slice(0, 5));
```

The example was chosen to illustrate sensitivity. At 2,000 iterations the 73-chip line gets 11.15% of deal mass. Using the response to 33 at this price yields 14.75 chips per comparable visit. Solving again gives 16.24. The difference is about 1.49 chips, conditional on facing this bet. With QsQc the original policy calls about 54% of the time. The expanded solution almost always folds because calling now loses about 20 chips. At 5,000 iterations the aggregate difference is about 1.46 and at 10,000 it is about 1.38. Mixed strategies can drift even at low overall exploitability.

## What the calculation holds fixed

1. Give `line` as the actions *before* the observed wager. Use `[]` for an opening bet and `['bet 33']` for a raise facing 33. The integer `total` is that player's river commitment after betting or raising, including any chips they already put in.
2. Find the closest legal wager in the original menu at that decision, breaking ties toward the smaller commitment. Solve from the root and retain its immediate response. If that node offers no wager, there is no comparison and the audit throws.
3. Add the observed amount at that exact decision only and solve again from the root. All other original actions stay available. A wager already in the menu reuses the original solution. The term `exact` describes the chip amount. Both strategies are finite-iteration approximations.
4. For each responding combo, condition on the expanded line. Use both players' earlier action probabilities, range weights and private card removal. Reprice each legal action against this opponent distribution and the expanded solution’s subsequent play. Folding is worth zero at this decision. Earlier contributions are sunk.
5. Transfer only the first response from the old solution. Folds and calls keep their names. Raises move to the nearest legal raise total, with ties going lower. Against an all-in, a raise turns into a call. This explicit convention can turn bluffs into costly calls. Inspect `baseActions` alongside `responseMap` before interpreting losses.
6. Compare both mixes using the *same* action values. A positive `delta` favors solving again. Negative differences are possible, especially at rare lines. This statistic measures immediate response translation cost under one model. It does not predict winnings against a human or bound full-game exploitability.

## Reading the output

- `player` identifies the responder (0 OOP, 1 IP). `base.reach` and `exact.reach` are unconditional probabilities of their respective lines. Each solution also reports root EV by seat, exploitability in chips, decision count and iterations.
- `rows` are ordered by absolute contribution to the change. `weight` is the combo's share of all expanded line visits. `exact`, `mapped` and `actionEV` follow the order of `actions`. The raw `nearest` mix follows `baseActions`.
- A line probability conditional on a private hand of at most 1e-10 counts as unsupported. Expanded rows with no support are omitted. Missing original support yields null translated values. `coverage` measures the fraction of expanded visits supported by both solves. Aggregate EVs and delta use only that common mass and are null without it. Check reach and coverage together. A rare line can have high coverage and unstable estimates.
- `targetExploitability` is optional. Check both returned exploitabilities because the iteration cap can bind before the target is met.

## Multiple extra actions

The low-level river solvers also accept `RiverSpot.addWagers` for building a custom tree. Each path must already exist when processed. The legal full-raise minimum, short all-in exception, stack and configured raise cap apply. Repeating a wager adds nothing.

```ts
const solution = solveRiverAuto({
  ...spot,
  addWagers: [
    { line: ['check'], total: 73 },
    { line: ['check', 'bet 73'], total: 169 }
  ]
}, 2000);
```

Use a numeric river spot as the starting point here. The single-wager audit requires a comparable original decision with an existing wager. It does not auto-translate an entire sequence of missing actions.
