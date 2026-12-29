# A smaller river strategy

Riffle answers two questions. How few hand groups would preserve 99% of your expected chips if the original opponent kept playing the same way? How well would the plan perform if the opponent learned it and played a perfect response?

## Try the example

```sh
npx riffle-engine --compress --html rules.html
npx riffle-engine --compress --example > spot.json
npx riffle-engine --compress spot.json --json > plans.json
```

The K♠ 7♥ 7♦ 4♣ 2♠ example starts with 100 chips in the pot, 200 behind and 85 combinations per seat. The out-of-position player acts first. Every number below averages over the **whole legal deal distribution**, with the same action tree, through all bets and raises. Values are chips per starting deal.

| Plan               |                   Hand groups | EV against solved opponent | EV against perfect response |
| ------------------ | ----------------------------: | -------------------------: | --------------------------: |
| Original solver    | 85 individually modeled hands |                    42.0284 |                     42.0280 |
| Fewest pure groups |                             2 |                    41.6084 |                     19.8785 |
| Protected mix      |                             7 |                    41.9381 |                     41.9224 |

One pure group achieves at most 36.4637 chips. The second clears the 41.6081 target by only 0.0002 chips. Its deterministic choices are easy to exploit. The seven-group plan keeps 99.78% of the original EV and 99.75% of the original best-response floor. The default [Playbook view](playbook.md) also tries merging nonadjacent groups, rounds only when safe and exports the result as a standalone policy. Choose **Protected mix** to see the original seven groups. Changing the range, board, sizes or convergence budget can change the result.

```js
import { cardId, runCompression, compressedAction, compressedMix } from '@riffle/engine';
import demo from '@riffle/engine/compress-example.json' with { type: 'json' };

const result = runCompression({ ...demo, seat: 0, retain: 0.99 });
console.table(result.frontier);
console.log(result.protectedPlan.ruleCount, result.protectedPlan.floorEV);
const hand = ['Qs', 'Qh'].map(cardId);
console.log(compressedAction(result, hand, []));
console.log(compressedMix(result, hand, []));
```

Use `compressStrategy(solution, { seat, retain })` to reuse a river solve. The output serializes to plain JSON, so the lookup functions also work on the exported plan. Pass earlier actions on the street as the last argument. For example, after checking and facing a pot-sized bet, use `['check', 'bet 100']`. Use the unrounded mixes at every later decision. Rounding or replacing a mix with its most common action invalidates the measured floors.

## How the two plans work

**Fewest groups.** Sort reachable hands by best five-card showdown strength, breaking ties by the two ascending numeric card IDs. A rule assigns the same deterministic plan to a consecutive interval of hands. A plan may include several actions in response to different public histories. The search minimizes the number of such intervals. It does not minimize arbitrary poker descriptions, predicates or lines of code.

For each interval, sum terminal payoffs over legal opponent hands, including their solved action probabilities. Sum over observed opponent branches and maximize over hero choices after pooling all hands in the interval. This gives the best possible fixed-opponent payoff for the group. Prefix sums make each leaf lookup constant time. Dynamic programming then tries every boundary between the last group and the preceding groups. The first group count to meet the target is minimal in this class. The `frontier` records the maximum EV for every smaller count as well. The search uses quadratic space in the number of hands and up to quadratic time per group count, plus the game-tree evaluations.

**Protected mix.** Hero actions can be randomized. The search pools the probability of choosing each sequence of hero actions, weighted by compatible deal mass. It recovers conditional frequencies at each decision. Starting from one group, split at the boundary giving the largest reduction in weighted squared error in these sequence probabilities. Replay the whole strategy against both the original opponent and a fresh best response. Stop once both tests pass. The split order is a heuristic. The two EVs are evaluated directly, and the number of mixed groups has no global minimality guarantee. At one group per hand, the original behavior is recovered on all reachable paths.

The best response may adapt to hero’s strategy and observe public actions, but cannot see hero’s private hand. For each responding hand, action values combine all compatible hero hands before selecting a move. The floor is a guarantee within these ranges and the discrete betting tree. It does not guarantee results per hand, on different boards or over a short session.

The target is `baseline − (1 − retain) × |baseline|` in chips. For a positive baseline and retention 0.99 this is 99% of baseline. At zero it permits no shortfall. For a negative baseline the loss budget uses the absolute magnitude, and the ratio is reported as null. A numerical tolerance of `1e-10 × max(1, |baseline|, pot)` covers rounding in the full-range tests.

## One hand across rivers

`compressRivers(board, hand, cases, retain)` targets the solved mixed strategy’s conditional EV at one river decision after a fixed turn line. The rule language consists of a default, at most one condition from the Turn map catalogue, and any number of exact-card exceptions. Exceptions take priority. The search checks every condition and every pair of actions. For each such list, the best exceptions are independent and sorted by their probability-weighted gain, so the shortest passing list can be found exactly. Later policies stay fixed.

In the T♥ 9♥ example the four clauses are to bet 150 on T♣, bet 150 on T♦, bet 150 with a straight or better, and otherwise bet 100. The list retains 90.05 of 90.90 chips, about 99.07%. The separate one-rule panel minimizes loss without allocating any exceptions first, so its initial rule can differ.

The tests include direct enumeration of the pure plans and opponent replies in a small game, both seats, serialization, signed EV thresholds, blocked deals, and replay of the turn example.
