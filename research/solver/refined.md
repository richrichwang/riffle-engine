# Why Riffle lost at equal iterations

**One bad board outweighed 15 positive results.** At 1,000 iterations, v1.1 earned +0.000076 chips per hand on the other 23 boards against poker-flopsolve f32. On 9♠ 6♣ 3♥ 8♦ 4♦ it lost 0.002215. Including all 24 gives −0.000019. Against GTO Lab NumPy the pattern was different. The deficit appeared on all 24 boards. Both failures matter, even though their scale was tiny relative to the 100-chip starting pot.

In poker a small best-response gap limits how much a perfect adversary could win. A head-to-head test asks how much two particular policies earn against *each other*. One solver may exploit mistakes that the other never attacks. For this reason we replayed the complete mixed strategies in both seats, including card removal and hand frequencies, and measured best responses separately. See the [v1.1 definitions and bound](river11.md#why-the-safer-policy-lost) and [v1.2 head-to-head results](river12.md).

## Separate three decisions in the algorithm

At each hand and public decision, regret measures how much better an action would have done than the current mix, weighted by the opponent's reach. Positive cumulative regrets determine the next mix. A negative value needs to recover before that action can re-enter. The algorithm also keeps a separate average of the strategies used during training.

In the [discounted CFR framework](https://arxiv.org/abs/1809.04040), Riffle makes three choices. For each seat, after adding the values for iteration *t* it multiplies positive regrets by `t^α / (1 + t^α)`, negative regrets by a fixed retention factor, and the cumulative strategy sums by `(t / (t + 1))^γ`. The final average weights each iteration by own reach times *t*^γ. A smaller α discounts old positive regrets more. Lower negative retention makes it easier to revisit an action. A larger γ concentrates the average later in the run.

We changed each factor independently, holding the update order, arithmetic, game, opponent and number of full alternating passes fixed. Each pair of rows with identical regret factors has the same training trajectory. Only the returned average changes. All chips below are per hand in a 100-chip pot against poker-flopsolve 0.5.0 f32. Every board receives equal weight.

| Positive α | Negative retained | Average γ | Mean gap ↓ | Paired edge ↑ | Positive boards | Worst edge |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.5 | 50% | 4 | 0.004144 | −0.000019 | 15/24 | −0.002215 |
| 1.5 | 50% | 5 | 0.004414 | +0.000060 | 19/24 | −0.001706 |
| 1.5 | 25% | 4 | 0.003992 | +0.000036 | 18/24 | −0.001268 |
| 1.5 | 25% | 5 | 0.004258 | +0.000110 | 21/24 | −0.000865 |
| 1.4 | 50% | 4 | 0.005382 | −0.001122 | 19/24 | −0.030833 |
| 1.4 | 50% | 5 | 0.005752 | −0.001136 | 20/24 | −0.032587 |
| 1.4 | 25% | 4 | **0.003180** | +0.000185 | 20/24 | −0.000493 |
| **1.4** | **25%** | **5** | 0.003390 | **+0.000240** | **22/24** | **−0.000347** |

Three findings explain the choice of `averaging: 'refined'`.

- **Reweighting alone has a cost.** Switching v1.1 to γ = 5 increased the gap 6.5% and left the old worst board negative. At constant own reach, the first half of 1,000 updates contributes about 3.13% of a quartic average and 1.57% of a fifth-power average. This makes a late mistake more visible too.
- **The two regret factors interact.** On 7♥ 5♣ 2♠ 8♣ A♣, changing α while retaining half of negative regrets and using γ = 5 produced the −0.032587 outlier. With 25% retention that entire row of 24 games had a worst loss of 0.000347. This is evidence about the joint setting on these boards. It does not establish a universally optimal discount.
- **We chose the stronger paired result among the two low-gap settings.** With α = 1.4 and 25% retention, γ = 5 raised the gap 6.6% relative to γ = 4, but raised direct EV 29.6% and won two more boards. The shipped combination reduced the gap 18.2% relative to v1.1. On the original worst board the edge moved from −0.002215 to +0.000002, effectively a tie. Out-of-position opening and in-position responses to a bet together explain about two thirds of that recovery under root-first substitution.

The 24 games were used to choose settings. They are a diagnosis set. The separate [12 larger games](river12.md) were reserved for evaluating the new schedule. The long-run safeguard below was added after seeing an instability in timed tests. Both unguarded and guarded timings are retained. No solver reads another solver's decisions during training or policy selection.

## Why longer training sometimes hurts

The payoff differences that drive regret updates depend on the opponent's changing strategy. A policy with good average performance up to one iteration can move away from equilibrium over the next few hundred. On K♠ 7♣ 3♣ A♥ 4♣, the revised strategy showed a sharp reversal. All rows compare to f32 trained for the identical number of iterations.

| Iterations each | Final average gap | Final average edge | Shipped policy from | Shipped gap | Shipped edge |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 0.000997 | +0.000090 | 1,000 | 0.000997 | +0.000090 |
| 1,500 | 0.000554 | +0.000049 | 1,500 | 0.000554 | +0.000049 |
| 2,000 | 0.027012 | −0.018263 | 1,024 | 0.000964 | −0.000033 |
| 2,500 | 0.008050 | −0.005079 | 1,024 | 0.000964 | −0.000043 |
| 3,000 | 0.003176 | −0.001737 | 1,024 | 0.000964 | −0.000046 |

At 2,000 iterations the selection recovered 99.8% of the direct loss. Opening decisions recovered 0.01086 chips, responses to bets 0.00642 and responses to raises 0.00095. One-pair hands accounted for most of the recovery. The [raw data](refined-study.ndjson) include the exact changes in action mass and payoff by hand class. This identifies the choices that cost money, without establishing a unique cause of the oscillation.

**How the safeguard works.** Refined river solves evaluate both best responses at 1,024, 2,048, 4,096 and subsequent powers of two. They retain one full two-seat policy with the lowest observed gap across those checkpoints. The final strategy competes against that snapshot. Ties favor the final policy. A restored snapshot is evaluated again for self-play EV, and its saved best-response values travel with it. `iterations` counts both-seat updates performed. `policyIteration` identifies the returned policy. The safety check charges two best-response traversals at each intermediate power of two and costs one additional policy table on long runs. It does zero additional training.

This check cannot see every transient regression. It has no effect through iteration 1,024, including the 1,000-iteration comparison. It protects the measured gap among the candidates, with no guarantee about direct EV or either individual seat. It is specific to the river solver. Keeping another complete wide flop policy can require hundreds of megabytes. The [turn](turn12.md) and [flop](flop12.md) benchmarks always use the final average and show where it still loses.

## Reproduce the experiment

Run from the repository root with Node 24 or newer.

```sh
npm ci
node --import tsx scripts/refined-study.mjs > rerun.ndjson
node --import tsx --test research/solver/refined.test.ts research/solver/native.test.ts
```

[The script](../../scripts/refined-study.mjs) uses seed 9011267 and the original [three weighted range templates](../../scripts/panel.mjs). At 1,000 iterations, it verifies the two endpoints against the published results to within 10⁻⁸ chips. At other iteration counts it tracks three selected boards. The two scores are unguarded v1.1 and unguarded refined. For horizons above 1,024, `guarded` reports the actual shipping choice. The optional native tests require a local C++ compiler. Rebuild an existing native binary for the v1.2 protocol mode.
