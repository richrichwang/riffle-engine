# Heads-up preflop charts

At 10 BB, Riffle reduces 338 jam and call frequencies to **14 jam ranges and 8 call ranges**. Against a best response, the small blind loses 0.004818 BB per hand and the big blind loses 0.004513 BB relative to the original 1,000-round solution. Both fit a 0.005 BB budget. Each count is minimal among pure charts in the interval grammar below.

This game starts with equal effective stacks including the 0.5 BB button and 1 BB big blind. The button can jam or fold, then the big blind can call or fold. There are no limps, smaller raises, antes, rake, ICM or postflop decisions. Use it for short-stack push/fold research. At deeper stacks those missing options can substantially change a strategy.

## Generate the chart

```sh
npx riffle-engine --preflop --example > preflop.json
npx riffle-engine --preflop preflop.json
npx riffle-engine --chart preflop.json
```

```js
import { preflopEquity, solvePreflop, compressPreflop } from '@riffle/engine';

console.log(preflopEquity('AA', 'KK')); // 0.8194605046767396, ties count half
const game = solvePreflop({ stackBB: 10 });
console.log(game.jamFrequency, game.callFrequency); // 58.28% jam, 36.64% call given a jam
console.table(game.hands.filter(row => ['AA', '43s', '72o'].includes(row.hand)));

const chart = compressPreflop({ stackBB: 10, maxLossBB: 0.005 });
for (const seat of [chart.jam, chart.call]) {
  console.log(seat.action, seat.minimumProven, seat.lowerBound, seat.floorLossBB);
  console.table(seat.rules.map(({ range, probability }) => ({ range, probability })));
}

const quick = solvePreflop({ stackBB: 9.5, method: 'neural' });
console.log(quick.floorEV, quick.exploitability);
```

The resulting pure 10 BB chart uses these rules. Fold unlisted hands.

| Decision | Ranges |
| --- | --- |
| Open jam | 22+, A2s+, A2o+, K2s+, K2o+, Q2s+, Q6o+, J3s+, J8o+, T4s+, T7o+, 95s+, 97o+, 84s+ |
| Call a jam | 22+, A2s+, A2o+, K2s+, K5o+, Q7s+, Q9o+, J8s+ |

A rule covers one contiguous interval of pairs, or of kickers for one high rank and suitedness. For example, Q6o+ means Q6o through QJo. A bounded range such as Q6o-Q9o stops at Q9o. The `hands` list on each rule gives its full expansion. All returned probabilities lie in [0,1].

### How the budget works

The loss test runs separately for each seat. `fixedLossBB` measures the cost of changing this seat while holding the opponent fixed. `floorLossBB` measures the loss in guaranteed EV when the opponent best responds to each strategy. Both must stay below `maxLossBB`, with a 1e-12 BB numerical tolerance. A negative loss is an improvement. `pairedEV` shows what happens when both switch. These are per-deal averages over the full distribution, so a rare hand can incur a larger individual loss. The budget is absolute because net profit can be negative or zero.

| Per-seat budget at 10 BB | Jam intervals | Call intervals | Jam floor loss | Call floor loss |
| ---: | ---: | ---: | ---: | ---: |
| 0.0001 BB | 19 | 10 | 0.00000989 | 0.00000400 |
| 0.001 BB | 17 | 9 | 0.00099306 | 0.00073506 |
| 0.005 BB | 14 | 8 | 0.00481757 | 0.00451305 |
| 0.01 BB | 12 | 7 | 0.00965152 | 0.00760770 |

For each count, dynamic programming optimizes a binary play/fold chart over 25 ordered blocks. The state tracks the number of active runs and whether the previous hand was played. The first pass maximizes EV against the original opponent. A candidate that passes both checks is feasible. When one check fails, the search mixes in the violated constraint and reruns the optimization, up to 24 passes at that count.

Every feasible chart must satisfy every convex combination of these constraints. If the maximum of a combination falls below the budget threshold, **all** charts of that size fail. Reaching the iteration limit proves nothing. `lowerBound` tracks counts excluded by the optimization. `minimumProven` is true only for a feasible pure chart with every smaller count excluded. If the search finds no acceptable pure chart, it returns the original frequencies, including mixed actions. The count bound only applies to the pure grammar. Arbitrary mixed rules and cross-block rules fall outside that proof.

## Model and validation

