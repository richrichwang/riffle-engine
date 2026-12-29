# What the head-to-head matches found

Riffle 0.5 has two useful measures of strategy quality. **Paired edge** tells you what the strategy earns against a particular opponent when it plays both seats. **Exploitability** tells you how much a perfect response can extract if it learns your policy. The two often disagree, especially on wide river ranges.

## Results against poker-flopsolve 0.5.0

The table uses the 64-bit, single-worker peer. Each comparison uses the same pot, effective stack, ranges, card removal, bet menu, raise cap and iteration count. An evaluator integrates all compatible private deals, public continuations and action probabilities. Swapping the policies between seats keeps the deal distribution fixed. Results are expectations under these policies. There is no sampling noise from dealing random hands within a board.

**Every EV in this table is normalized to chips per 100-chip starting pot.** Positive edge favors Riffle. Smaller exploitability favors the corresponding strategy. Each board receives the same weight.

| Panel and Riffle option | Updates | Positive edge | Mean edge | Riffle exploitability | Peer exploitability |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Flop](research/solver/flop-study.md) · standard | 40 | 8/10 | +0.06170 | 0.46854 | 0.85714 |
| Flop · adaptive | 40 | 8/10 | +0.07880 | 0.46291 | 0.85714 |
| [Turn validation](research/solver/turn-study.md) · classic | 100 | 6/8 | +0.002333 | 0.109458 | 0.120865 |
| Turn validation · warm | 100 | 6/8 | +0.003224 | 0.092940 | 0.120865 |
| Turn validation · classic | 500 | 5/8 | −0.000019 | 0.004504 | 0.005898 |
| [River exploration](research/solver/river-study.md) · adaptive | 500 | 10/32 | −0.000654 | 0.007742 | 0.011647 |
| River validation · adaptive | 500 | 7/16 | −0.000133 | 0.007311 | 0.010800 |
| River validation · budgeted | 500 | 11/16 | +0.000256 | 0.007751 | 0.010800 |
| River validation · recent | 500 | 15/16 | +0.000514 | 0.009058 | 0.010800 |

The two validation panels use new boards with previously tested betting and range templates. The flop panel is diagnostic and includes two stacks on the same board. The 32 plus 16 river boards cover 2,490,908 compatible private-hand pairs. These are weighted scenarios in 48 games, not millions of independent matches. The 15/16 result is extremely close to even in absolute chip value.

## Where the strategies lost

- **River, wide ranges.** Riffle’s adaptive profile was safer on all eight wide exploration boards and lost all eight direct matches. Replaying the same training trajectory while changing the weight of late iterations improved the matchup. The recent policy gives up some protection. The budgeted mode caps this sacrifice per seat. See [decision attribution and holdout tests](research/solver/river-study.md).
- **Turn, slow early convergence.** In one 7♦ K♥ A♠ T♥ game, allowing the opponent to adapt on the turn accounted for 0.4285 of the 0.6999-chip normalized gap. Discounting early regrets more aggressively reduced the total to 0.3217, still behind the peer’s 0.2588. Across the validation panel, the warm schedule improved the 100-update result and slightly worsened the mean gap by 500 updates.
- **Flop, a turn betting error.** Both direct losses occurred on A♥ 8♥ 4♥. With 150 behind, Riffle shoved too often against this opponent after a half-pot bet and call. Disabling suit reuse preserved the loss. With 50 behind, faster averaging reduced the gap from 0.01044 to 0.00329 chips. The peer reached 0.00093. [Street-by-street replay](research/solver/flop-study.md) shows what changed when each engine received more iterations.
- **Independent equilibrium test.** On eight small river fixtures an independent [linear program](research/solver/lp.md) solved each seat’s optimization problem separately. Against this particular equilibrium, Riffle adaptive gave up more than the peer in seven cases despite a lower average worst-case gap. This is a second reason to report both metrics.

## Choosing a setting

- For a conservative river comparison, use `solveRiverAuto(spot, 500, { averaging: 'adaptive' })`. This is the reference used in the report. The low-level API without options retains its original quadratic averaging.
- For a controlled trial of later weighting, add `recencyBudget: spot.pot * 0.000025` to the adaptive river options. This allows up to 0.0025 chips of additional worst-case loss per seat in a 100-chip pot **at that checkpoint**. It does not guarantee a gain against another opponent. The `recent` and `cubic` options use fixed exponents without this check.
- For a small turn iteration budget, compare `schedule: 'warm'` with the default `'classic'`. For a flop solve with memory to spare, compare `averaging: 'adaptive'` against the default `'standard'`. These are opt-in changes. Keep the achieved gap and actual iteration count with every result.

## Reproduce

From a clean checkout with Node 24.24 or newer, run `npm ci`. The raw records are checked in. `npm run study:report` checks and summarizes river results without retraining.

```sh
node --import tsx scripts/river-study.mjs > replay.ndjson
node scripts/river-study-report.mjs replay.ndjson
node --import tsx scripts/compare-turn.mjs 500 --study --validation
node --import tsx scripts/compare-flop.mjs 40 --study
node --import tsx scripts/compare-flop.mjs 40 --study --adaptive
```

[River records](research/solver/river-study.ndjson) · [Turn records](research/solver/turn-study.ndjson) · [Flop records](research/solver/flop-study.ndjson) · [LP records](research/solver/lp.ndjson)

The [earlier speed test and design comparison](research/solver/competition.md) covers GTO Wizard, PioSOLVER, MIT Pokerbots, LinkedIn and GitHub projects. Only poker-flopsolve was run as an external solver in these paired matches. The LP is a mathematical reference. We do not claim a result against commercial solvers or competition bots. The paid tools, real-time tournament rules and broader card and bet distributions are outside this test.
