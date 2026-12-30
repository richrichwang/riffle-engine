# Multiway Hold’em preflop with a checkdown

This research module trains and evaluates policies for **two to nine players**. It models the preflop betting round with range weights, blockers, folds, calls, checks, multiple raise sizes, short all-ins, cumulative reopening and unequal-stack side pots. The survivors check to showdown on a uniformly dealt five-card board. This is a reduced game. Deep-stack opening charts can change substantially when postflop betting is allowed.

The [TypeScript API](index.ts) uses the existing Riffle range parser and invokes a standalone C++17 program. The [rules and dealer](game.hpp), [solver](solve.cpp) and [Riffle hand evaluator](../../competition/equity.cpp) require no third-party C++ libraries. Run from the source checkout with the Node dependencies installed. This experimental module is separate from the v2.0 release packages.

## Try it

From the repository root, with a C++17 compiler available under `c++` or `$CXX`.

```sh
node --import tsx --input-type=module <<'JS'
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreflop, solvePreflop } from './research/preflop22/index.ts';
const binary = buildPreflop(join(mkdtempSync(join(tmpdir(),'poker-')), 'run'));
const result = solvePreflop({
  stacks:[35,80,60],
  ranges:['random:30%,88+,ATs+','random','44+,A3s+,KTo+,76s:40%'],
  raisesTo:[5,13], maxRaises:2, includeAllIn:true,
  deals:1000000, responseDeals:100000, testDeals:50000,
  seed:221, histories:['','R5','R5/C'], quantize:true
}, binary);
console.log(result.seats);
for (const policy of result.policies)
  console.log(policy.history, policy.seat, policy.actions, policy.hands.AA);
JS
```

The seat order is SB, BB, UTG, …, BTN. Three-handed, seat 2 is the button. Heads-up, seat 0 is both small blind and button. Stacks include posted blinds, default 1/2 chips. Bet sizes are **total investments**, sorted, distinct and positive. Each qualifying size is a legal raise. With `includeAllIn` enabled a short all-in may fall below a full raise. Every raise, including a short one, consumes one unit of `maxRaises`. Action histories use F (fold), X (check), C (call or short all-in call) and R followed by chips. Folds are offered only facing a bet. There are no antes, straddles, fees, tournament pay jumps or postflop betting. Tied pots are split fractionally. Returned EV is net of all commitments, including blinds.

The default query exports the root policy. Pass `histories: ['*']` for all public decisions in small games or `histories: []` for metrics alone. Each entry lists actions and a probability vector per private bucket, plus the number of training traversals that updated it. Inspect visits before relying on any recommendation. Unvisited rows start uniform, and unreachable rows with zero average reach use the same fallback before optional rounding. A legal check may be the sole action. If every remaining seat is already all-in, no decision is returned.

## Sampling, training and audit

