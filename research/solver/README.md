# Riffle engine

Riffle solves heads-up no-limit Hold’em from the flop, turn or river with explicit bet sizes. Call the package from an analysis script, export the results as JSON, or practice in an offline report.

- **[Arena](arena.md)** replays every legal private deal with seats swapped and compares the result with a perfect opponent’s best response. Plug in your own policy or compare the solved, pure and protected strategies.
- **[Bet menu](menu.md)** solves every subset of one player’s river opening sizes. Select a chip budget to find a small menu and check whether any smaller one could meet it.
- **[Off-tree](offTree.md)** adds an observed bet or raise only where it happened. Measure how much it costs to use the nearest preset response instead.
- **[Compress](compression.md)** finds the fewest consecutive groups of hands with a pure plan that keeps the desired EV against the solved river opponent. It also builds a mixed plan with a separately checked best-response floor.
- **[Opponent](opponent.md)** imports completed heads-up hand histories or action observations. Compare the original strategy with a full river counterstrategy and a guarded adjustment.
- **[Flop](flop.md)** solves three streets jointly. Follow any betting sequence through the legal turn and river cards. The sample uses four combinations per player to keep interactive solves short.
- **Turn map** solves both streets together. Pick a hand and a betting line to see the best action, solver frequencies and expected chips on each possible river. Learn one simple rule, see where it breaks and drill missed cards.
- **River Lab** isolates a single river decision. Find the smallest change in the opponent’s range that flips the best action. Compare your own agent’s policy with one that limits the cost of a wrong read.

## New in 3.0

