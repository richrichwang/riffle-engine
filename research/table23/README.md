# Multiway Hold’em on all four streets

The [TypeScript API](index.ts) builds a single-worker C++17 executable. It can train a complete hand from preflop or a betting round beginning on a specified flop, turn or river. Two through nine seats can bet, fold, raise or go all-in. The [earlier preflop experiment](../preflop22/README.md) stopped betting after the blinds and preflop action. Here the surviving players continue to make decisions on later streets.

**The game is playable at nine seats but the policies are very sparse.** Use the coverage and unilateral deviation results below before trusting any specific strategy. The v3.0.0 Node tarball includes this research module under `@riffle/engine/table`. The MIT player runs separately.

## Run a three-seat solve

Use Node.js 24.2 or newer and a C++17 compiler on Linux or macOS. In a project folder containing the [downloaded tarball](../../downloads/riffle-engine-3.0.0.tgz), run the following. Choose a fresh executable path for each build. Reuse the compiled path with `solveTable` on subsequent runs.

```sh
npm install --offline ./riffle-engine-3.0.0.tgz
mkdir -p build
node --input-type=module <<'JS'
import { buildTable, solveTable } from '@riffle/engine/table'
const binary = buildTable('build/table23')
const open = { sizes:[0.5], maxRaises:1, includeAllIn:false }
const game = {
  stacks:[40,60,100], ranges:['random','random','random'],
  preflop:{sizes:[5],maxRaises:1,includeAllIn:false},
  flop:open, turn:open, river:open,
  rake:{rate:0.05,cap:2}, deals:100000, testDeals:20000,
  seed:230093, deviationDeals:3000, histories:['','C/C/X']
}
const result = solveTable(game,binary)
console.table(result.seats)
console.table(result.streets)
console.log(result.policies.filter(x=>x.history==='' && x.bucket==='AKs'))
JS
```

For a source checkout, run `npm ci` at the repository root in place of the tarball install. Add `--import tsx` to the Node command and import from `./research/table23/index.ts`.

Use `board:'Qs Jh 2h'` and `pot:24` for a postflop start with the remaining stacks. For a tournament instead, start before the flop, omit rake and supply `tournament:{payouts:[100,45],bounties:[20,10,5]}`. The example's decision menus are intentionally small. Use `{sizes:[0.5,1],maxRaises:2,includeAllIn:true}` for multiple bets and raises after preflop.

## What the inputs mean

- Seat order is SB, BB, UTG, …, BTN. At two seats the small blind is the button. Preflop starts to the left of the big blind. Postflop starts left of the button, skipping folded or all-in seats. A postflop start assumes a fresh betting round and one common pot. Positions with folded seats, pending wagers or pre-existing side pots must be reached by playing from an earlier street.
- Blinds default to 1/2. The optional equal `ante` is taken before blinds and never exceeds a player's stack. A short blind can go all-in. The bring-in remains the full blind when several players have chips behind. The [game logic](game.hpp) reuses the [preflop state](../preflop22/game.hpp) for minimum raise, action order, and cumulative reopening from multiple short all-ins.
- Supply all four menus. Preflop sizes specify total live investment excluding the ante. Postflop sizes specify the increment as a fraction of the pot **after calling**, rounded to the nearest chip with halves up. Illegal, duplicate and over-stack sizes drop out. An optional jam is included once. Each street defaults to two aggressive actions, counting an opening bet and short all-ins. Each cap is in [0,8], with up to eight explicit sizes. To force a player to check until another seat bets, set `checkOnly:[seat]` on a postflop menu. At that price the player may still call, fold or raise normally.
- Each range uses Riffle syntax such as `99+,A5s-A2s,KhQh:50%` or `random`. The [dealer](game.hpp) conditions the product of combo weights on all blockers. It rejects an entire conflicting tuple and fails after 100,000 rejected attempts on one sample. It draws the remaining board without replacement. The policy receives only the actor's own cards and public cards revealed up to that point.
- Cash games use the net chips relative to the initial stack. Rake uses a fractional rate, an explicit total cap, proportional deductions by pot layer and a no-flop-no-drop default. A preflop all-in with multiple live hands sees the board. The uncalled portion of a bet is refunded before fees. Ties divide chips fractionally.
- Tournament utility is the change in Independent Chip Model prize equity plus immediate knockout awards. The exact subset dynamic program treats the supplied seats as the entire remaining field and pays finish places in descending order, padding with zeros. With simultaneous eliminations, deeper starting stacks place ahead, splitting tied prizes. Each eliminated player's fixed bounty goes to the winner of the deepest pot layer that player contested. Co-winners split the award. There is no progressive or mystery bounty model, no prediction of future bounty earnings and no multi-table field estimate. Tournament and rake inputs are mutually exclusive.
- Exported histories use slash-separated F, X, C, and R followed by **cumulative chips invested in this simulated hand**, including prior streets and antes. No separator is inserted between streets. Street numbers 0, 1, 2, 3 mean preflop through river. A blank history is the root. Use `histories:['*']` for up to 150,000 trained rows within the output byte budget or `histories:[]` for summary only. An untrained, invalid or forced-only query yields no rows. Every strategy array follows the adjacent action labels. Missing rows play uniformly by default. Treat the binary path as trusted local code.

