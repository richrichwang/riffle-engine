# Wide turn solves and the v1.2 cross-play test

`solveWideTurn` solves a four-card turn and the entire river jointly. Each turn action uses one policy across the possible rivers. All 48 remaining public cards enter every pass. Each compatible pair of private hands leaves 44 legal rivers. This API keeps a separate policy for every betting history and private combination, including zero-reach rows needed to evaluate a different opponent.

## Run a solve

```js
import { solveWideTurn } from '@riffle/engine';
import example from '@riffle/engine/wide-turn-example.json' with { type: 'json' };

const game = solveWideTurn({ ...example, iterations: 1000, timeBudgetMs: 5000 });
console.log(game.iterations, game.ev, game.floorEV, game.exploitability);
console.log(game.inspect(['check', 'bet 50', 'raise to 200', 'call', '2c']).actions);
```

After installing the release package, use the same [small example](wide-turn-example.json) from the command line. The JSON result includes a root strategy and a `selected` decision at `line`.

```sh
npx riffle-engine --wide-turn --example > turn.json
npx riffle-engine --wide-turn turn.json --json > result.json
```

Use four distinct cards in `board`, weighted range strings in `oop` and `ip`, turn sizes at the top level and a separate `river` menu. The example uses reduced ranges for a quick start. `iterations` caps complete alternating updates. The optional `timeBudgetMs` includes setup, scoring and policy export. It is a soft target and always allows one full update. Review the returned gap and elapsed time before using a result. The [wide solver notes](wide.md) describe the shared backends, replay, inspection and memory limits. Turn solves always use the full deck. For conditional action EV, reach and river reports use the separate `solveTurn` API or `--turn`.

## Comparison design

The opponent was poker-flopsolve 0.5.0 with DCFR, f32 storage, one WASM worker and exact suit symmetry. Riffle also used WASM and exact symmetry. Each engine trained both seats independently. Neither engine observed its opponent during training.

Both seats could open for 25%, 50% or 100% of the street pot, then raise or reraise by 50% or 100% of the pot after calling. The same menu applied on both streets. The starting pot was 200 chips with 1,000 behind per player. For example, facing 50 into 200, a half-pot raise goes to 50 + (200 + 2 × 50) / 2 = 200. A further half-pot raise goes to 500. A cap of two raises after the opening bet maps to three aggressive actions in the peer. Sizes exceeding the effective stack collapse into a single all-in. No extra all-in option was added.

Every tree had 38 public decisions on the turn and 16,800 on the river. The [audit](../../scripts/turn12audit.mjs) checks every legal action and amount, acting seat, fold payoff, pot at chance, showdown payoff, starting hand weight and physical river. The weighted range strings are in the [raw records](turn12.ndjson). They model wide hold’em ranges and are illustrative. They were not estimated from hand histories.

| Turn | OOP / IP combos | Legal private deals | River representatives | Physical hand-action cells |
|---|---:|---:|---:|---:|
| Ks 9d 3c 2h | 289 / 256 | 65,709 | 48 | 11,837,945 |
| Jh 8h 5s 7s | 273 / 250 | 60,424 | 35 | 11,360,083 |

For each board, the control and the release configuration both play against the same deterministic 64-iteration opponent. The control runs the v1.1 wide flop schedule on the new turn kernel. There was no wide turn entry point in v1.1. The control uses fourth-power averaging, positive regret exponent 1.5 and negative regret retention 0.5. The release default on these trees uses fifth-power averaging, exponent 1.4 and retention 0.25. More weight goes to recent policies and old regrets decay sooner. The comparison tests the changes together.

The timed comparison uses 15 seconds per solver. A fresh Node 24.24.0 process ran each pair sequentially on one pinned AMD EPYC 9V74 CPU, alternating solver order across boards. Timings include setup, iterations, strategy access, EV and best-response scoring. Riffle exports physical hand-order tables while the peer serves indexed rows from its snapshot. Both stop at complete iterations using an estimate of the scoring work left. The post-solve audit is outside both clocks. These are single measurements on a shared host.

## Results

Cross-play scores every legal deal under the two strategies with seats reversed. The edge in chips is half the sum of Riffle’s two seat EVs minus half the starting pot. A positive number favors Riffle. Gap is exploitability, the average loss to best responses in the specified game. A smaller gap is safer. The peer’s separate, untrained WASM evaluator rechecked each strategy’s self-play EV, gap and both cross-play seat EVs against the original calculations to within 0.0001 chip. No sampled poker hands enter these results.

