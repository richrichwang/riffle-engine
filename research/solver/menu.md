# Which river bets can I drop?

Riffle tries every subset of one seat’s opening sizes. You choose the most you are willing to lose in chips per starting deal. The opponent keeps every option. Check, fold, call and raises stay available wherever legal. This makes the question narrower than optimizing a whole postflop tree, but it lets the engine put a bound on the cost of simplification.

```sh
npx riffle-engine --menu --html menu.html
npx riffle-engine --menu --example > sizes.json
npx riffle-engine --menu sizes.json --json > menus.json
```

The sample uses K♠ 7♥ 7♦ 4♣ 2♠ and a 100-chip pot. OOP starts with four bets. At a budget of 0.10 chips, only two are needed. The single best one-size candidate cannot come close to the budget.

| Allowed OOP bets | Worst-case EV of returned policy | Lower bound on loss | Upper bound on loss |
| --- | ---: | ---: | ---: |
| Check only | 41.1067 | 1.3611 | 1.3633 |
| 100 | 42.0281 | 0.4396 | 0.4419 |
| 25, 100 | 42.4317 | 0.0360 | 0.0383 |
| 25, 100, 200 | 42.4688 | 0 | 0.0013 |
| 25, 50, 100, 200 | 42.4687 | 0 | 0.0013 |

The table gives the largest measured floor for each size count. Loss bounds are rounded outward. All 16 menus are included in the JSON export. The three-size floor slightly exceeds the four-size floor because each solve stops with some residual error. This does not show that deleting an option improved the game's optimal value.

## Use the result

```js
import { runMenuSearch, chooseMenu, solveSelectedMenu } from '@riffle/engine';
import input from '@riffle/engine/menu-example.json' with { type: 'json' };

const search = runMenuSearch(input);
console.log(search.minimal, search.chosen.chips, search.chosen.maxLoss);
const tighter = chooseMenu(search, 0.01);
console.log(tighter.chosen.chips);
const game = solveSelectedMenu(search);
console.table(game.strategy(game.root).slice(0, 3));
```

- Use seat 0 for the first player and seat 1 for the bet after a check. The loss budget always refers to the whole starting range before any actions. A single hand or a rare line can lose more.
- The sizes are fractions of the starting pot. The search merges duplicates after chip rounding and stack caps, removes zero-chip bets and sorts by chip amount. It accepts up to six distinct sizes for the selected seat. Removing every bet is allowed. A raise after checking is still possible.
- Each subset receives a fresh adaptive solve with the requested iteration limit and optional exploitability target. `iterations` and `exploitability` at the top of the report describe the full solve. Check every row for its own stopping point. `chosen.frequencies` describes only the opening decision for that player. If the line has no mass its frequencies are zero.
- `chooseMenu(search, budget)` applies a new budget to the complete result without retraining. `solveSelectedMenu(search, budget)` regenerates the chosen policy. The optional budget here defaults to the original request. If no returned strategy clears the budget, the output falls back to the full menu with `certified: false`.

## Why the bound works

Use the selected seat's chip EV throughout. In any menu, the worst-case payoff of its returned policy is a lower bound L on the game value. Playing a best response against the other seat's policy gives an upper bound U. Riffle gets both from its existing best-response sweeps. Specifically, L is `floorEV[seat]` and U is `pot - floorEV[1 - seat]`. Their difference is twice the reported exploitability.

The reduced policy extends to the full tree by choosing removed bets with probability zero. The opponent's legal responses to every reachable action stay identical. This gives two tests.

- **Pass.** U(full) minus L(subset) is within budget. The returned policy is good enough even against the best response in the original tree.
- **Too costly.** L(full) minus U(subset) exceeds the budget. Even perfect play in that subset is insufficient.

A menu between these tests is unresolved. Riffle selects the smallest passing count and breaks ties by highest floor, then subset index. It returns `minimal: true` only when every smaller menu is ruled out. For example, at a 0.44-chip budget the one-size menu with 100 straddles the cutoff. The two-size plan passes but minimality is unproven. Increase the iteration budget and tighten the target to narrow the interval. These are numerical best-response bounds in the stated finite tree, subject to floating-point precision. They say nothing about other bet sizes, different ranges or a broader game.
