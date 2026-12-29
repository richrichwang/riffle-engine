# River arena

How much does a simpler strategy give up against the solver? How much more could an opponent win by learning that strategy? These are different questions.

The [paired matches described by Jeffrey Chang](https://www.linkedin.com/posts/jeffrey-chang-cst0313_ranked-38500-for-my-poker-bot-in-the-activity-7468708352613851136-6uNU) use the same seeds and swap seats. [PokerRL](https://github.com/EricSteinberger/PokerRL) reports head-to-head performance and best response separately. On a single river tree Riffle can go further and integrate over every compatible deal and action instead of drawing a sample.

## Reading the result

`runArena(config)` takes the `arena-example.json` settings. Run `riffle-river --arena --json` to reproduce the comparison. It always evaluates both seats. The default retention target is 0.99. Each seat receives its own independently compressed plan. The two [compression objectives](./compression.md) use the original solved opponent as their fixed reference.

On the example board K♠ 7♥ 7♦ 4♣ 2♠, each range has 85 reachable hands. A total of 5,926 private deals are compatible. The 100-chip pot, 200-chip stacks, two bet sizes and capped raises are identical for every matchup. The WebAssembly solve stopped after 850 iterations in the sample run.

| Policy | Groups OOP / IP | Paired edge vs solver | OOP floor | IP floor | Exploitability |
| --- | ---: | ---: | ---: | ---: | ---: |
| Solver | Full | 0.0000 | 42.0280 | 57.9711 | 0.00046 |
| Fewest groups | 2 / 3 | −0.2106 | 19.8785 | 34.2727 | 22.92440 |
| Protected mix | 7 / 6 | −0.1404 | 41.9224 | 57.6541 | 0.21172 |

Both simplified plans give up less than a quarter of a chip per hand against the solver. Against a best response, the difference is over 22 chips per hand. A small head-to-head loss can hide a large vulnerability.

- `matrix[i][j].ev` holds the row policy’s chip EV as OOP and IP against the column policy. The underlying deal distribution stays attached to the seats. Only the strategies swap.
- `edge` is the row policy’s average EV across those two seats minus half the pot. A positive number favors the row. The diagonal is zero.
- `profiles[i].floorEV` gives the worst EV for each seat against the best response available in this tree. Each response can condition on its own hand and the public line. It must average over hidden opposing hands before choosing an action.
- `exploitability` for a profile is half the sum of the two gaps from self-play EV to those floors. The top-level report also retains the original solver’s own exploitability estimate.

All chip values use the start of this river as the reference point. The reported EVs depend on the configured board, ranges, actions and stack. The comparisons integrate the supplied policies exactly to floating-point precision, even when training is incomplete. Changing the game can change every result. This experiment establishes no tournament win rate or ranking against outside products.

## Compare your own policies

Use one solved game and supply action probabilities in its exact hand and action order. Every callback runs once per decision before any match is scored. Provide a probability row for every acting hand, including off-path decisions an opponent could force. The engine rejects missing rows and distributions that fail validation.

```js
import { evaluateArena, solveRiverAuto, toSpot } from '@riffle/engine';
import config from '@riffle/engine/arena-example.json' with { type: 'json' };

const solution = solveRiverAuto(toSpot(config), config.iterations);
const result = evaluateArena(solution, [
  { name: 'Trained', strategy: solution.strategy },
  {
    name: 'Uniform',
    strategy(node) {
      return solution.hands[node.player].map(() =>
        node.actions.map(() => 1 / node.actions.length),
      );
    },
  },
]);
console.log(result.matrix[0][1].edge, result.profiles[1].floorEV);
```

To audit a single strategy, pass just one entry. Policies that were trained on another tree need to be mapped to the same legal actions and hands before evaluation. The evaluator uses rank-ordered sweeps with blocker correction to sum weighted hand payoffs. It shares each terminal evaluation among the challengers and a best response.