| Board | Budget and configuration | Passes Riffle / peer | Seconds Riffle / peer | Gap Riffle / peer | Riffle edge |
|---|---|---:|---:|---:|---:|
| Dry | 64, accelerated control | 64 / 64 | 10.68 / 12.89 | 3.807 / 4.905 | +0.23559 |
| Dry | 64, refined | 64 / 64 | 9.90 / 11.57 | 3.995 / 4.905 | +0.32540 |
| Connected | 64, accelerated control | 64 / 64 | 8.57 / 8.22 | 3.218 / 3.437 | +0.09392 |
| Connected | 64, refined | 64 / 64 | 7.34 / 7.58 | 3.033 / 3.437 | +0.37283 |
| Dry | 15 seconds, refined | 93 / 89 | 14.90 / 14.98 | 1.951 / 2.600 | +0.18475 |
| Connected | 15 seconds, refined | 137 / 136 | 15.07 / 14.92 | 1.145 / 0.858 | −0.16209 |

### What changed at 64 iterations

Refined improved the mean edge from +0.16476 to +0.34911 chips. The dry board shows why the best-response gap alone cannot select a head-to-head winner. The refined profile gave up another 0.188 chips to best responses while gaining 0.090 chips against this opponent. It remained less exploitable than the peer. The connected board improved on both metrics.

The audit holds Riffle’s seat fixed and replaces its self-play opponent one street at a time. Averaging both replacement orders shares the interaction between the two streets. A second decomposition groups Riffle’s private hands by their current made hand, subtracts self-play EV for the same combination and weights each difference by compatible opposing range mass. Each decomposition sums to the full edge. The numbers below are contributions in chips per dealt hand.

| Board | Schedule | Turn / river contribution | High card | One pair | Two pair | Trips | Straight |
|---|---|---:|---:|---:|---:|---:|---:|
| Dry | Accelerated | +0.175 / +0.061 | −0.153 | +0.324 | +0.019 | +0.045 | — |
| Dry | Refined | +0.201 / +0.125 | −0.205 | +0.365 | +0.032 | +0.133 | — |
| Connected | Accelerated | +0.036 / +0.057 | −0.007 | −0.101 | +0.055 | +0.103 | +0.043 |
| Connected | Refined | +0.202 / +0.171 | −0.314 | +0.102 | +0.154 | +0.309 | +0.122 |

On the connected turn, the largest gains came from trips (+0.205) and one pair (+0.203), while high-card hands gave back 0.307 chips. High card includes unpaired draws. These groups identify where the edge changed relative to self-play. Inferring the value of a specific bluff or a call would require controlling its continuation and opponent reach.

### Where the longer run lost

At 15 seconds the engines split the boards. The mean edge of +0.01133 chips is only 0.0057% of the pot. The slower clock in each pair exceeded the faster one by 0.54% on dry and 1.05% on connected. Two textures and one timing sample each are insufficient to establish a speed or strategy advantage.

On the connected board, Riffle completed one more iteration and scored a worse best-response gap. Replacing the opponent’s turn choices cost 0.120 chips and replacing its river choices cost another 0.042. Trips alone accounted for −0.128 chips relative to self-play. The high-card contribution recovered to +0.011. The pattern changed substantially as the strategies converged.

A follow-up on the losing board forced both engines to the peer’s 136 iterations. The loss persisted at matched counts. Switching only the Riffle schedule back to accelerated reversed it. This comparison was chosen after seeing the timed result and is separate from the two-board 64-pass test.

| Connected follow-up | Riffle gap | Peer gap | Riffle edge | Turn / river contribution | Trips contribution |
|---|---:|---:|---:|---:|---:|
| Refined, 136 passes | 1.16248 | 0.85842 | −0.17246 | −0.125 / −0.047 | −0.133 |
| Accelerated, 136 passes | 0.77536 | 0.85842 | +0.03078 | +0.014 / +0.017 | +0.074 |

The more aggressive schedule improved this spot at 64 iterations but worsened both metrics at 136. For longer solves, `averaging: 'accelerated'` remains available to compare the best-response gaps. This single follow-up cannot identify a universal point to switch schedules.

## Reproduce

From the source repository after installing the locked development dependencies, run the [harness](../../scripts/turn12bench.mjs) with Node 24. The first command runs the six primary pairs. The second replays the timed run at the recorded pass counts without relying on matching host speed. The next two reproduce the follow-up rows tagged `connected-136` in the raw file.

```sh
node --import tsx scripts/turn12bench.mjs > my-turn-results.ndjson
node --import tsx scripts/turn12bench.mjs connected replay clock
node --import tsx scripts/turn12bench.mjs connected iterations 136
node --import tsx scripts/turn12bench.mjs connected control 136
node --import tsx --test research/solver/turn12.test.ts
```

On Linux, prepend `taskset -c 3` if core 3 is available. Board keys are `dry` and `connected`. Use `control`, `iterations` or `clock` as the second argument to run a single pair. The optional third argument sets the iteration count or milliseconds. In `replay` mode it selects a recorded comparison.