## Training and independent evaluation

[External-sampling Monte Carlo CFR](solver.hpp) rotates the traversing seat. A sample fixes the private cards and board, samples opponents' current actions and expands all traverser actions at trained rows. Cumulative regrets are clipped to zero after each update. A row's deployed behavior averages its pre-update strategy over all training deals with linear time weights, including the initial uniform period. The implementation integrates the time between updates lazily. It uses a temporal behavior average, without own-realization weighting. General-sum payoffs, multiple players and merged observations preclude a Nash guarantee here.

All action histories are distinct, retaining differences in prices and who bet what. The default `compact` representation uses 169 preflop classes and later groups by made-hand category, a relative strength bit and draw indicators. It forgets exact cards and previous private buckets. It can miss blockers or suit-asymmetric range effects. `encoding:'exact'` preserves the two private cards and current board prefix per row. Card labels use Riffle's suit order shdc. Even exact encoding uses sampled training. The row cap defaults to 300,000 and can be increased to one million. If full, unseen decisions use uniform play in training and, by default, in evaluation. `saturatedVisits` counts skipped traverser updates, including repeat visits to missing states.

The evaluation draws fresh deals in a separate random stream. Results include expected utility, its standard error, net chips, knockout income, mean rake and the number of queries answered by a trained row on each street. Forced checks do not count. The optional paired deviations replace one seat at a time by a check/call player and then by a player choosing the largest legal aggressive action whenever possible and calling otherwise. They reuse the same cards and other players' per-seat decision random numbers. A positive gain shows a possible weakness, subject to sampling error. Negative gains leave other deviations untested.

## Measurements

[Seven runs](runs.ndjson) used 760,000 accepted training deals **counted across runs**. The shorter and longer runs for each table size share a seed. Every row used 20,000 held-out deals and 3,000 paired deviation tests per seat. The percentages show how often a trained policy row was available when the policy played itself on these held-out deals. They do not measure decision quality or the proportion of all reachable states solved.

| Table and training deals | Rows | Preflop hits | Flop hits | Turn hits | River hits |
|---|---:|---:|---:|---:|---:|
| Three-seat exact river, 180k | 7,201 | — | — | — | 99.99% |
| Three-seat cash with rake, 100k | 27,882 | 100.00% | 99.95% | 99.54% | 99.35% |
| Three-seat ICM and knockouts, 40k | 21,723 | 99.48% | 99.42% | 96.97% | 96.86% |
| Six-seat cash, 20k | 89,808 | 69.99% | 72.22% | 38.50% | 34.80% |
| Six-seat cash, 200k | 445,510 | 95.02% | 94.01% | 76.80% | 72.40% |
| Nine-seat cash, 20k | 100,695 | 43.93% | 18.90% | 3.35% | 2.82% |
| Nine-seat cash, 200k | 600,000 | 70.18% | 52.42% | 18.46% | 15.83% |

The nine-seat 200k run hit its configured 600,000-row cap and skipped 115,677 traverser updates. An always-aggressive button gained 12.09 ± 1.14 chips per deal against that nine-seat strategy. With six seats, the button gained 5.05 ± 0.84. These are exploratory estimates selected from multiple probes with one standard error. The cash tests from preflop allowed a single bet size and one aggressive action per street. The exact river test allowed two pot fractions, all-ins and a raise. See [the independent reference game](../reference23/README.md) for an exact best-response score against the new module in a small heads-up river game.

## Optional bounded fallback for compact cash games

Set `poolRows:100000` for an additional table of at most 100,000 rows. It is disabled by default. It currently requires compact cards and cash play without rake. The main policy and its row cap stay unchanged. Primary lookups take precedence even for a row trained only once. We collect a separate estimate from action returns *already computed* for the traverser. No new cards or action samples enter training.

The [pool key](solver.hpp) includes the current hand bucket, street, absolute seat, numbers of live and pending players, exact call cost, eligible pot after calling, raw pot before calling and every legal action's cost. Eligibility caps each other contribution at the caller's matched total. This prevents a side pot the player cannot win from improving the apparent price. Estimates can span different earlier histories, remaining stacks and identities of other active players. They cannot distinguish the reasons a pot reached the same price. This is an approximation.