- [Multiway Hold’em](../table23/README.md) is available as `@riffle/engine/table`. Build its single-worker executable once with a C++17 compiler. Train 2–9 seats from any street, with optional cash rake or preflop tournament payouts and bounties. Check coverage on held-out deals before using a policy. Sparse multiway results have no heads-up exploitability guarantee.
- [Parallel setup](parallel21.md) and an [optional damped forecast](accuracy21.md) extend the native heads-up solver. The native batch and wide APIs accept up to 256 workers. [Scaling data](native-scale22.ndjson) cover the tested thread counts.
- The [source ZIP](../../README.md) includes the competition agent, serving policies and benchmarks. Download the [optional training checkpoints](https://github.com/richrichwang/riffle-engine/releases/tag/v3.0.0) separately. The standalone Node package runs locally without model downloads.

## New in 2.0

- [Native C++ changes and migration](native20.md) cover the compact default, the full-precision option, the new wide-turn discount and how to configure dedicated workers.
- [Six new games against weston/OpenSolver](blind20.md) and [six more against poker-flopsolve](menu20.md) separate fixed work from equal time. See the [scaling repeats](scaling20.md) before choosing a thread count.
- [Shark 2.0](peer20.md) and [kfg021](kfg20.md) add two independent C++ comparisons. The [memory and threading diagnosis](diagnosis20.md) explains why the 1.9 engine lagged.

## New in 1.9

- [Native flop and turn](native19.md) adds `solveWideNative` from `@riffle/engine/native`. Build once on the target CPU. Supply a menu per street or cumulative betting lines and request private-hand policies along specific paths.
- [WebAssembly memory](memory19.md) covers reusable showdown buffers and [cold river solves](cold19.md) cover the fused SIMD update.
- [OpenSolver profiling](open19.md) and [independent cross-play](cross19.md) separate convergence, throughput and head-to-head EV.

## Introduced in 1.8

- [Packed prediction](stable18.md) now applies to multi-action flops and turns with at least five raise sizes and raising enabled. Other multi-action turns keep compact averaging. Both modes select smaller river sums on large short jobs. Set `smallSums: false` for 32-bit sums. The [wide API](wide.md) documents the thresholds.
- [Cold river solves](fresh18.md) can start a new native process per request with `solveFreshRiverNative` from `@riffle/engine/native`. Rebuild the executable on the target CPU. The native path runs the requested iteration count even if it exceeds 50 ms.
- [Independent comparisons](external18.md) cover GTO Lab and OpenSolver. The [direct match report](stable18.md) compares fixed work and elapsed budgets against poker-flopsolve 0.5.0.

## Introduced in 1.7

- For a [new river strategy](fresh17.md), call `solveFreshRiver(game, {timeBudgetMs: 50})`. Read the returned strategy, iteration count, gap and overrun. For repeated fresh training on the same game, `prepareFreshRiver(game)` reuses the layout and resets the training data. Both APIs require WebAssembly SIMD.
- [Packed prediction](stable17.md) starts multi-action flops by splitting mass between checking and betting. Pass `openingPrior: 'uniform'` for the previous prior. Turns keep compact training.
- [Wide solver memory](memory17.md) now accounts for interchangeable private hands on the river. Access the policy directly, or call `result.releaseWorkspace()` to detach the strategy when holding many solutions. For smaller full WASM solves, set `smallSums: true` to round river strategy sums to 16 bits.

## Introduced in 1.6

- [Wide turns and flops](stable16.md) use two training vectors by default on full multi-size and raise trees. Turns use `compact` and flops use `packedPredictive`. The latter rounds regrets and forecasts to 16 bits each. Use `averaging: 'predictive'` for a separate full-precision forecast vector.
- [River clocks](clock16.md) support `timeBudgetMs` and `minIterations`. Import `prepareRiverDeadline` from `@riffle/engine/deadline` in Node. [Prepared sessions](deadline16.md) offer synchronous `serve(50)` with background refresh and asynchronous `solve(50)` for a fresh attempt.

- [External comparisons](external16.md) include two published commercial examples. Import `compareExternal` from `@riffle/engine/compare` to replay a complete policy in a matching game.
- [Public MIT opponent](coverage16.md) records how often a 2026 entrant could use its saved strategy before and after a lookup correction.

## Introduced in 1.5

- [Predictive wide solves](wide15.md) carry the river forecast to full turns and flops with multiple sizes or raises. For the previous schedule specify `averaging: 'refined'`. The [GTO Lab comparison](wide15lab.md) covers its Rust and NumPy engines.
- [Small river games](small15.md) keep two averages along one training trajectory and select the safer candidate separately for each player. Rebuild optional native binaries.
- [2026 Pokerbots tests](modern15.md) include public competition entries and a separate turn strategy grouping study.

## Introduced in 1.4

- [Predictive river updates](river14.md) run on TypeScript, WebAssembly and optional native C++. Rebuild the native binary for the new mode. The extra forecast vector adds one 64-bit number per hand and action, before padding.
- [Historical Pokerbots matches](../../competition/winners/README.md) use the published policies of three opponents. The replay tools live in the source repository.

## Introduced in 1.3

- [River strategy](river13.md) starts from blocker-adjusted equity and tests the full average policy from 64 iterations onward. Choose `averaging: 'stable'` in all three backends. Rebuild the native binary before using this mode.
- [Full turns](wide13.md) split opening probability across sizes on the first street. For a v1.2 replay set `openingPrior: 'uniform'`. The balanced opening remains optional on flops.
- [Opponent adaptation](exploit13.md) trains a response to completed hands and checks its worst-case return for the chosen seat. Run `npx riffle-engine --exploit --example` for the input format.
- The [2026 competition player](../../competition/README.md) and [match results](pokerbots13.md) are available in the source repository. The player uses the competition's discard game.

## Introduced in 1.2

- [River training](refined.md) now discounts past regrets more quickly. For longer solves the engine saves the safest complete strategy seen at powers of two from iteration 1,024. Read `iterations` for actual work and `policyIteration` for the selected policy.
- [Wide turn](turn12.md) starts from four cards and considers all 48 possible public river cards. Use `solveWideTurn` or `--wide-turn`. A JSON example is exported as `@riffle/engine/wide-turn-example.json`.
- [Full flops](flop12.md) and turns with multiple opening sizes or raises now select refined averaging. Full one-size trees without raises and sampled flop defaults are unchanged. Compare [larger river trees](river12.md) at matched iterations and under a common time budget.

## Introduced in 1.1

- [Wide flop](wide.md) uses a SIMD WebAssembly kernel for full passes. Set `timeBudgetMs` for a soft time budget. Call `game.replay()` for a separate physical-board check.
- [River solving](river11.md) uses a fourth-power average for the high-level solver. Low-level defaults stay compatible. See the [timed flop results](flop11.md) and [river decision breakdown](river11.md#which-decisions-cost-ev).
- [Packed river strategies](packed.md) encode both seats and recheck their EV against the original policy and a fresh best response. The [MIT study](mit11.md) explains the design and its limits.

## Introduced in 1.0

- **[Playbook](playbook.md)** exports a compact strategy and rechecks both EV targets after reading it back. The optional Python optimizer can also establish minimum consecutive mixed group counts.
- **[Preflop](preflop.md)** solves all 169 classes in a heads-up jam/fold game. Compare fast neural estimates with the solver and compress decisions into short range charts.
- **[Wide flop](wide.md)** trains with hundreds of combinations, with exact final runout and best-response evaluation.
- **[Native](native.md)** processes independent river games on multiple cores in C++17. The optional Node subpath requires an explicit build.
- **[Tracking](opponent.md#rolling-history)** keeps a moving window of completed hands, with a restorable snapshot and a per-report best-response loss budget.

Use JSON commands with a file path or with `-` for standard input. Omitting the file runs the built-in example. The following modes print JSON directly. They are available through Node and the Python wheel.

```sh
npx riffle-engine --solve --example > spot.json
npx riffle-engine --solve spot.json
npx riffle-engine --playbook spot.json
npx riffle-engine --verify --example > audit.json
npx riffle-engine --verify audit.json
npx riffle-engine --chart
npx riffle-engine --preflop
npx riffle-engine --track
npx riffle-engine --wide
npx riffle-engine --wide-turn --example > turn-spot.json
npx riffle-engine --wide-turn turn-spot.json
```

`--solve` and `solveConfig` use tapered averaging by default. Pass `averaging: 'predictive'` for v1.4, `averaging: 'stable'` for v1.3, `averaging: 'refined'` for v1.2 or `averaging: 'accelerated'` for the v1.1 update. Supplying a recency budget without a mode selects adaptive. The command accepts explicit `averaging` settings and returns all action rows indexed by seat range. The low-level `solveRiver` and `solveRiverAuto` keep their standard averaging default. An experimental `averaging: 'balanced'` sets the positive regret exponent to 1.35 and uses fifth-power averaging. It can converge poorly on some boards. Another experiment, `solveRiverEnsemble(spot, totalIterations)`, splits a fixed budget in half and takes the better floor per seat. It performed worse than one uninterrupted solve at the same total update count. To try it with `--solve`, set `ensemble` to true and omit all stopping and averaging settings except iterations. See the [measurements](https://github.com/richrichwang/riffle-engine/blob/v1.0.0/BENCHMARKS.md). Neither experiment changes the default.

For a separate offline comparison set `portfolio: true` on a river solve and supply only the iteration budget. This spends the specified iterations **twice**, once on each of the v1.2 and v1.3 strategies. The output reports total iterations and the seat weights that protected the most EV on a five-point grid. A single longer solve worked better at the same total work on the [18-board test](river13.md).

## Try it

Use Node.js 24.2 or newer. The local package contains the ESM entry point, TypeScript declarations, a CLI and the offline viewer. It has no runtime package dependencies. To install a downloaded tarball in a new project, run these commands from the folder containing it.

```sh
npm install --offline ./riffle-engine-3.0.0.tgz
npx --offline riffle-engine --solve --json > solution.json
npx riffle-engine --arena --html arena.html
npx riffle-engine --menu --json > sizes-report.json
npx riffle-engine --sizing --json > bet-report.json
npx riffle-engine --compress --html riffle.html
npx riffle-engine --flop --json > flop.json
npx riffle-engine --opponent --json > opponent.json
npx riffle-engine --turn --html turn.html
npx riffle-engine --turn --example > turn.json
npx riffle-engine --turn turn.json --json > rivers.json
npx riffle-engine --html queens.html
npx riffle-engine --example > spot.json
npx riffle-engine spot.json --json > analysis.json
```

Open `arena.html` to test the sample strategies. Select any matchup, then **Explore groups** to see the actual strategy. In **Bet menu**, change the loss budget to reuse the completed solves instantly. Select a removed bet to load the same spot into **Off-tree**. Edit the wager and solve again. The viewer runs offline.

Open `riffle.html` for the full offline viewer. Choose **Fewest groups** to compare the two-group strategy with the seven-group **Protected mix**. The first clears 99% of starting EV against the solver and performs poorly against a perfect response. The second clears 99% of both the original EV and the original best-response floor. For each tab the CLI accepts `--example`, a custom JSON input path and either `--html file.html` or `--json`. The tabs use independent examples. An opponent HTML generated from your own data embeds that history. Keep it private.

Open `turn.html` to start with the map. Click a card to see the action values. Select **Quiz me** to practice without seeing them. **Turn action** changes the betting path. The first path change solves the tree locally and subsequent changes reuse that tree. Switching tabs preserves the spot in each.

Open `queens.html` to start with River Lab. Choose a hero hand, drag the slider and compare policies. **Edit spot** runs a fresh solve in a browser worker. **Export JSON** saves the situation, current hand, slider setting, values and policies. The `config` field of the export is the input for another CLI run. Existing HTML files are protected from overwrite.

From the Riffle repository, run `npm ci` once, then use these scripts.

```sh
npm run solver:arena
npm run solver:menu
npm run solver:sizing
npm run solver:compress
npm run solver:opponent
npm run solver:flop
npm run solver:turn -- --html turn.html
npm run solver:lab -- --html queens.html
npm run solver:pack             # creates build/riffle-engine-3.0.0.tgz
npm run test:package            # installs and exercises the package offline
npm run solver:test
npm run solver -- 500           # original text report, fixed iteration budget
```

## Learn a river rule

The example deals T♥ 9♥ on J♥ 8♥ 5♠ 2♣. The out-of-position player bets 50 into 100 and gets called. With 150 behind and 200 in the middle, the best single action across all reachable rivers is to check. The best rule among the tested conditions bets 100 if the river pairs the board and checks otherwise.

| Plan                          | Mean chips below the best action on each card |
| ----------------------------- | --------------------------------------------: |
| Always check                  |                                          2.13 |
| Use the rule                  |                                          1.30 |
| Also bet 100 on 3♠, 3♦ and 3♣ |                                          0.79 |

These shortfalls use the sample solve at its stopping point of 275 iterations. Each later decision follows its solved strategy. A different opponent response, a larger action menu or a different solve tolerance can change the result. The rule teaches a single decision. Its loss does not bound exploitability if used as a replacement strategy.

```js
import { solveTurnConfig, turnReport, cardName, createDrill } from '@riffle/engine';
import demo from '@riffle/engine/turn-example.json' with { type: 'json' };

const game = solveTurnConfig(demo);
console.log(game.ev, game.exploitability, game.playableLines);
console.log(game.inspect().actions);
console.log(game.inspect([...demo.line, '3s']).actions);

const map = turnReport(demo, game);
const focus = map.hands[map.initial];
const { rule, exceptions } = map.shortcut;
console.log(rule.condition, map.actions[rule.yes], map.actions[rule.no], rule.loss);
console.table(exceptions.slice(0, 3));

const drill = createDrill(focus.cases);
console.log('River', cardName(drill.next().card));
console.log(drill.grade(0)); // the index of the chosen action in map.actions
```

- `solveTurn(spot, iterations, options)` accepts numeric hands and a four-card board. The top-level betting menu is for the turn. The `river` menu uses the pot at the start of each river. The engine solves all turn actions before any river is visible to the acting player. Each legal pair of hole-card combinations leaves exactly 44 possible rivers.
- `game.runouts(line, seat, hand)` reports conditional probabilities and values at the start of the river. Omit seat and hand for the entire range. `game.lines` includes all-ins. `game.playableLines` lists paths with chips left for another decision. Use `inspect` with exact action labels and a card name to explore a path.
- `runTurnLab(config)` solves and produces a map in one call. To reuse the solution, call `turnReport(config, game)` and change only `hero`, `line` and `riverLine`. The last field describes earlier actions on the river, for example `["check"]` to inspect IP after OOP checks. Choose a hero hand for the player acting at that decision, or omit it. The map conditions each probability on that hand and the entire action path, including any river actions.
- `simplifyRivers(board, hand, cases)` searches single conditions on board pairs, hole-card pairs, made hands, suits, ranks and rank thresholds. It maximizes probability-weighted chips over the supplied actions. Each exception’s `loss` is in chips on that card and its `cost` multiplies that by the card probability. Summing all costs gives the rule loss. Action references are zero-based indices.
- `createDrill` shuffles the cards, retries misses after intervening decisions when possible and prioritizes expensive misses by expected cost. The viewer counts answers within 0.01 chips as correct. The score describes practice and oversamples mistakes. Each session stays in memory.
- The turn engine uses discounted CFR with a cubic strategy average. It limits the expanded tree to 40,000 decision nodes and 8 million action-by-hand entries, with an additional limit on the size of each street’s menu. Reduce bet sizes, raise depth or range width if a tree is too large. The example omits raises for a short interactive solve. Both streets support raises via the JSON menus.

## Test a river policy

Save the following as `check.mjs` in the consumer project and run `node check.mjs`.

```js
import { runLab, atShare, regions, robustPolicy, scorePolicy } from '@riffle/engine';
import config from '@riffle/engine/example.json' with { type: 'json' };

const result = runLab(config);
const hand = result.probes[result.initial];
console.log(hand.actions, regions(hand));
console.log(atShare(hand, 0.4));

// Supply your agent's probabilities in hand.actions order.
const agent = scorePolicy(hand, [0.2, 0.8, 0], config.interval);
const baseline = scorePolicy(hand, hand.strategy, config.interval);
const robust = robustPolicy(hand, config.interval);
console.table({ agent, baseline, robust });
```

For Q♠ Q♥ on K♠ 7♥ 7♦ 4♣ 2♠ facing 100 into 100, the example probes the share of 99, TT, JJ, QJs, JTs and T9s. That group makes up about 32.85% of the opponent's betting range after blockers. Calling overtakes folding near 33.33%. In the test interval of 25–45%, a mix of roughly 42% folds and 58% calls reduces worst-case regret from 35.00 to 14.58 chips. It costs about 0.85 chips against the solver's original model. Those numbers apply to this single decision and the specified ranges.

## Solve your own game

```js
import { solveRiver, toSpot, probeRiver, handClass, cardName } from '@riffle/engine';
import config from '@riffle/engine/example.json' with { type: 'json' };

const result = solveRiver(toSpot(config), 2000, {
  averaging: 'adaptive',
  targetExploitability: 0.001, // chips per deal
  checkEvery: 25,
});
const pairs = new Set(['99', 'TT', 'JJ']);
const analysis = probeRiver(result, ['bet 100'], (h) => pairs.has(handClass(h.map(cardName))));
console.log(result.iterations, result.exploitability, analysis.probes.length);
```

- Set `oop` and `ip` to comma-separated ranges. OOP acts first. Use `AK` for suited and offsuit, `AQs+` for AQs and AKs, or `99+` for pairs. All three streets accept spans like `QQ-99`, exact combinations like `AsKh`, and weights like `A5s-A2s:25%` or `AKo:0.5`. Entries overwrite earlier weights for their combinations. A weight of zero removes a combination. `random` adds every legal hand. Board blockers always take precedence. Use unweighted entries for the River Lab group.
- The starting pot excludes river bets. Stack is the equal amount behind per player. Use whole chips. The two `betSizes` lists are pot fractions for OOP and IP. The editor uses the same opening sizes for both. A raise adds the chosen fraction of the pot after calling, rounded to chips, subject to the minimum legal raise and the effective stack. `maxRaises` excludes the opening bet.
- The action path uses exact labels such as `["check", "bet 100", "raise to 200"]`. Use `[]` to probe the root. Enter a hand that reaches the node or omit `hero` to select the first eligible hand.
- `group` selects opponent hand classes. The slider varies their **conditional share** after earlier actions and card removal. Within each group, relative combo weights and all later policies stay fixed. The share is a bluff frequency only if the group describes the bluffs. This analysis describes a single decision, with a separate conditional model per hero hand.
- `share` is the original conditional share. `lineProbability` is the probability of the prior actions given that hero hand. Unsupported combos are listed in `excluded`. Treat very rare lines with caution. The overall exploitability bound does not give an error bar for a particular hand.
- `atShare` returns EV in chips from the decision, with prior contributions sunk. `regions` finds leading action changes from line intersections. Near ties can depend on numerical precision. `scorePolicy` computes expected loss against the best action at the original share and the worst loss over your interval.

## How the engine works

The river tree uses discounted counterfactual regret minimization (DCFR). The standard mode retains the original squared averaging schedule. Adaptive mode tracks a second average that emphasizes recent iterations more strongly. At each checkpoint, it keeps the entire strategy for each seat that allows the other player the smaller best-response payoff. Each opponent's best response depends only on the policy it faces. This makes the selected combination at least as good on measured exploitability as either average from the same training path, up to floating-point error.

A requested target turns the iteration count into a ceiling. Always inspect the returned exploitability to see if the solve reached it. The value is the mean gain from unilateral best responses in the specified tree. More actions or earlier streets change the game.

The default River Lab and the compression and opponent reports choose [C++ compiled to SIMD WebAssembly](wasm.md) when supported. The headless `solveRiverAuto` function does the same. Use `solveRiver` for the TypeScript reference path or `solveRiverWasm` to require the native-source kernel. Full wide turns and flops can also use SIMD WebAssembly. All runs stay local.

For the read test, each action's EV is linear in the share because the two conditional distributions stay fixed. Regret is the largest difference between a competing action's EV and your policy's EV, so its maximum over an interval occurs at an endpoint. The attainable pairs of endpoint losses form a convex polygon. Checking pure actions and two-action mixes that equalize endpoint losses gives an exact minimax solution for this model.

The full repository includes a reproducible comparison in `scripts/compare-river.mjs`, test fixtures and an independent best-response calculation. See [the river benchmark](river-v2.md) and [turn results](benchmark.md#joint-turn-and-river-benchmarks) for measurements and scope.

## What other solvers do well

The [comparison and measurement notes](competition.md) cover public LinkedIn projects, MIT Pokerbots winners, established study tools and open-source engines. They include a new eight-board validation panel at fixed iterations and a common accuracy threshold. The [flop symmetry benchmark](symmetry.md) measures where sharing equivalent suit branches helps.

[GTO Wizard’s aggregate reports](https://help.gtowizard.com/aggregate-reports-guide/) make it easy to filter and compare probability-weighted patterns across boards. [PioSOLVER’s tools](https://site.piosolver.com/docs/feature_overview/) let players move between runouts and explore different actions. Those workflows informed Riffle’s card map. Riffle adds a chip estimate for replacing 46 individual decisions with a single rule and shows which exceptions to practice first.

The performance comparison uses the open package `poker-flopsolve@0.5.0`. On the eight river fixtures at 500 iterations, the embedded WebAssembly solver ran faster than both peer modes, with a median 1.45× speedup over f32 and 3.74× over f64. This sample reuses boards from earlier testing. See [measurements and scope](wasm.md) and [the two small three-street audits](flop.md#independent-comparison). Its f64 turn solver had a lower mean exploitability at 100 iterations. Riffle led on mean turn exploitability at 500 iterations on the same eight boards. The v1 study above tests new boards, wider weighted ranges and a near-time flop comparison. No comparison against commercial solver speed or accuracy was run.

Scope is two seats, postflop play, no rake and discrete bet sizes. Preflop, multiway games and continuous sizing are outside this engine. Flop and turn solves have explicit memory limits. Opponent adaptation and full-range compression currently apply to river trees.

## Research files in the repository

| File        | What it solves       | The one idea it adds                                                                                  |
| ----------- | -------------------- | ----------------------------------------------------------------------------------------------------- |
| `regret.ts` | nothing yet          | **Regret matching**: play each action in proportion to how much you wish you had played it            |
| `rps.ts`    | Rock-paper-scissors  | **Self-play**: two regret matchers against each other. Track the average strategy over repeated plays |
| `kuhn.ts`   | Kuhn poker (3 cards) | **CFR**: regret matching at every decision point of a game with hidden cards                          |
| `river.ts`  | A hold'em river spot | **Ranges as arrays**: the same CFR, with one entry per two-card hand                                  |

## How we know it is right

A solver that is wrong still prints tidy-looking numbers, so each step is checked against an
answer worked out independently.

| Check                 | Result required                                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| Rock-paper-scissors   | average strategies within 0.02 of one third each                                                           |
| Kuhn poker game value | within 0.002 of the published -1/18                                                                        |
| Kuhn poker structure  | K bets 3 times as often as J bluffs, Q calls 1/3, J bluffs 1/3 when checked to                             |
| Kuhn exploitability   | below 0.01 and falling. Computed by trying all 64 pure strategies                                          |
| Fast showdown         | identical to the slow pair-by-pair version on random ranges over all 1,081 hands                           |
| River toy game        | call frequency P/(P+B), bluff frequency vB/((1-v)(P+B)), value vP(P+2B)/(P+B), for three pot and bet sizes |
| River real spot       | exploitability below 0.3% of the pot, and the two EVs sum to the pot                                       |
