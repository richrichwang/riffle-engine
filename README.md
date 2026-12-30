# Riffle Engine 2.0.0

**Turn a heads-up Hold’em strategy into a smaller playbook and measure exactly what it costs in the game you solved.** Run everything offline from JavaScript, TypeScript, Python or the command line.

[Download the Node engine](https://raw.githubusercontent.com/richrichwang/riffle-engine/v2.0.0/downloads/riffle-engine-2.0.0.tgz) · [Python wheel](https://raw.githubusercontent.com/richrichwang/riffle-engine/v2.0.0/downloads/riffle_engine-2.0.0-py3-none-any.whl) · [Offline playbook viewer](https://github.com/richrichwang/riffle-engine/raw/refs/tags/v2.0.0/downloads/Riffle-Playbook.html) · [API guide](research/solver/README.md) · [Benchmarks](BENCHMARKS.md)

## What changed in 2.0

[Native flop and turn solving](research/solver/native20.md) now groups betting histories by public card and processes river showdowns together. Riffle cut peak memory on the original Q♠ 8♦ 7♠ game from about 132 MiB to **77.5 MiB** on one thread. [weston/OpenSolver](https://github.com/weston/OpenSolver) used 86.1 MiB on the same game.

On [six new trees](research/solver/blind20.md), Riffle finished more iterations on all six four-thread clocks. It had lower exploitability on five at equal steps and five at equal time. [Timing repeats](research/solver/scaling20.md) show a remaining difference between absolute speed and the benefit of extra cores. Against [poker-flopsolve](research/solver/menu20.md), Riffle recovered the previous turn loss and had lower gaps on five of six new games at equal steps and all six at equal time. [More results](BENCHMARKS.md) include Shark 2.0 and kfg021’s C++ engine.

**Upgrading from 1.9** requires rebuilding the optional native executable. `solveWideNative` uses compact storage by default. Select `storage: 'float32'` to keep all action vectors at full precision. Large raise menus on a turn also use a revised regret schedule. The Python wheel retains its WebAssembly backend.

## Results from 1.9

[Native flop and turn solving](research/solver/native19.md) runs a full tree in a local C++17 executable. Use regular bet menus or cumulative wager lines. Query the strategy for specific hands and physical runouts. Build on the target CPU from the Node package.

```js
import { buildNative, solveWideNative } from '@riffle/engine/native';
import turn from '@riffle/engine/wide-turn-example.json' with { type: 'json' };

const binary = buildNative('./riffle-solve');
const result = solveWideNative({ ...turn, inspect: [[], turn.line] }, { binary });
console.log(result.exploitability, result.policies[1].actions);
```

[Matched tests](BENCHMARKS.md) found a lower native gap on all three OpenSolver games at 60 steps. At 12 seconds the original flop was effectively tied. OpenSolver still completed more iterations on five of six four-thread clocks. Against poker-flopsolve, Riffle had lower exploitability on 27 of 28 fixed games and all 28 timed games. [Two new direct matches](research/solver/cross19.md) favored Riffle at both limits.

[WebAssembly](research/solver/memory19.md) used less peak memory than poker-flopsolve in all 30 short paired tests. The native solver can use substantially more memory. [Cold native river calls](research/solver/cold19.md) returned a complete strategy in under 50 ms on 216 of 216 small requests.

## Results from 1.8

[The new wide defaults](research/solver/stable18.md) reduced peak memory below poker-flopsolve 0.5.0 on eight of ten games, by 9.9% at the median. Large, short jobs use 16-bit river strategy totals. Set `smallSums: false` to retain full precision. Packed prediction now starts with one shared showdown sweep on each river in the first out-of-position flop update. It also applies to turns with at least five configured raise sizes and raising enabled.

[Cold river solves](research/solver/fresh18.md) can launch a locally compiled native process. Across 36 small games, 215 of 216 launches returned a full strategy in under 50 ms. Each ran 512 updates and exactly matched the 1.7 reference at that count. Rebuild the optional binary on the target machine. The API has no hard deadline.

[Matched games](research/solver/stable18.md) against poker-flopsolve 0.5.0 showed positive two-seat EV on 28/28 games at both fixed updates and matched clocks. Riffle had lower exploitability on 28/28 and 26/28 respectively. Packed took 4.9% less time through training than current compact at the median on five 32-step flops.

[The external comparison](research/solver/external18.md) includes six GTO Lab Rust games, two complete archived NumPy policies and a live native OpenSolver benchmark where the default lost at both budgets.

## Results from 1.7

[Wide solves](research/solver/memory17.md) now share strategy rows for suit-equivalent hands and return a view of the trained policy. Peak memory fell 32.8% at the median across ten games. For a smaller, lower-precision table, set `smallSums: true`. If you keep many solutions, call `game.releaseWorkspace()` to copy out the policy and let the training buffers go.

[Packed prediction](research/solver/stable17.md) now starts by splitting probability between action types before dividing it among sizes. Against poker-flopsolve 0.5.0, Riffle had positive two-seat EV in all 22 games at equal iterations and again on matched training clocks. It had lower exploitability on 20 and 22 respectively. Six boards were new for this comparison.

[Fresh river solves](research/solver/fresh17.md) start with zero regrets on every call. Try `solveFreshRiver(game, { timeBudgetMs: 50 })` in JavaScript. All 216 requests in a running process met the target on the small-game panel. One of 24 separate cold calls missed. The default limits training to leave time for scoring and returning the policy.

## Results from 1.6

[Full multi-size flops and flops with raises](research/solver/stable16.md) now use `packedPredictive`. It stores the regret and forecast together, keeping the same training-vector size as compact mode. At 32 updates its exploitability was lower on five of five flops against compact and four of five against full prediction. Use `averaging: 'predictive'` for full precision. Multi-action turns keep `compact`.

[Setup](research/solver/setup16.md) took 54.5% less time at the median across ten games. Against poker-flopsolve 0.5.0, Riffle was faster in seven short tests and eight longer ones. It earned positive expected chips across both seats on all ten games and [six additional games](research/solver/unseen16.md) at both fixed steps and matched training budgets. See [benchmarks](BENCHMARKS.md) for the slower cases, memory measurements and limits.

For repeated requests on one exact river game, [prepare a Node session](research/solver/deadline16.md) and call `session.serve(50)` to read its best prepared strategy immediately. A background solve can improve the next response. Use `await session.solve(50)` to wait for a fresh attempt. Preparation takes additional time and timers can run late.

The [commercial checks](research/solver/external16.md) compare two reconstructed flops with published numbers. The [MIT experiment](research/solver/coverage16.md) tests a public 2026 entrant before and after a lookup correction. The two championship builds remain untested.

## Results from 1.5

[Full turns and flops](research/solver/wide15.md) now forecast regret changes on trees with multiple bet sizes or raises. Ten games tested both seats against poker-flopsolve. Riffle had positive expected returns on **10/10 at equal iterations and 9/10 on the clock**. On six matched trees against GTO Lab’s Rust WebAssembly engine it had lower exploitability on **5/6 at equal iterations and 6/6 on the clock**. The Rust build exports only the starting street. We played both seats against its NumPy reference on two separate games and split those at equal iterations.

[Small river games](research/solver/small15.md) use two averages from the same solve and keep the safer one for each seat. On the original eight games, mean exploitability fell 64% versus 1.4. On 36 new games it fell 30%, with a small direct EV cost against 1.4. Rebuild any optional native binary.

[2026 Pokerbots research](research/solver/modern15.md) covers 90,000 hands against public entries, what we could verify about the champions, and a strategy compression experiment. With 16 groups for a single turn opening, grouping by solved frequencies retained 99% of both measured values on all 18 boards. Whole-tree compression remains a separate problem.

Earlier reports cover the [1.4 river comparison](research/solver/river14.md) and [historical Pokerbots matches](competition/winners/README.md). The [competition player](competition/README.md) plays the MIT variant separately from the Hold’em solver.

## Other tools

The [opponent model](research/solver/exploit13.md) can learn from local histories while enforcing a maximum loss of worst-case EV. It can decline a read when the data is thin or an opponent changes style. The example contains synthetic observations.

```sh
npx riffle-engine --exploit --example > history.json
npx riffle-engine --exploit history.json > response.json
```

The [wide solver](research/solver/wide13.md) splits the first turn strategy across action types, then bet sizes. Both streets gain a more compact strategy export. Try the packaged turn example after installing the Node engine.

```js
import { solveWideTurn } from '@riffle/engine';
import spot from '@riffle/engine/wide-turn-example.json' with { type: 'json' };

const game = solveWideTurn({ ...spot, iterations: 1000, timeBudgetMs: 5000 });
console.log(game.backend, game.iterations, game.timingMs);
console.log(game.inspect(spot.line).actions, game.ev, game.floorEV);
```

The wide clock includes setup, scoring and restoring private-hand order. The solver finishes the current iteration, so it can exceed the budget. See [full turn and flop comparisons](research/solver/wide13.md).

## Why compress a solution?

On K♠ 7♥ 7♦ 4♣ 2♠, two groups cover 85 starting hands and keep 99% of the original EV against the solved opponent. If the opponent learns the strategy, the guaranteed return drops from 42.03 to 19.88 chips. Riffle checks that second number as well. The portable playbook uses six groups and keeps 41.83 chips against a best response. The optional [exact optimizer](python/README.md) proves **five** consecutive mixed groups suffice and four cannot meet both targets in this example.

[![Offline example with six mixed-strategy groups and their measured EV](docs/playbook.png)](research/solver/playbook.md)

## Try it in Node

Use Node.js 24 or later. The prebuilt archive needs no compiler and has no runtime package dependencies.

```sh
npm install https://raw.githubusercontent.com/richrichwang/riffle-engine/v2.0.0/downloads/riffle-engine-2.0.0.tgz
npx riffle-engine --compress --html rules.html
npx riffle-engine --playbook --example > spot.json
npx riffle-engine --playbook spot.json > strategy.json
```

Open `rules.html` and choose **Save playbook**. To compare policies in both seats, use the Arena tab or download [Riffle-Arena.html](downloads/Riffle-Arena.html). Both viewers are standalone files. The engine also works without a viewer.

## Try it in Python

The wheel includes the engine, and calls a local Node 24+ runtime. Python 3.10+ works without npm. SciPy is optional for exact compression.

```sh
python -m pip install https://raw.githubusercontent.com/richrichwang/riffle-engine/v2.0.0/downloads/riffle_engine-2.0.0-py3-none-any.whl
```

```python
import riffle_engine as riffle

spot = riffle.example("playbook")
result = riffle.compress(spot)
print(result["ruleCount"], result["bytes"])
print(riffle.verify(spot, result["book"]))
```

See [Python examples and the exact optimizer](python/README.md).

## Use the JavaScript API

Save as `solve.mjs` and run `node solve.mjs`.

```js
import { solveRiverAuto, toSpot, cardName } from '@riffle/engine';
import input from '@riffle/engine/arena-example.json' with { type: 'json' };

const game = solveRiverAuto(toSpot(input), 1000, {
  averaging: 'tapered',
  targetExploitability: 0.001,
});
console.log('EV by seat', game.ev);
console.log('EV against best responses', game.floorEV);
console.log('Exploitability in chips', game.exploitability);

const actions = game.root.actions;
const rows = game.strategy(game.root);
console.table(game.hands[0].slice(0, 5).map((cards, i) => ({
  hand: cards.map(cardName).join(' '),
  ...Object.fromEntries(actions.map((action, j) => [action, rows[i][j]])),
})));
```

For a comparison across averaging methods see [examples/compare.mjs](examples/compare.mjs). The prebuilt package runs in Node and can also be imported by browser bundlers. The C++ river kernel runs when WebAssembly SIMD is available and falls back to TypeScript otherwise.

### Use your own ranges

```sh
npx riffle-engine --menu --example > spot.json
# Edit the board, ranges, stacks, bet sizes and budget in spot.json.
npx riffle-engine --menu spot.json --json > result.json
npx riffle-engine --menu spot.json --html menu.html
```

| Question | CLI option | Method |
| --- | --- | --- |
| How much of my river strategy can I safely simplify? | `--playbook`, `--verify` | [Export and replay compact policies](research/solver/playbook.md) |
| What should I jam or call preflop? | `--preflop`, `--chart` | [Jam/fold equilibrium, neural estimate and compact charts](research/solver/preflop.md) |
| Can I solve a turn with multiple bets and reraises? | `--wide-turn` | [Turn and all 48 public river cards](research/solver/turn12.md) |
| Can I solve hundreds of starting hands from the flop? | `--wide` | [Full or sampled training, all-runout evaluation](research/solver/wide.md) |
| How do I update a model after new hands? | `--track` | [Rolling history and risk limits](research/solver/opponent.md#rolling-history) |
| How do I get every river policy row? | `--solve` | [JSON output and solver settings](research/solver/README.md) |
| What changes on different turn and river cards? | `--flop` | [Three-street solution](research/solver/flop.md) with suit symmetry |
| Can I turn a river map into a practice drill? | `--turn` | [Runout rules and exceptions](research/solver/README.md#learn-a-river-rule) |
| When does a change in range flip a decision? | No flag | [River sensitivity](research/solver/README.md) |
| Can I exploit a read within a risk budget? | `--exploit` | [Constrained response and independent replay](research/solver/exploit13.md) |
| How much should I adjust to observed play? | `--opponent` | [History model and capped counterstrategy](research/solver/opponent.md) |
| Can I simplify the strategy without a big EV loss? | `--compress` | [Contiguous hand groups and protected mixes](research/solver/compression.md) |
| Which bet sizes can I drop? | `--menu` | [Exhaustive subsets for one seat](research/solver/menu.md) |
| What if the opponent bets a different amount? | `--sizing` | [Add the wager and reprice the response](research/solver/offTree.md) |
| What happens if someone learns my strategy? | `--arena` | [Paired EV and best-response evaluation](research/solver/arena.md) |

Opponent examples are synthetic. A report generated from your own history includes the supplied records in the local HTML. Keep that report private. Opponent reports omit raw history. Tracker snapshots retain hand IDs and actions. Keep them private as well.

## Earlier measurements from 1.0 and 1.1

For the latest tests under both clock and iteration limits, see the [2.0 benchmark report](BENCHMARKS.md).

[![Riffle completed more passes per second than the peer on five of six flops](docs/flop-timing.svg)](research/solver/flop11.md)

- On [six timed flops](research/solver/flop11.md), the median speedup was 4.25× against v1.0 and 1.24× against poker-flopsolve f32. The mean paired edge against that peer was +0.09272 chips per 100. The clocks differed by up to 3.53%. Giving the peer 5% more iterations flipped one result, leaving Riffle ahead on five of six boards.
- On [12 wide river games](research/solver/playbook.md), the exported strategies represented 7,622 hand instances with 359 plans. All 24 seats retained at least 99% of their original EV and best-response floor. The combined JSON was 23.8× smaller.
- In the [160 ms river benchmark](research/solver/river11.md), Riffle earned positive paired EV against poker-flopsolve f32, f64 and GTO Lab's NumPy solver on each of 24 board averages. The f32 edge was only 0.000601 chips per 100. At equal iteration counts the mean edge was slightly negative.
- [Binary strategy files](research/solver/packed.md) for 12 other boards used 36,924 bytes including game identifiers. They preserved at least 99% of source EV and best-response floor in 24/24 seats. Mean exploitability rose from 0.01265 to 0.24757 chips. Use the full policy for close comparisons.
- [Four native C++ threads](research/solver/native.md) processed independent river solves 3.08× as fast as one native thread. The Node package includes the source and exposes `@riffle/engine/native` for explicit compilation with C++17.

Read [the full results, losses and reproduction steps](BENCHMARKS.md). The fixtures use weighted synthetic ranges. No commercial solver or MIT champion was a measured opponent.

## Build and verify

Use Node.js 24.24 or newer for the benchmark scripts. The package checks include optional C++17 compilation on Linux and macOS. Set RIFFLE_SKIP_NATIVE=1 to skip that part. Use Python 3.10+ for wheel testing. From a fresh checkout run the following commands.

```sh
npm ci
npm run typecheck
npm test
npm run solver:pack
npm run test:package
npm run python:pack
npm run test:python
npm run study:report
```

The WebAssembly bytes are checked in. [Kernel rebuild instructions](research/solver/wasm.md) include the compiler version and a byte-for-byte check. The benchmark peer is a development dependency. See the release [checksums](downloads/SHA256SUMS) for both packages and both viewers.

## Scope

Riffle models two players, equal effective stacks, no rake and finite betting menus. The preflop game is jam/fold only. The neural model estimates that game at 2–20 BB. Postflop games start from user-supplied ranges. The wide flop mode has a 1 GiB training-table guard and requires additional working memory. Adaptation uses completed river histories. No online table integration is included. A best-response floor applies to one configured game. A small range-wide loss can hide large losses on individual hands.

The [usage permission](LICENSE) allows downloading and running the engine. Redistribution and commercial resale require separate permission.