For each visit, subtract the arithmetic mean across legal action values from each action's return. Sum these advantages per key. Normalize the positive sums to obtain action probabilities. Require two observations and a nonuniform prediction. If these checks fail, retain uniform play. Visits need not be independent, so two observations alone give little assurance of accuracy. New keys arriving after the separate cap are skipped and counted in `pool.rejectedUpdates`.

Use `exportPool:true` to include the usable side table under `result.pool.policies`. Each key serializes the fields above in order, separated by slashes. One cost field per legal action follows the raw pot. Fold is −1, check or call is 0, raises are positive **incremental costs to the actor**. Strategy probabilities follow those action indices. Primary histories continue to use cumulative totals. The total export budget covers both tables. For a summary, omit this flag and set `histories:[]`.

[Three matched runs](pooled.ndjson) use the same nine-seat game and 600,000 primary rows with an extra 100,000 pooled rows. The first reruns the previous seed. The other two change the deals. Each used 200,000 training deals, 20,000 evaluation deals and 3,000 paired deviation deals. We held the original policy's queried decisions fixed to measure the fraction of all queries receiving a usable estimate. We also measured coverage on each new policy's own trajectories, since a different fallback changes which decisions are reached.

| Seed | Primary river | With fallback on fixed river decisions | With fallback on new paths | Pressure gain before | Pressure gain after | Paired change ± SE |
|---|---:|---:|---:|---:|---:|---:|
| 230093 | 15.83% | 83.75% | 81.77% | +9.522 | −1.456 | −10.978 ± 0.416 |
| 231617 | 15.67% | 83.25% | 81.12% | +9.788 | −0.833 | −10.621 ± 0.414 |
| 237029 | 15.34% | 83.49% | 79.67% | +9.833 | −0.756 | −10.589 ± 0.411 |

On the first seed the original policy faced 13,436 river decisions. Primary rows answered 2,127. The fallback answered another 9,125, leaving 2,184 uniform. On the same fixed controls, coverage rose from 70.18% to 88.97% before the flop, 52.42% to 91.18% on the flop and 18.46% to 80.62% on the turn. The average check/call replacement gain also fell from +3.942 to −2.510 chips. The original 205,200 KiB peak process RSS rose to 227,020 KiB, about 21.3 MiB extra. All three runs exhausted the 100,000-row side table and skipped 62,563 to 63,867 new-key updates.

**Stress test with multiple sizes.** The fourth record uses seed 237169 and the same deal and row budgets. Preflop opens to 5 or 8, the flop and river allow half-pot or pot bets and a raise, and the turn uses 75% pot. There is no separate shove button. Fixed river coverage rose from 20.73% to 70.79%, and coverage on new paths was 69.27%. Fixed turn coverage rose from 22.08% to only 54.43%. Average pressure gain changed from +4.948 to +0.017 chips (paired change −4.931 ± 0.322). The button alone still showed +1.97 ± 1.05 chips against the new profile. The primary table used 561,864 rows. The pool reached its cap, skipping 129,091 updates to new keys. This is one additional tree, and most turn decisions still lacked primary rows.

Pressure gain is the extra utility from replacing one seat with the largest-bet policy against that profile. Positive values mean the replacement gained chips. Each deal contributes one average over all nine seats to the paired standard error. The gain measures one possible weakness in each profile. This experiment does not measure optimal deviations, a head-to-head edge or multiplayer equilibrium accuracy. The comparison adds memory for the pool while keeping the trained primary strategy unchanged.

In the JSON, `streets[i].hits` counts only primary rows on the new trajectories. Add `pool.streets[i].fallbackHits` and divide by `streets[i].queries` for total coverage there. The fixed controls use `(controlHits + controlFallback) / controlQueries`. Pressure and passive metrics compare unilateral replacements against the control and pooled policies using common deals and random draws. Control trajectories collect pool availability without changing their actions.

## Reproduction and tests

```sh
mkdir -p build
g++ -O2 -std=c++17 research/table23/test.cpp competition/equity.cpp -o build/table23-check
build/table23-check
node --import tsx --test research/table23/table.test.ts
python3 research/table23/verify.py
g++ -O3 -std=c++17 -ffp-contract=off research/table23/solve.cpp competition/equity.cpp -o build/table23
node --import tsx research/table23/benchmark.ts build/table23 > build/table23.ndjson
python3 research/table23/pool.py build/table23 > build/table23-pool.ndjson
```

Tests include 50,000 randomized games checked by independent chip-depth accounting, 7,018 of which ended with at least three live players after reaching river betting. They compare the ICM calculation to all permutations through seven seats. Other checks cover shared bounties, short blinds, cumulative reopening, rake refunds, future-card isolation, known winners, mixed range weights, deterministic export and table exhaustion. The runs used a shared Linux x86-64 machine with a single training thread per invocation. Timings vary with competing jobs.
