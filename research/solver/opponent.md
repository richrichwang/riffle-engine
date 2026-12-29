# Opponent study

Use completed heads-up hands to test how a river decision changes against one player's observed habits. This is an offline study model. It assumes the player will keep the same tendencies in a comparable spot. The observed action counts do not reveal how that player chooses actions with each private hand.

## Try the included example

```sh
npx riffle-engine --opponent --html opponent.html
npx riffle-engine --opponent --example > spot.json
npx riffle-engine --opponent spot.json --history hands.csv --json > results.json
```

The example contains **36 synthetic hands**. RiverFox folded 32 times against large river bets in position. The model starts at a 53.5% fold rate in this game's pot-sized bet branch and moves to 74.7% after shrinkage.

With A♥ K♥ on K♠ 7♥ 7♦ 4♣ 2♠, checking is the baseline play. In this example the full counterstrategy bets 100 and gains about 12.84 expected chips against the fitted policy. If the opponent instead plays the solver's original policy, the change costs about 3.50 chips. These are conditional estimates for the selected hand. The full response has much greater downside against a perfect counter-response across the entire range. Compare the guarded policy below before interpreting gains.

```js
import { runOpponentLab, solveRiverAuto } from '@riffle/engine';
import example from '@riffle/engine/opponent-example.json' with { type: 'json' };

const report = runOpponentLab({ ...example, riskBudget: 1 }, solveRiverAuto);
const row = report.rows[report.initial];
console.table(report.nodes.filter((n) => n.active));
console.log(report.actions, row.baselineMix, row.adaptedMix, row.guardedMix);
console.log(row.gain, row.costIfWrong, row.guardedGain, report.safety);
```

Supply the alias in `opponent`, the hand in `hero` and the exact public river actions in `line`. Use `[]` to act first. The seat to act is hero and the other seat is the modeled player. The fit uses both starting ranges. Selecting another hero combo only changes the displayed row. To reuse an existing river solution, call `adaptRiver(solution, {opponent, history, line, hero, riskBudget})`.

## Import hands

Pass `--history` a JSON or CSV file. In the API, `history` accepts the corresponding string or an array of JSON records. Use pseudonyms and stable, unique hand IDs. The CLI embeds the input history in opponent HTML, so keep that file private. CLI and browser JSON exports omit raw history and retain the opponent alias. The headless `runOpponentLab` result only contains aggregates, the opponent alias and strategy details.

### Completed hands in JSON

Each row needs an out-of-position player, an in-position player, and one or more completed postflop streets in order. OOP acts first on each street, then actions alternate. Use `check`, `bet N`, `raise to N`, `call` or `fold`. Amounts are cumulative chips committed on that street. Give the pot before the street's actions. The input may start on the river. The parser checks the action sequence and increasing amounts. The caller must ensure legal stack sizes and minimum raises.

```json
[
  {
    "handId": "h1",
    "oop": "Me",
    "ip": "RiverFox",
    "streets": [
      { "street": "turn", "pot": 100, "actions": ["check", "check"] },
      { "street": "river", "pot": 100, "actions": ["bet 100", "fold"] }
    ]
  },
  {
    "handId": "h2",
    "oop": "Me",
    "ip": "RiverFox",
    "streets": [
      { "street": "river", "pot": 80, "actions": ["check", "bet 40", "raise to 120", "call"] }
    ]
  }
]
```

### Individual observations in CSV or JSON

```csv
handId,player,street,position,facing,facingSize,action,size
h1,RiverFox,river,ip,bet,1,fold,0
h2,RiverFox,river,ip,none,0,bet,0.5
h2,RiverFox,river,ip,raise,0.5,call,0
```

JSON observations use the same field names and numeric sizes. `position` is `ip` or `oop`. `facing` is `none`, `bet` or `raise`. Use 0 for no wager or a passive action. A bet size is a fraction of the street's starting pot. A raise size is its increment divided by the pot after calling. In h2 the increment is 80 and the pot after matching 40 is 160, giving 0.5. `parseOpponentHistory` converts either format into observations, including earlier streets. This release fits river decisions only.

## How the model works

