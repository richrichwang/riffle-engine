# Turn and flop tests against GTO Lab

Riffle faced two implementations from the [same GTO Lab commit](https://github.com/alfredzimmer/gto-lab/tree/1a5b8bc75efbc004779bc3af0e44186a972b4d79). We used the single-worker Rust WebAssembly app to measure speed and worst-case exposure. We used the NumPy reference implementation on two other games to export complete strategies and play both seats against them.

**Riffle finished with smaller gaps on both clocked Rust comparisons.** At equal steps, Riffle had the smaller gap on the flop and Lab had it on the turn. Against NumPy, Riffle had the lower gap in all four comparisons. It won both clocked matchups but split the fixed-step matchups.

Each game starts from a 256-chip pot. A **gap** is two-player exploitability in chips, averaged over the two seats. Lower is better. An **edge** is Riffle’s expected chip advantage against one particular exported opponent after taking both seats, with position-specific ranges kept in place. Positive favors Riffle. These are complete-deal expectations. No empirical win rate or statistical confidence across future boards can be inferred from one turn and one flop per backend.

[Measured records](wide15lab.ndjson) · [Ranges and bet sizes](../../scripts/wide15lab-fixtures.mjs) · [Validation code](../../scripts/wide15lab-audit.mjs)

## Rust WebAssembly

The [official Rust API](https://github.com/alfredzimmer/gto-lab/blob/1a5b8bc75efbc004779bc3af0e44186a972b4d79/solver/postflop-rs/src/api.rs) computes both best responses and self-play EV for the whole game but exports strategies only at decisions on the starting street. We compared gaps and clocks using the unmodified single-threaded app binary. This prevented a complete head-to-head evaluation against this build. The multithreaded app and native CLI are separate targets.

| Fixture | Budget | Steps Riffle / Lab | Gap Riffle / Lab | Seconds Riffle / Lab |
|---|---|---:|---:|---:|
| `Jc 7c 2d Ts` | 56 steps | 56 / 56 | 8.5452 / 7.5691 | 33.47 / 53.75 |
| `Jc 7c 2d Ts` | 30 s | 51 / 31 | 10.3731 / 21.8229 | 30.08 / 30.95 |
| `As 9s 6s` | 32 steps | 32 / 32 | 14.9769 / 21.6826 | 18.87 / 36.86 |
| `As 9s 6s` | 45 s | 89 / 40 | 3.0894 / 12.8447 | 45.18 / 46.08 |

The 56-step turn loss came from both seats. Against a perfect response Riffle retained 0.586 fewer chips out of position and 1.367 fewer in position. Faster traversal helped at the 30-second deadline, when Riffle got 20 extra steps. These tests cannot isolate a specific action or update rule responsible for the fixed-step loss.

- **J♣ 7♣ 2♦ T♠.** The turn game has 2,048 chips behind, 344 and 305 private holdings, 93,323 compatible deals and 44,004 public decisions. The turn offers a quarter-pot bet or a shove. Facing a quarter-pot opening, 15 raise choices are available. The river has up to 11 opening sizes and a shove response.
- **A♠ 9♠ 6♠.** The flop game has 768 chips behind with narrower ranges of 49 and 52 holdings, yielding 2,025 compatible deals. There are 900,544 physical public decisions, 6,734 chance nodes and 1,503,928 terminal nodes. Five flop sizes, three turn sizes and two river sizes are available before stack caps. Raises shove on the flop and turn. River raises can be 50%, 75% or 100% of the pot after matching. Exact suit symmetry reduces 2,352 ordered runouts to 675 representatives and the Rust tree to 259,696 decision nodes. Neither player sampled cards.

The WebAssembly API specifies raise-to multiples of the last wager. For streets offering one non-shove opening of size b pots, a Riffle raise fraction f corresponds to a Lab multiple of 1 + f × (1/b + 2). Both builders cap at the stack. Sizes of 64 pots or 1,024 times a wager represent shoves whenever they occur in these fixtures. All targeted chip amounts are integral. We checked the parsed hand combinations, every starting-street decision, the number of chance, decision and terminal nodes after symmetry, and the Rust storage size implied by the independent Riffle tree. Two separate one-step controls with uniform play on every street agreed within 0.00001 chips on EV and both best-response floors. This tests the joint effect of menu sizing, blockers, reach, payoff and runout probabilities. It cannot establish exact equality of every hidden later-street policy.

## NumPy reference

The [reference solver](https://github.com/alfredzimmer/gto-lab/blob/1a5b8bc75efbc004779bc3af0e44186a972b4d79/solver/poker_solver/postflop/solver.py) exposes every action probability. We supplied size objects to its existing tree builder to express raises as fractions of the pot after calling. The training and evaluation code was unmodified. We exported both players’ full strategy at all physical chance children, including lines with zero reach. For each output we matched every expanded betting subtree and terminal payoff, ranges and weights, then replayed the strategy with Riffle’s TypeScript traversal. NumPy self-play EV, both best-response floors and gap must agree within 0.0000001 chips. Finally we ran both seat assignments against Riffle's frozen policy and checked the results against both players' worst-case floors.

| Fixture | Budget | Steps Riffle / Lab | Gap Riffle / Lab | Seconds Riffle / Lab | Riffle edge |
|---|---|---:|---:|---:|---:|
| `Qh 7h 4s 9s` | 56 steps | 56 / 56 | 6.8947 / 8.6319 | 10.41 / 494.09 | +0.04018 |
| `Qh 7h 4s 9s` | 30 s | 126 / 4 | 1.4438 / 386.7661 | 30.05 / 32.61 | +27.06223 |
| `Kd 9d 5c` | 32 steps | 32 / 32 | 1.0823 / 1.3318 | 7.79 / 525.55 | -0.04236 |
| `Kd 9d 5c` | 45 s | 173 / 3 | 0.0363 / 35.2556 | 45.24 / 52.66 | +7.10264 |

- **Q♥ 7♥ 4♠ 9♠.** The turn starts with 1,536 chips behind. Both streets have 25%, 50%, 75%, 100% and 150% openings, with up to two raises chosen from 50% and 100% of pot after matching. This gives 38,080 decisions across physical cards.
- **K♦ 9♦ 5♣.** The flop starts with 256 chips behind. Each street offers a half-pot bet and a pot-sized bet, with one half-pot raise capped to a shove. This smaller menu keeps full NumPy training practical. The 57,240 decisions still span every ordered runout. The two NumPy cases use the same mixed-frequency three-bet range template. Card removal leaves 175 / 174 holdings and 26,350 compatible deals on the turn and 176 / 179 holdings and 27,403 deals on the flop.

### Why the lower-gap flop strategy lost head-to-head

On K♦ 9♦ 5♣, Riffle lost 0.04236 chips per hand to NumPy at 32 steps. Its worst-case exposure was lower. But NumPy gained more from Riffle’s specific mistakes in this pairing, particularly on the flop. Against NumPy, Riffle received 0.02484 fewer chips out of position and 0.05989 fewer in position than it did in self-play.

We kept Riffle fixed and varied which strategy the opponent used on each street. All eight combinations were evaluated over the full game in both seats. Switching just the opponent’s flop strategy from Riffle to Lab cost Riffle 0.05059 chips when it faced Riffle play on the later streets. The flop switch hurt in all four combinations of turn and river strategies.

| Change in Riffle edge | Chips per hand |
|---|---:|
| Switch opponent’s flop to Lab | −0.065415 |
| Switch opponent’s turn to Lab | +0.003274 |
| Switch opponent’s river to Lab | +0.019779 |
| All streets together | −0.042361 |

Each row averages the marginal change over all six orders of substituting streets, a Shapley attribution. A switch can change hand ranges that reach later streets. The table attributes that interaction to the policies involved. It does not identify a particular training update as the cause. Values are rounded independently.

The diagnostic replay used a separate deterministic 32-step Riffle run and the original NumPy policy. Riffle’s EV, both floors and the direct matchup reproduced exactly. The table of clocks above retains the original benchmark run. In the data, the three bits of each index into `validation.attribution.hybrids` select Lab play on the flop, turn and river respectively, starting with the least significant bit.

## Timing and interpretation

One step consists of both players’ training updates. Riffle used the default predictive schedule for each street, with a balanced initial strategy on the turn and a uniform one on the flop. The uniform turn control overrides the opening for validation only. The clocks include range parsing, setup and training. We exclude imports, process startup, final EV and best responses, policy inspection, file I/O and cross-play. GTO Lab WebAssembly is instantiated before its clock, and each engine builds its game after its own clock starts. For a soft wall-clock target, finish the first full iteration that reaches or crosses the deadline. The table gives actual times. The NumPy timed and fixed results are snapshots of one uninterrupted training trajectory per board, with scoring and export time excluded. Riffle and Lab WebAssembly each use fresh processes for each solve. The runs used one CPU per process on an AMD EPYC 9V74, with other work on the same host. Node was 24.24.0, Python was 3.12.16 and NumPy was 2.3.5.

These clocks show one trial per configuration. NumPy completed four steps on the turn and three on the flop under the time limits. The turn hit its averaging reset at step four, leaving a particularly vulnerable policy. The 45-second flop limit overshot by 7.66 seconds because the last step had to finish. Lab received the extra time. Its reference results should not be used to infer the speed of the Rust app. Rust flop CPU use was 39.26 seconds over 46.08 wall seconds in its timed run. Shared-host scheduling, warm-up and whole-step overshoot matter. The file records individual times. These comparisons apply only to the selected games.

## Reproduce

Run in a disposable Linux checkout. Use Node 24 and install dependencies with `npm ci`. Install NumPy 2.3.5 in Python 3.12. Use a permitted CPU in place of 0. Review external code before running it. The adapter verifies four Python source files and the official single-threaded wrapper and binary against pinned SHA-256 digests. All third-party files and large policy snapshots stay outside this repository.

```sh
git clone https://github.com/alfredzimmer/gto-lab.git ../gto-lab
git -C ../gto-lab checkout 1a5b8bc75efbc004779bc3af0e44186a972b4d79
export PYTHONPATH="$PWD/../gto-lab/solver"
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
cache=$(mktemp -d)
cp ../gto-lab/src/lib/gto/wasm/postflop_rs.js "$cache/postflop_rs.mjs"
cp ../gto-lab/public/wasm/postflop_rs_bg.wasm "$cache/"
for name in rust-turn rust-flop; do
  for mode in uniform fixed timed; do
    taskset -c 0 node --import tsx scripts/wide15labrust.mjs "$cache" "$name" "$mode" > "$cache/$name-$mode.json"
    taskset -c 0 node --import tsx scripts/wide15lab.mjs "$cache" "$name" "$mode" >> "$cache/results.ndjson"
  done
done
for name in turn flop; do
  node --import tsx scripts/wide15lab.mjs "$cache" "$name" input > "$cache/$name.json"
  if [ "$name" = turn ]; then steps=56; ms=30000; else steps=32; ms=45000; fi
  taskset -c 0 python3 scripts/wide15lab.py "$cache/$name" "$steps" "$ms" < "$cache/$name.json"
  for mode in fixed timed; do
    taskset -c 0 node --import tsx scripts/wide15lab.mjs "$cache" "$name" "$mode" >> "$cache/results.ndjson"
  done
done
cat "$cache/results.ndjson"
node --import tsx --test research/solver/wide15lab.test.ts
```

The final command checks the archived measurements. Reproduced clocks and the resulting step counts can differ.