- Deal a concrete pair per player from the product of input combo weights, conditioned on all cards being distinct. A collision among weighted ranges rejects the whole tuple. Each full-deck, equal-weight range can be dealt last without affecting the weighted distribution because every valid partial deal leaves the same number of completions. This removes costly rejection on wide tables. With `directUniform: false` all ranges participate in rejection. The engine fails after 100,000 consecutive rejected tuples. A compatible but highly constrained request can hit this limit.
- Under `buckets: 'auto'` every seat gets the 169-class abstraction only if all ranges have complete, equally weighted suit variants within each included class. Asymmetry anywhere switches all seats to exact combos. Force `'combo'` to preserve suits. Class bucketing never removes card blockers from the deal. Explicit `'class'` rejects asymmetric input.
- Use external-sampling Monte Carlo CFR with regret matching and zero-clipped cumulative regrets. Each accepted deal has **one** traverser, rotating seats. Sample other players' actions and expand all actions of the traverser. Take full public-tree snapshots every `snapshotStride` deals (default roughly 64 snapshots) and on the final deal. Weight a snapshot by the iteration index times the interval since the previous snapshot, multiplied by each player's own realization reach. These snapshots approximate a linearly weighted average. They do not count as more self-play hands.
- When `quantize: true`, round the frozen strategy to 255 units per row by largest remainder. The resulting probabilities enter both evaluation and response fitting. `maxRoundingTV` measures the largest total-variation change in one row. Training still uses float regrets and double running sums. This option tests byte precision, without reducing the solver's training RAM or emitting a binary checkpoint.
- For each seat independently, fit a deviation on `responseDeals` additional deals (default zero disables it). Opponents play the frozen policy. Expand all own actions, aggregate sampled terminal payoffs into their last own action and propagate the maxima back up the own-action tree within each private bucket. This learns a best response to a **sample**, with no access to hidden cards during action choice. Hold out `testDeals` fresh deals and use the same public-node random draws for the original and deviating profiles. The measured gain is an out-of-sample diagnostic. Sampling can produce negative measured gains. Neither these values nor multiplayer CFR convergence certifies Nash equilibrium or bounds worst-case exploitability.
- To avoid accidental oversized jobs, there are at most eight explicit raises, eight raises per path, 250,000 public decision nodes, 500,000 terminals, eight million strategy slots and one million exported action probabilities. Limit the raise menu or use narrower ranges if the tree exceeds a bound. `buildPreflop` refuses to replace an existing executable. Run only trusted binaries.

## Measurements

The [benchmark](benchmark.ts) used one logical CPU of a shared AMD EPYC 9V74 host, GCC 14.2 and Node 24 on Linux. Each case is one timed run. Training time includes all snapshots and freezing. Total time includes process startup, fitting and held-out evaluation, excluding compilation. Peak memory is native process peak RSS through evaluation. See [raw runs](runs.ndjson) and [the checker](verify.py).

The three-seat cases repeat the same six million training deals to compare rounding. They use the weighted ranges shown in the inputs. Six seats used full ranges, two raise sizes plus jams and a two-raise cap. Nine seats used full ranges with jams as the only raise and a one-raise cap. The three, six and nine-seat tables used respectively one million, 500,000 and 100,000 response-fitting deals **per seat**, followed by 500,000, 400,000 and 100,000 held-out deals. All entries below are chips per deal with estimated Monte Carlo standard errors conditional on the trained policies. They exclude uncertainty from retraining.

| Seats | Training deals | Weight precision | Decisions | Infosets visited | Training s | Total s | Peak MiB |
|---|---:|---|---:|---:|---:|---:|---:|
| 3 | 6,000,000 | Float | 116 | 99.72% | 3.93 | 6.10 | 9.6 |
| 3 | 6,000,000 | 8-bit | 116 | 99.72% | 5.09 | 7.69 | 10.1 |
| 6 | 8,000,000 | 8-bit | 17,136 | 32.79% | 20.05 | 37.89 | 136.3 |
| 9 | 2,000,000 | 8-bit | 19,170 | 13.53% | 13.23 | 17.52 | 145.1 |

