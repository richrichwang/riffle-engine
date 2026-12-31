# Riffle Engine 3.0.0

**Solve a Hold’em hand, simplify the strategy and measure how much an opponent can win by adapting.** Riffle runs offline. It also includes a separate trainer and match player for the 2026 MIT Pokerbots game, Toss or Hold’em.

[**Download Riffle 3.0.0**](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-3.0.0.zip) · [All release files](https://github.com/richrichwang/riffle-engine/releases/tag/v3.0.0) · [API](research/solver/README.md) · [Benchmarks](BENCHMARKS.md) · [Changes](CHANGELOG.md)

## Start here

| What you want to do | What to download | What you need |
| --- | --- | --- |
| Explore a simplified strategy | [Playbook](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Playbook.html) or [Arena](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Arena.html) | Save either HTML file and open it in a browser |
| Inspect a trained decision or run a match | [Source and ready-to-use policies](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-3.0.0.zip) | Python 3.10+ for the demo. Linux, Make and g++ with OpenMP for paired play |
| Solve your own Hold’em spot | [Node package](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/riffle-engine-3.0.0.tgz) or [Python wheel](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/riffle_engine-3.0.0-py3-none-any.whl) | Node.js 24.2+ for both. Python 3.10+ for the wrapper |
| Audit the results | [Reports and benchmark records](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Benchmarks-3.0.0.zip) | Start at BENCHMARKS.md. Use the source ZIP to rerun code |

### Try one decision

Extract the [source ZIP](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-3.0.0.zip), open a terminal in the extracted folder and run the command below. The example uses only the Python standard library and checks the included policy before reading it.

```sh
python3 examples/try_strategy.py
```

You hold two aces on the river. The pot is 48 chips. The demo changes just the bet and shows what the trained policy does.

| Bet faced | Equity needed to call | How often the policy calls |
| ---: | ---: | ---: |
| 24 chips | 25.00% | 85.16% |
| 48 chips | 33.33% | 59.97% |

The first percentage comes from pot odds. The second comes from training. Earlier policies pooled both bets into one decision. [See the regression test and off-grid fallback](UPGRADES.md#pot-odds-in-a-concrete-hand).

On Linux, run `sh examples/try_arena.sh` to compile a local simulator and play Field against Priced over 10,000 deals with seats swapped. Both policies are included. For full 1,000-hand matches with bankroll decisions and pinned opponents, use the [competition guide](competition/README.md).

### Solve a Hold’em hand

From a new folder, install the Node package and generate an offline report. The standard commands use the included WebAssembly or JavaScript engine.

```sh
npm install https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/riffle-engine-3.0.0.tgz
npx riffle-engine --compress --html rules.html
```

Open `rules.html` in a browser. For Python, use a virtual environment and keep Node on your PATH.

```sh
python3 -m pip install https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/riffle_engine-3.0.0-py3-none-any.whl
python3 -c 'import riffle_engine as r; print(r.solve_river(r.example())["exploitability"])'
```

The Python example should print about **0.000485 chips**. See the [Python guide](python/README.md) for solving custom spots and optional exact compression.

To export certified playbooks for one river spot and check the files yourself, follow the [quick start](docs/quickstart.md); it needs a package built from this revision.

## Models and training

The source ZIP includes Priced, Clustered, Calibrated, Field, the earlier competition policy and learned continuation weights. The following downloads are optional. Extract each into a separate directory alongside the source folder.

| Download | Compressed | Contents |
| --- | ---: | --- |
| [Models](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Models-3.0.0.zip) | 78 MiB | 30 files covering the deployed policies, baselines, exploratory priors, compression variants and weights |
| [Checkpoints](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Checkpoints-3.0.0.zip) | 56 MiB | Priced, Calibrated and Clustered training state plus the first-discard lookup |
| [Wide](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Wide-3.0.0.zip) | 59 MiB | Separate 268,435,456-deal run with 10,582,815 allocated rows. Allow 646 MiB for the extracted checkpoint |
| [Training history](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Training-History-3.0.0.zip) | 143 MiB | 14 earlier checkpoints and controls including the previous 3.22B run |

[Release SHA-256 checksums](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/SHA256SUMS) cover all downloads. The [training manifest](downloads/manifest-3.0.0.json) also lists every model and checkpoint by size and SHA-256. On Linux, run `sha256sum --ignore-missing -c SHA256SUMS` in the download folder. Each training archive has its own checksum file for the extracted data.

### Resume the main run

On little-endian Linux, extract the Checkpoints ZIP into a folder named `training` next to the source folder. Run these commands from the source root. The original checkpoint remains intact.

```sh
make -C competition/engine23 all long
b=build/engine23
"$b/train-long" --resume ../training/checkpoints/Priced.ckpt \
  --out "$b/continued.ckpt" --threads 4 --hands 4296015872
"$b/pack-long" "$b/continued.ckpt" "$b/continued.bin"
"$b/arena" "$b/continued.bin" competition/engine23/priced.bin 200000 4 7234
```

`--hands` is cumulative. This adds 1,048,576 sampled trajectories to 4,294,967,296. Each trajectory can end in a fold. Concurrent updates depend on scheduling. Use one worker for reproducible continuation. See the [trainer guide](competition/engine23/README.md) for the compact format, other modes and independent evaluation. The [earlier trainer](competition/train22/README.md) uses a different checkpoint format.

## What the results show

- **Tournament play.** Across ten additional deal seeds with both starting seats against two public opponents, `ensemble` won **39 of 40** matches and `match` won **34 of 40**. The paired difference was +4.5 bb/100 with a descriptive 95% bootstrap interval of −3.3 to +11.5. The interval includes zero, so `match` remains the default. [All 328 match records and methodology](UPGRADES.md#official-mit-game) cover the initial and confirmation panels. Neither MIT champion was tested.
- **Heads-up Hold’em.** Read the [fixed-tree comparisons](BENCHMARKS.md) for exploitability, wall time and memory. The [commercial checks](research/reference23/README.md) use published examples. There was no matched run against a commercial solver.
- **Research features.** The [2–9 seat module](research/table23/README.md) supports play from preflop through the river via `@riffle/engine/table` and a C++17 compiler. Coverage is sparse at larger tables. [Continuation estimates](research/continuation23/README.md) and [discard clustering](competition/cluster23/README.md) have separate validation reports.

## Why compress a solution?

On K♠ 7♥ 7♦ 4♣ 2♠, two groups cover 85 starting hands and keep 99% of the original EV against the solved opponent. If the opponent learns the strategy, the guaranteed return drops from 42.03 to 19.88 chips. Riffle checks that second number as well. The portable playbook uses six groups and keeps 41.83 chips against a best response. The optional [exact optimizer](python/README.md) proves **five** consecutive mixed groups suffice and four cannot meet both targets in this example.

[![Offline example with six mixed-strategy groups and their measured EV](docs/playbook.png)](research/solver/playbook.md)

<details>
<summary>JavaScript example, custom ranges and all CLI modes</summary>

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

</details>

## Develop and verify

```sh
git clone --depth 1 --branch v3.0.0 https://github.com/richrichwang/riffle-engine.git
cd riffle-engine
npm ci
npm run typecheck
npm test
npm run solver:pack
npm run test:package
npm run python:pack
npm run test:wheel
npm run test:python
```

Use Node.js 24.24+ for benchmark scripts. The [WebAssembly build guide](research/solver/wasm.md) covers rebuilding kernels. For research checks on Linux, install the [additional dependencies](research/continuation23/README.md) and run `bash scripts/check-strategy.sh`. Pass a [prepared MIT cache](competition/README.md) as the first argument for official engine checks. Third-party bots are fetched separately.

## Scope and license

The heads-up postflop engine takes explicit ranges, effective stacks and finite betting menus. Its preflop tool solves jam/fold. The multiway trainer and the MIT player use their own game definitions. Strategy guarantees apply only to the configured game. The wide flop solver limits its training tables to 1 GiB and needs additional working memory.

The [license](LICENSE) permits downloading, installing and running Riffle. Redistribution and commercial resale require separate permission.
