# Solving from the flop

Start with three public cards, two weighted private ranges, a starting pot and equal effective stacks. Riffle trains one heads-up strategy across the flop, turn and river. A flop action must work across all future cards. Each turn decision can condition on the turn card, and only river decisions can use the final card.

## Try the sample

With the local package installed, use Node 24 or newer.

```sh
npx riffle-engine --flop --example > flop.json
npx riffle-engine --flop flop.json --html flop.html
npx riffle-engine --flop flop.json --json > flop-report.json
```

To inspect a path in a script, save this example as `inspect.mjs` and run `node inspect.mjs`.

```js
import { cardName, solveFlopConfig } from '@riffle/engine';
import input from '@riffle/engine/flop-example.json' with { type: 'json' };

const game = solveFlopConfig(input);
console.log(game.ev, game.exploitability, game.decisionCount);
console.table(game.inspect().rows);
const called = ['bet 50', 'call'];
console.table(
  game.runouts(called).map((r) => ({
    turn: cardName(r.card),
    chance: r.probability,
    oopEV: r.ev[0],
  })),
);
const turn = [...called, '2c'];
console.log(game.streetLines(turn).playableLines);
const waiting = [...turn, 'bet 100', 'call'];
console.log(game.describe(waiting));
console.table(game.inspect([...waiting, '3s']).rows);
```

The sample has four exact combinations per seat, 100 chips in the pot and 250 chips behind. Either player may open for half the pot on the flop and turn, then the full pot on the river, capped by the remaining stack. After two bets and calls as shown, the pot is 400 and either player has 100 left. The available river bet is therefore 100.

## Inputs and outputs

- `solveFlopConfig(config)` reads a space-separated board and two range strings, `oop` and `ip`. `solveFlop(spot, iterations, options)` accepts numeric card IDs and weighted private combinations instead. The iteration budget is a ceiling when you supply a target. Check the achieved `exploitability` in chips. The default checkpoint interval is 25 iterations.
- Put the flop menu at the top level and give `turn` and `river` separate menus. Each uses `betSizes: [oopList, ipList]` as fractions of that street's starting pot. A raise adds the indicated `raiseSizes` fraction of the pot after calling, subject to legal minimums and effective stacks. `maxRaises` excludes the opening bet.
- `inspect(line)` returns the actor, available actions and reachable private hands. Its `mix` and `ev` arrays use the action order returned. EV is in chips from the decision, with previous payments sunk. The row's `mass` includes input weights, both players' prior actions and the chance of the public cards. Normalize these masses to get hand probabilities at this decision.
- `describe(line)` distinguishes betting, chance, fold and showdown states. `streetLines(line)` returns non-fold action paths relative to a betting node. Its `playableLines` retain only paths leading to another betting street. The solution's own `lines` and `playableLines` start at the flop.
- `runouts(line)` expects a path ending immediately before a card is dealt. Pass a seat and a numeric hand as additional arguments to condition on known cards. Card probabilities also reflect blockers, weights and prior actions. The two EVs split the pot at that transition. After a called flop all-in, append only the turn card to request river probabilities. No more betting occurs.

## Computation and limits

Each private deal has 45 possible turn cards and 44 possible rivers. The solver enumerates all 1,980 ordered legal completions per deal. Across hidden private hands, there can be up to 49 public turn cards and 48 river cards per turn. Only hand rankings and blocker tables can be reused for reversed final cards. The betting policies retain the order of the cards.

Riffle uses alternating discounted counterfactual regret minimization. It discounts positive regrets by `t^1.5 / (t^1.5 + 1)`, retains 20% of negative regret each iteration, and discounts the reach-weighted average by `(t / (t + 1))^3`. A best response sums over hidden opposing hands and all unseen future cards before choosing an action. Exploitability averages each seat's gain from switching to its best response.

This implementation uses 64-bit JavaScript numbers and compact typed arrays. It shares the betting tree across boards and shares policies only across equivalent suit permutations of ordered public histories. See [suit symmetry](symmetry.md). Guards limit the solve to eight million action-by-hand entries across non-forced decisions, one million expanded public decisions and a conservative 2,000-node estimate for any single street's menu. The three training tables alone can occupy 192 MB at the cell limit. Wider ranges and more raise sizes multiply both memory and computation. Start with narrow ranges. The solver has no rake, preflop play, multiway games or continuous bet sizing. A small overall gap can coexist with imprecise values on rare lines.

## Independent comparison

Both fixtures use a 100-chip pot, four combinations per seat and 40 iterations. Lower exploitability is better. All four numerical columns are in chips.

| Flop     | Decisions | Riffle OOP EV | Peer OOP EV | Riffle exploitability | Peer exploitability |
| -------- | --------: | ------------: | ----------: | --------------------: | ------------------: |
| J♥ 8♥ 5♠ |    85,264 |     86.612242 |   86.633768 |              0.589334 |            0.937742 |
| K♠ 7♥ 7♦ |    47,634 |     44.091825 |   44.011444 |              0.861388 |            1.422698 |

The first fixture is the shipped sample. The paired flop uses 100 chips behind, different private ranges and one pot-sized raise option on the flop, capped at all-in. Both engines used one worker and 64-bit arithmetic. The peer ran DCFR with suit reduction disabled. Its aggression cap includes the opening bet, so the adapter adds one to each street's raise cap.

The audit matches boards, private combinations and weights, seats, legal actions, bet sizes, chance pots and showdown amounts. It checks both hand evaluators on legal final hands. It replays both exported strategies on a common tree, directly enumerating private pairs and independently computing each seat's best response. Both reported EVs and exploitability values agreed with their respective replays to within 10⁻⁸ chips. The two bounds on the game value overlapped on both boards. These are two small fixed-iteration checks. They provide no speed comparison or guarantee for other inputs.

From the repository root with the normal project dependencies installed, run the following commands.

```sh
npm install --ignore-scripts --no-save --package-lock=false poker-flopsolve@0.5.0
node --import tsx scripts/compare-flop.mjs 40
node --import tsx --test research/solver/flop.test.ts
```

The first script emits one JSON record per board including the bounds on the out-of-position player's game value. The tests also check weighted card removal, all-in decisions before either future card is visible, consistency against separate turn solves after forced checks, three-street raises and wide-range showdown sweeps.