| Seats | Player | Frozen EV ± SE | Fitted unilateral gain ± SE |
|---|---|---:|---:|
| 3 (float) | SB | -0.106 ± 0.022 | +0.322 ± 0.017 |
| 3 (float) | BB | -0.758 ± 0.026 | +0.584 ± 0.019 |
| 3 (float) | BTN | +0.864 ± 0.023 | +0.123 ± 0.022 |
| 3 (8-bit) | SB | -0.108 ± 0.022 | +0.317 ± 0.017 |
| 3 (8-bit) | BB | -0.757 ± 0.026 | +0.593 ± 0.019 |
| 3 (8-bit) | BTN | +0.866 ± 0.023 | +0.101 ± 0.023 |
| 6 (8-bit) | SB | -1.130 ± 0.045 | +0.677 ± 0.043 |
| 6 (8-bit) | BB | -1.385 ± 0.030 | +0.310 ± 0.027 |
| 6 (8-bit) | UTG | +1.183 ± 0.045 | -1.205 ± 0.056 |
| 6 (8-bit) | UTG+1 | +0.912 ± 0.047 | -0.747 ± 0.054 |
| 6 (8-bit) | UTG+2 | +0.451 ± 0.039 | -0.217 ± 0.040 |
| 6 (8-bit) | BTN | -0.031 ± 0.050 | +0.461 ± 0.049 |
| 9 (8-bit) | SB | -0.849 ± 0.050 | +0.137 ± 0.047 |
| 9 (8-bit) | BB | -1.500 ± 0.054 | +0.024 ± 0.047 |
| 9 (8-bit) | UTG | +0.876 ± 0.063 | -1.901 ± 0.074 |
| 9 (8-bit) | UTG+1 | +0.877 ± 0.067 | -1.092 ± 0.069 |
| 9 (8-bit) | UTG+2 | +0.510 ± 0.068 | -0.446 ± 0.067 |
| 9 (8-bit) | UTG+3 | +0.270 ± 0.063 | +0.125 ± 0.060 |
| 9 (8-bit) | UTG+4 | +0.154 ± 0.070 | +0.389 ± 0.066 |
| 9 (8-bit) | UTG+5 | -0.114 ± 0.061 | +0.428 ± 0.059 |
| 9 (8-bit) | BTN | -0.224 ± 0.069 | +0.441 ± 0.067 |

### Interpretation

The frozen three-seat strategy still gives up measurable chips to deviations, particularly from the big blind. Quantization changed the measured blind EVs by under 0.003 chip each on this one sample. That small difference is insufficient to establish a 99% guarantee. On the six- and nine-handed games more than half the private decision rows received no updates, and some fitted responses did worse than the original policy. Increasing the deal budget and reducing unnecessary betting branches are priorities before treating these as usable charts.

The [earlier rejection-sampler runs](rejection.ndjson) used duplicate rejection for all seats, equivalent to setting `directUniform: false`. Rejection needed 28,157,256 proposals for eight million six-seat deals and 47,525,301 for two million nine-seat deals. The direct sampler required exactly eight million and two million proposals respectively. Its random streams change the realized deals. This comparison isolates avoided proposals, without identifying a precise wall-clock speedup. Do not add the repeated training counts as independent experience for a single policy.

## Verify and reproduce

Run the following from the repository root.

```sh
p=research/preflop22
work=$(mktemp -d)
c++ -std=c++17 -O2 "$p/test.cpp" competition/equity.cpp -o "$work/test"
"$work/test"
node --import tsx --test "$p/preflop.test.ts"
python3 "$p/verify.py"
node --import tsx "$p/benchmark.ts" > "$work/runs.ndjson"
node --import tsx "$p/benchmark.ts" --rejection > "$work/rejection.ndjson"
```

[Rule tests](test.cpp) compare 30,000 random traces with a chip-by-chip settlement oracle and check 90,000 weighted deals, including mixed full and restricted ranges. [API tests](preflop.test.ts) cover forced all-ins, known pure choices, reproducibility, quantization, legal menus, normalization, chip conservation and invalid inputs.

## Larger independent training runs

The [scale runner](scale.ts) reads the two larger table layouts from the original archive. It multiplies the training budget by five for six seats and ten for nine seats. Each configuration uses a fresh seed, which changes the deals in training, response fitting and evaluation. Strategies start from scratch. The wager menu, stacks, ranges, rounding and number of policy snapshots stay fixed. The sampling interval between snapshots therefore grows with the budget. The test keeps the response fit and evaluation populations unchanged so each resulting policy faces the same amount of search.

**Coverage** counts a row when the traverser's training pass has updated it at least once. A row identifies an acting player, a public action history and that player's private hand bucket. A single visit is a low bar. The count gives rare and common histories equal weight. A more concentrated opponent policy can even remove visits from many branches. Coverage alone says little about the fraction of actually played decisions served by well-trained rows.