1. Filter observations by exact alias, river, position, type of wager faced and size band. For positive fractions the upper bounds of the first three bands are 0.40, 0.75 and 1.15. Larger wagers share the fourth band. A separate band covers no wager. Use only the first opportunity per hand and context. Count aggressive actions against the nearest legal size. If a raise is unavailable, count it as a call to preserve the continuing share.
2. Compute each baseline action frequency at the public node. Account for both ranges, card removal, earlier baseline hero actions and earlier fitted opponent actions. If the original hero never took the line, use hero's starting range as a fallback and flag `usedStartingHeroRange`.
3. By default require at least 10 hands in the context and at least one baseline rate outside the corresponding raw observation's 95% Wilson interval. Otherwise keep the original policy there. For an active node, the applied frequency for action i is `(count[i] + priorWeight * baseline[i]) / (samples + priorWeight)`. The default `priorWeight` is 24. The intervals describe individual historical rates and are a screening heuristic. They provide no simultaneous coverage across contexts or confidence bound on EV.
4. For every action above target, remove the same proportion of its existing probability from each opponent combo. Within that combo, allocate the removed probability to underrepresented actions in proportion to their aggregate shortfalls. The target holds in aggregate while the model retains private-hand dependence. This allocation is an assumption. Other allocations can match the same observed frequencies and produce different EVs.
5. Update opponent reach through the selected line. For each hero hand, sum over legal hidden opponent hands before choosing an action at each hero decision. The full response optimizes all hero decisions from the selected point onward. With no active nodes, retain the baseline policy exactly. Negligible lines with probability at most 10⁻¹⁰ for the hand are excluded. Later hero decisions are in `continuations`, with the same zero-based action ordering as the corresponding node.

## Reading the results

- `historyCount` counts distinct imported hands for the alias. `nodes[].samples` counts eligible hands in each context. Similar nodes can reuse that sample. `counts` and `intervals` describe the observations. `posterior` is the applied aggregate after screening and shrinkage. `matchedNodes` counts active adjustments.
- `baselineEV` and `adaptedEV` evaluate both policies against the **same modeled opponent**, from the selected decision with earlier chips sunk. `gain` is their difference. `actionEV` assumes the response is followed after the first action. `costIfWrong` measures the change in the opposite direction against the original solver opponent and is null when that line lacks support. Positive cost means the original policy was better.
- `safety` measures a separate quantity. Each floor is hero's expected chips per **starting river deal** against a perfect response, including all hands and all actions in the configured tree. It can be negative. `exploitability` remains the initial two-seat solver gap.
- `riskBudget` caps the deterioration in this floor from the original policy, by default 1% of the starting pot. The guarded policy chooses the greatest feasible mixture of the full response and the baseline, to 24 bisection steps. This is equivalent to choosing one entire plan with probability `adaptationWeight`. The exported later action mixes condition on earlier hero actions. Use those continuations to reproduce the bound. The floor applies to the specified ranges and betting menu, with no per-hand guarantee.
- The model pools different board textures, player populations faced by the opponent, stacks and prior streets inside a context. Use relevant samples and test on held-out hands. The chip figures are estimates under a particular model. They do not predict realized winnings.

## Rolling history

Use `createTracker(solution, options, snapshot?)` to refresh the river model after each batch of completed hands. The solved game stays in memory. The tracker recomputes the observed frequencies, uncertainty gates, response and best-response guard from the retained window on each report. It never attaches to a table or takes an action.

```js
import { createTracker, solveConfig } from '@riffle/engine';
import demo from '@riffle/engine/track-example.json' with { type: 'json' };

const game = solveConfig(demo);
const tracker = createTracker(game, demo);
tracker.append(demo.batches[0]);
const saved = JSON.stringify(tracker.snapshot());
const next = createTracker(game, demo, JSON.parse(saved));
next.append(demo.batches[1]);
console.table(next.report().safety);
```

In the synthetic example, 19 folds in 20 observations become one fold in the next 20. The window contains 20 hands. The unrestricted counterstrategy in the first period has a best-response floor of about −65 chips. The guard caps the reduction from 42.028 to 41.028 chips by using the response about 1.18% of the time. In the second period its weight changes to about 4.10%. These are model outputs. They do not establish a win rate against real people.

`--track` accepts the same spot, a `windowHands` value (default 200), a chronological `batches` array and an optional earlier `snapshot`. It returns checkpoints and a new snapshot. The alias and window must match on restore. Each batch may contain CSV text, completed hands or action records in the existing history format. Send all records for a hand together. The first observation per position, facing action, size band and hand wins. The window counts distinct river hand IDs for that alias, irrespective of position. Duplicate IDs still in the window are ignored. An evicted ID can enter again, so feed only new data after a restart. The snapshot contains the alias, hand IDs and retained river actions. Keep it private. Card data, payoffs and other players' histories are excluded.
