# Riffle’s C++ river solver

Use `solveRiverAuto` to choose the SIMD WebAssembly backend when supported. The same API works in Node and the offline report. The JavaScript entry point uses TypeScript’s compiled implementation when the runtime cannot compile the module. Call `solveRiverWasm` to require WebAssembly or `solveRiver` to force the reference implementation.

```js
import { riverBackend, solveRiverAuto, toSpot } from '@riffle/engine';
import config from '@riffle/engine/example.json' with { type: 'json' };

const game = solveRiverAuto(toSpot(config), 500, { averaging: 'adaptive' });
console.log(riverBackend(), game.ev, game.exploitability);
console.table(game.strategy(game.root).slice(0, 3));
```

## Scope and numerical behavior

The accelerated path covers a single heads-up river solve. It uses the same TypeScript range parser, evaluator and no-limit betting tree as the reference. C++ performs both players’ alternating discounted CFR updates, blocked-card accounting, showdown sweeps, average-policy evaluation and best responses. It handles all river averaging schedules and the same exploitability checkpoints. The wide flop engine uses a separate [SIMD kernel](wasm/wide.cpp) for full river batches. See [wide flops](wide.md) and the [v1.1 river results](river11.md).

The module has no host imports. Its binary travels inside the package, so there is no binary fetch or native installation. A compiled module and at most one idle arena up to 512 KiB are cached per runtime. Each solve has exclusive scratch memory. The arena is cleared after copying the result. Larger arenas and interrupted solves are discarded. See [short river clocks](clock16.md). Each action stores its own contiguous column of double-precision values. SIMD processes two hands at a time. The kernel preserves the summation order of the TypeScript implementation for each scalar reduction. Rank ties are excluded from both showdown sweeps.

The host rejects a linear-memory layout larger than 512 MiB. Tree construction and JavaScript allocations are additional costs. Very large action menus can consume substantial resources even before the memory check. Errors in the problem setup or excessive memory use propagate to the caller. The automatic fallback applies only to module availability.

## Build and verify the embedded module

The repository includes `research/solver/wasm/river.cpp` and a build script. The package already contains the compiled module. To check its source, install Zig 0.14.1 with the Clang frontend on your build machine and run from the repository root.

```sh
ZIG=/path/to/zig node research/solver/wasm/build.mjs --check
ZIG=/path/to/zig node research/solver/wasm/build-wide.mjs --check
node --import tsx --test research/solver/wasm.test.ts research/solver/wide.test.ts research/solver/river11.test.ts
```

Omit `--check` to regenerate `wasmBytes.ts` or `wideBytes.ts` after editing the C++ source. The script checks for unexpected host imports. The tests compare all strategy rows, both EVs, exploitability, stopping iterations and chosen average exponents across weighted inputs, ties, irregular menus and full 1,081-hand ranges.

## Reproduce the river benchmark

From the repository root with the project dependencies installed, run the following commands. The comparison package is optional and is excluded from the engine.

```sh
npm install --no-save --package-lock=false --ignore-scripts poker-flopsolve@0.5.0
node --import tsx scripts/compare-river.mjs 500 8 --wasm
```

The script prints one metadata line and one JSON line per fixture, including all timed repetitions. It checks that the peer uses matching seats, ranges, legal cards, bet amounts, branching and terminal payouts. An untimed evaluator enumerates legal hand pairs and calculates EV and best-response gains from each exported policy.

## Measured performance

The WebAssembly solver had the lowest median runtime on all eight river scenarios. The median paired speedup was **3.29× over Riffle TypeScript**, **1.45× over poker-flopsolve f32** and **3.74× over poker-flopsolve f64**. The two Riffle implementations produced identical EVs, exploitability, chosen averages and every action probability. Riffle had lower exploitability on six boards against f32 and seven against f64. Absolute error against the independent evaluator stayed below 5 × 10⁻¹⁴ chips for all 32 evaluations.

Times are medians in milliseconds. Gap is exploitability as a percentage of the starting pot. The peer columns use poker-flopsolve 0.5.0.

| Fixture           | WASM ms |  TS ms | f32 ms | f64 ms | Riffle gap % | f32 gap % | f64 gap % |
| ----------------- | ------: | -----: | -----: | -----: | -----------: | --------: | --------: |
| example           |   13.04 |  42.00 |  24.76 |  49.28 |    0.0011278 | 0.0011468 | 0.0017079 |
| flush             |   16.67 |  47.35 |  22.41 |  56.96 |    0.0005267 | 0.0012404 | 0.0012404 |
| deep              |   57.94 | 221.63 |  81.66 | 221.21 |    0.0076877 | 0.0156661 | 0.0156662 |
| wide              |   85.56 | 307.71 | 130.63 | 335.97 |    0.0081980 | 0.0086094 | 0.0086074 |
| example-alternate |   15.46 |  46.57 |  22.12 |  56.49 |    0.0069830 | 0.0060972 | 0.0076992 |
| flush-alternate   |   16.02 |  51.52 |  22.99 |  59.16 |    0.0013152 | 0.0009640 | 0.0009641 |
| deep-alternate    |   59.12 | 198.20 |  88.02 | 229.04 |    0.0041026 | 0.0053854 | 0.0046531 |
| wide-alternate    |   87.25 | 295.60 | 127.96 | 312.51 |    0.0189450 | 0.0198211 | 0.0198389 |

Each implementation ran one worker for 500 iterations. Riffle used adaptive averaging, and the peer ran DCFR. The machine was a shared Intel Xeon Platinum 8573C running Node 24.24.0. The harness rotated execution order, performed two warmups and timed eight fresh solves per implementation per fixture. Time includes input parsing, setup, training, EV and exploitability. It excludes module compilation and the independent audit. Each speedup is the median of the eight per-fixture ratios of median times. The repository stores the full results in `research/solver/wasm/benchmark.ndjson`.

These boards reuse the original matched river benchmark. Four informed earlier tuning. The four alternate boards reuse those betting and range assumptions. Absolute timings varied with host load. The comparison covers these fixed-iteration river trees only. It makes no statement about flop or turn speed, equal-time exploitability or commercial solver performance.
