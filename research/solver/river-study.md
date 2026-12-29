# Where Riffle loses on the river

**Riffle can be harder to exploit and still lose to the other solver.** On 32 fresh boards at 500 iterations, the adaptive policy had lower exploitability than poker-flopsolve 0.5.0 f64 on 29 boards. Playing the two policies against each other, Riffle earned a positive edge on just 10. Its mean deficit was small, equivalent to 0.000654 chips in a 100-chip pot.

## How the match works

Each board fixes the two ranges, pot, stacks, legal bets and raise cap. Riffle plays OOP against the peer, then IP against the peer. The private ranges stay attached to their seats. We integrate over every compatible deal and every action with its policy probability.

- **Edge** is Riffle’s average chip EV across the two seats minus half the starting pot. Positive favors Riffle.
- **Gap** is exploitability, the average amount a best response can gain relative to self-play. Lower is better. The best responder knows a strategy without seeing the other player's cards.
- Both are in **basis points of starting pot**. One bp is 0.01 chips in a 100-chip pot. Every board gets the same weight regardless of how many hands are in its ranges.

The exploratory panel uses seed 527071 and eight boards per range and betting template. It contains 1,660,641 compatible private deals. The peer runs single-worker discounted CFR. Riffle runs its WebAssembly backend with adaptive averaging. All policies use the same iteration limit. This study measures the resulting decisions. Timings are covered in the [other benchmark](competition.md).

| Iterations | Riffle gap | Peer | Peer gap | Riffle lower gap | Riffle edge | Positive edge |
| ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 125 | 7.9971 | f32 | 9.7987 | 27/32 | +0.26162 | 21/32 |
| 125 | 7.9971 | f64 | 9.6033 | 27/32 | +0.14434 | 21/32 |
| 500 | 0.7742 | f32 | 1.1642 | 27/32 | −0.06378 | 10/32 |
| 500 | 0.7742 | f64 | 1.1647 | 29/32 | −0.06538 | 10/32 |

## Diagnosis

1. **Wide ranges were the clearest weakness.** At 500 iterations Riffle had the lower gap on all eight wide boards but lost all eight direct matches against f64. Its average edge was −0.1490 bp. In contrast, in the shortest-stack template without raises, it won seven of eight.
2. **Earlier decisions mattered.** On a separate prior weak case, 8♠ 3♥ 2♥ 7♠ 2♠, Riffle's −0.2744 bp at 500 iterations included −0.0950 bp when facing a 30-chip opening bet, −0.0534 when facing 60, and −0.0483 when acting after a check. To attribute the edge, start from peer self-play and replace each seat’s policy from the root down. Each decision uses Riffle for its own earlier actions and the peer for all later actions. The changes sum to the paired edge. Interactions can be attributed differently under other orders.
3. **The returned average contributed to the deficit.** We reproduced every action probability of the adaptive policy from a separate training loop. On the same regret trajectory we changed only how iterations count toward the exported policy. More emphasis on late iterations improved the direct matchup but increased exposure to a perfect response. Removing the weight for the player’s own probability of reaching a decision barely changed the direct edge and hurt the gap.
4. **More computation helped on the prior weak case.** From 500 to 2,000 iterations, the deficit shrank from 0.2744 to 0.0196 bp. Riffle’s gap fell from 1.4447 to 0.1422 bp. The peer still had a smaller gap at 0.1292 bp. At 500 iterations cubic weighting cut Riffle’s gap to 1.4035 bp, slightly better than the peer’s 1.4091, while still trailing head to head.

| Output weighting on the 32 exploratory boards | Gap | Edge vs f64 | Positive edge |
| --- | ---: | ---: | ---: |
| Own reach × t² | 0.7886 | −0.08766 | 4/32 |
| Own reach × t³ | 0.7761 | −0.00590 | 17/32 |
| Own reach × t⁵ | 0.8930 | +0.04132 | 29/32 |
| t² alone | 1.3588 | −0.08522 | 5/32 |
| t³ alone | 1.0656 | −0.00527 | 17/32 |
| t⁵ alone | 1.0060 | +0.04138 | 29/32 |
| Adaptive with a 0.25 bp budget | 0.8233 | −0.00266 | 21/32 |

Here t is the iteration number. The adaptive solver chooses between the quadratic and quintic averages separately for each seat by comparing their worst-case EV. With a positive budget it can accept a specified reduction in that floor to prefer the more recent average. On the exploratory panel the budget gave a positive edge on most boards, but a handful of losses outweighed those gains.

## Fresh validation after diagnosis

We fixed a 0.25 bp budget per seat before running seed 311857, four more boards per template, 830,267 compatible private deals. At 500 iterations the peer’s mean gap was 1.0678 bp in f32 and 1.0800 in f64.

| Riffle output | Gap | Edge vs f32 | Edge vs f64 | Positive vs f64 |
| --- | ---: | ---: | ---: | ---: |
| Adaptive, zero budget | 0.7311 | −0.01176 | −0.01333 | 7/16 |
| Cubic | 0.7486 | +0.01201 | +0.01047 | 11/16 |
| Adaptive, 0.25 bp budget | 0.7751 | +0.02701 | +0.02555 | 11/16 |
| Recent | 0.9058 | +0.05291 | +0.05141 | 15/16 |

The budget improved the direct f64 matchup on 11 boards and kept the same strategy on five. The largest increase in average exploitability was 0.1266 bp or less. For conservative analysis keep adaptive averaging at zero budget. To measure the tradeoff, try the following alternatives on the same numeric river spot.

```js
import { solveRiverAuto } from '@riffle/engine';

const robust = solveRiverAuto(spot, 500, { averaging: 'adaptive' });
const capped = solveRiverAuto(spot, 500, {
  averaging: 'adaptive',
  recencyBudget: spot.pot * 0.25 / 10000,
});
const cubic = solveRiverAuto(spot, 500, { averaging: 'cubic' });
const recent = solveRiverAuto(spot, 500, { averaging: 'recent' });
console.table([robust, capped, cubic, recent].map(x => ({
  gap: x.exploitability, oopFloor: x.floorEV[0], ipFloor: x.floorEV[1],
})));
```

The cap compares policies at the same iteration count. A different stopping point can also change the training trajectory returned. All four templates reuse the earlier range and bet structures. Even 15 positive results out of 16 are weak evidence about a different opponent or game. The mean recent edge of 0.05141 bp is only 0.000514 chips per 100-chip pot.

## Reproduce

Use Node 24.24 or newer, install project dependencies, then run these commands at the repository root.

```sh
npm install --no-save --package-lock=false --ignore-scripts poker-flopsolve@0.5.0
node --import tsx scripts/river-study.mjs > replay.ndjson
node scripts/river-study-report.mjs replay.ndjson
```

The [recorded output](river-study.ndjson) includes settings, seat EVs, intermediate checkpoints, all six weighting variants, the budget run and the per-decision breakdown against f64. Run the report command without arguments to summarize those records. The harness verifies matching game trees, card mappings, weights, chip payouts and both engines’ self-play metrics. At 500 iterations it also checks a cross-engine profile by enumerating private pairs independently and verifies every exported strategy row for adaptive, cubic, recent and budgeted averaging against the reference loop. Small floating-point differences can affect later actions on other systems.
