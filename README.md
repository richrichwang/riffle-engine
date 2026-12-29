# Riffle Engine

**A heads-up Hold’em solver for measuring what a simpler strategy costs.**

Solve a postflop spot, test a response against another policy, or search for a smaller bet menu under an EV budget. Riffle runs locally. The Node.js package includes TypeScript declarations, a command line interface and a C++ WebAssembly river kernel, with zero runtime dependencies.

[Download the engine](https://raw.githubusercontent.com/richrichwang/riffle-engine/main/downloads/riffle-engine-0.5.0.tgz) · [Download the offline viewer](https://github.com/richrichwang/riffle-engine/raw/refs/heads/main/downloads/Riffle-Arena.html) · [API and examples](research/solver/README.md) · [Benchmark results](BENCHMARKS.md)

## Run a first solve

Install the prebuilt archive in a Node.js 24 project. The archive comes directly from this repository. No registry account or C++ compiler is required.

```sh
npm install https://raw.githubusercontent.com/richrichwang/riffle-engine/main/downloads/riffle-engine-0.5.0.tgz
npx riffle-engine --arena --html arena.html
```

Open `arena.html` to compare three strategies on the same 5,926 legal deals. Swap the strategies between seats, inspect the worst-case EV of each seat and see which hands share a plan. For a no-install demo, save the [prebuilt HTML](downloads/Riffle-Arena.html) and open it in a desktop browser. The viewer works without a server.

### Use the headless API

Save as `solve.mjs` and run `node solve.mjs`.

```js
import { solveRiverAuto, toSpot, cardName } from '@riffle/engine';
import input from '@riffle/engine/arena-example.json' with { type: 'json' };

const game = solveRiverAuto(toSpot(input), 1000, {
  averaging: 'adaptive',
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
| What changes on different turn and river cards? | `--flop` | [Three-street solution](research/solver/flop.md) with suit symmetry |
| Can I turn a river map into a practice drill? | `--turn` | [Runout rules and exceptions](research/solver/README.md#learn-a-river-rule) |
| When does a change in range flip a decision? | No flag | [River sensitivity](research/solver/README.md) |
| How much should I adjust to observed play? | `--opponent` | [History model and capped counterstrategy](research/solver/opponent.md) |
| Can I simplify the strategy without a big EV loss? | `--compress` | [Contiguous hand groups and protected mixes](research/solver/compression.md) |
| Which bet sizes can I drop? | `--menu` | [Exhaustive subsets for one seat](research/solver/menu.md) |
| What if the opponent bets a different amount? | `--sizing` | [Add the wager and reprice the response](research/solver/offTree.md) |
| What happens if someone learns my strategy? | `--arena` | [Paired EV and best-response evaluation](research/solver/arena.md) |

Opponent examples are synthetic. A report generated from your own history includes the supplied records in the local HTML. Keep that report private. JSON report exports omit raw history.

## What the benchmarks showed

On 32 river boards, adaptive averaging had lower exploitability on 29 but positive head-to-head EV on just 10 against poker-flopsolve 0.5.0 f64. The discrepancy was strongest for wide ranges. Version 0.5 adds explicit controls for the tradeoff, a separate validation set and a linear-programming reference. See [the study](BENCHMARKS.md) for the losses as well as the improvements.

## Build and verify

Use Node.js 24.24 or newer for the benchmark scripts. From a fresh checkout, run the following commands.

```sh
npm ci
npm run typecheck
npm test
npm run solver:pack
npm run test:package
npm run study:report
```

The WebAssembly bytes are checked in. [Kernel rebuild instructions](research/solver/wasm.md) include the compiler version and a byte-for-byte check. The benchmark peer is a development dependency. Only the optional LP audit needs Python. [Checksums](downloads/SHA256SUMS) cover both prebuilt files.

## Scope

Riffle models two players, equal effective stacks, no rake and finite betting menus. It assumes you provide the starting ranges. Flop and turn solves have memory limits. The examples emphasize small, reproducible trees. A small average gap can hide inaccurate choices on rare lines. Bet-menu, off-tree, opponent and Arena experiments currently use the river. See [usage permission](LICENSE).