The engine counts all 1,326 starting hands, all 1,624,350 compatible ordered private-hand pairs and all 1,712,304 five-card boards per deal. It stores all-in results by 169 × 169 classes. The C++ generator sums rank multisets with suit multiplicities, then corrects flush and straight-flush outcomes using the four interchangeable suits. At most one suit has three or more cards on a five-card board. The shipped table uses exact integer counts. An independent TypeScript evaluator matched every count on AA versus KK, AKs versus AJo, 76s versus T9s and ATo versus KQo across 14 private suit configurations and 23,972,256 boards.

Default mode runs alternating CFR+ with quadratic averaging. The small blind gets −0.5 BB on a fold, +1 BB on an uncontested jam and stack × (2 × equity − 1) on a call. Seat order is small blind, big blind. The result includes net EV, both floors and exploitability, equal to half the sum of best-response improvements. A finite iteration count gives an approximation. The solver accepts stacks above 1 through 1,000 BB and 1 through 100,000 rounds.

The optional neural policy uses log stack depth, 12 learned tanh units and 338 sigmoid outputs. The model has 4,418 parameters. A maximin linear program using SciPy HiGHS generated 343 training policies from 2 to 20 BB in 0.05 BB steps, excluding all half-integer test depths. Training used binary cross-entropy, L2 regularization, seed 4242 and 2,000 L-BFGS steps. Inference runs locally with checked-in weights. The engine recomputes payoffs and best responses from the predicted policy. Neural mode ignores the round count and rejects depths outside 2–20 BB.

### Held-out results

The [18 test depths](preflop-lp.ndjson) are 2.5, 3.5, …, 19.5 BB. The LP uses the same equity table and an independent compatible-deal count. Each LP value fell within the reported seat bounds for both methods. This tests interpolation in one game. Independent LP labels at neighboring depths can be just 0.05 BB away.

| Method | Mean exploitability in BB | Worst exploitability in BB | Median local time |
| --- | ---: | ---: | ---: |
| CFR+, 1,000 rounds | 0.000000566 | 0.000002055 | 49.00 ms |
| Neural inference | 0.000022019 | 0.000048849 | 0.194 ms |

Largest neural seat shortfall against the LP game value was 0.000058482 BB. Across depths, the mean absolute probability difference from CFR+ was 0.252 percentage points, weighting each class by its prior and averaging jam and call equally. An individual hand can deviate much more.

The 0.005 BB chart audit used the CFR+ policies. All 36 seat charts passed both budgets. The largest floor loss was 0.0049501 BB rounded up. Riffle certified minimum counts for 34 of 36 charts, leaving one unresolved count each at 3.5 and 14.5 BB. A separate mixed-integer program using SciPy HiGHS confirmed **all 36 charts matched the minimum** within the pure interval grammar. It also confirmed both 10 BB counts. See [per-depth results](preflop-study.ndjson).

The independent check uses one binary variable per class. A new interval costs one unit whenever a binary decision changes from fold to play or a block starts with play. Auxiliary variables bound each opposing class’s best-response gain above zero or its action advantage, whichever is larger. The program minimizes the number of intervals while imposing both EV constraints. It shares the equity table and baseline solution with Riffle.

Timing includes policy generation, per-hand outputs and best-response evaluation after warm-up on an AMD EPYC 9V74 worker running Node 24.24. At each depth the script times one CFR+ solve and averages 25 neural calls. Times vary with machine and load.

## Reproduce from the source checkout

```sh
npm ci
node --import tsx --test research/solver/preflop.test.ts
node --import tsx scripts/preflop-study.mjs
node --import tsx scripts/preflop-check.mjs
```

To regenerate the checked-in data with GCC 14.2, NumPy 2.3.5 and SciPy 1.17.0, run the following in a clean checkout. The optimizer can take a different path on other numerical libraries.

```sh
mkdir -p build
g++ -std=c++17 -O3 -fopenmp scripts/preflop-equity.cpp -o build/preflop-equity
OMP_NUM_THREADS=3 ./build/preflop-equity > research/solver/preflopEquity.ts
python scripts/preflop-train.py
python scripts/preflop-train.py --audit > research/solver/preflop-lp.ndjson
python scripts/preflop-milp.py --all
node --import tsx scripts/preflop-study.mjs > research/solver/preflop-study.ndjson
```