**Unilateral gain** is the difference in held-out payoff when one player switches from the frozen strategy to its fitted response and the others keep their policies. A positive gain exposes a possible weakness. A negative gain can mean the response overfit its training deals. The differences between the two runs also reflect different seeds. These are two individual runs per game with no estimate of seed-to-seed training variance. The earlier timings and new timings came from different logical CPUs on a shared host.

[New records](scale.ndjson) · [Comparison checker](verify_scale.py)

```sh
p=research/preflop22
work=$(mktemp -d)
python3 "$p/verify_scale.py"
node --import tsx "$p/scale.ts" > "$work/scale.ndjson"
python3 "$p/verify_scale.py" "$work/scale.ndjson"
```

| Seats | Training deals | Visited private rows | Coverage | Training s | Total s | Peak MiB |
|---|---:|---:|---:|---:|---:|---:|
| 6 | 8,000,000 | 949,660 / 2,895,984 | 32.79% | 20.05 | 37.89 | 136.3 |
| 6 | 40,000,000 | 1,292,847 / 2,895,984 | 44.64% | 57.24 | 60.56 | 136.3 |
| 9 | 2,000,000 | 438,453 / 3,239,730 | 13.53% | 13.23 | 17.52 | 145.1 |
| 9 | 20,000,000 | 1,047,054 / 3,239,730 | 32.32% | 53.76 | 55.68 | 145.1 |

| Seats | Player | Larger run EV ± SE | Earlier gain ± SE | Larger run gain ± SE |
|---|---|---:|---:|---:|
| 6 | SB | -0.755 ± 0.032 | +0.677 ± 0.043 | +0.069 ± 0.030 |
| 6 | BB | -1.189 ± 0.022 | +0.310 ± 0.027 | +0.081 ± 0.020 |
| 6 | UTG | +0.691 ± 0.030 | -1.205 ± 0.056 | -1.574 ± 0.042 |
| 6 | UTG+1 | +0.557 ± 0.031 | -0.747 ± 0.054 | -1.123 ± 0.040 |
| 6 | UTG+2 | +0.478 ± 0.027 | -0.217 ± 0.040 | -0.575 ± 0.030 |
| 6 | BTN | +0.217 ± 0.034 | +0.461 ± 0.049 | -0.310 ± 0.035 |
| 9 | SB | -0.783 ± 0.044 | +0.137 ± 0.047 | -0.053 ± 0.038 |
| 9 | BB | -1.601 ± 0.049 | +0.024 ± 0.047 | -0.145 ± 0.037 |
| 9 | UTG | +0.595 ± 0.046 | -1.901 ± 0.074 | -1.880 ± 0.062 |
| 9 | UTG+1 | +0.601 ± 0.049 | -1.092 ± 0.069 | -1.602 ± 0.059 |
| 9 | UTG+2 | +0.523 ± 0.051 | -0.446 ± 0.067 | -1.118 ± 0.058 |
| 9 | UTG+3 | +0.372 ± 0.047 | +0.125 ± 0.060 | -0.692 ± 0.051 |
| 9 | UTG+4 | +0.161 ± 0.053 | +0.389 ± 0.066 | -0.470 ± 0.054 |
| 9 | UTG+5 | +0.181 ± 0.048 | +0.428 ± 0.059 | -0.321 ± 0.047 |
| 9 | BTN | -0.049 ± 0.055 | +0.441 ± 0.067 | -0.206 ± 0.052 |

The two larger runs used 60 million accepted training deals in total. Six seats reached 343,187 additional rows. The largest positive measured deviation dropped from 0.677 chip per deal in the small blind to 0.081 in the big blind. Both blind positions still showed positive gains in the larger run. Nine seats reached 608,601 additional rows. All nine fitted responses lost chips on the held-out deals. This leaves the true improvement uncertain because response fitting used just 100,000 deals per player. A player can always keep their original strategy, so a negative fitted gain is evidence of limitations in this search. Most private rows remained unvisited on both tables.

The extra training concerns these preflop abstractions only. It contributed no additional training deals to the separate 2026 competition player.
