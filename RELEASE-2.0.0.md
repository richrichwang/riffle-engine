## Riffle Engine 2.0.0

[Native guide](https://github.com/richrichwang/riffle-engine/blob/v2.0.0/research/solver/native20.md) · [Benchmarks and losses](https://github.com/richrichwang/riffle-engine/blob/v2.0.0/BENCHMARKS.md) · [Checksums](https://github.com/richrichwang/riffle-engine/releases/download/v2.0.0/SHA256SUMS)

Rebuild your local C++17 executable with `buildNative` from `@riffle/engine/native`. The Node archive includes the native sources. The Python wheel continues to use WebAssembly. `solveWideNative` now defaults to compact river storage. Use `storage: 'float32'` for the full vectors. For turn starts with five or more configured raise sizes and raising enabled, the negative-regret discount changes. Use `retentionRamp: 32` to restore the old setting.

- Grouping future cards across betting histories cut the original flop’s training joins from 600 to 118 over 60 iterations. Sharing showdown tables, quantizing forecasts and reconstructing redundant average columns cut single-thread peak memory from about 132 MiB to 77.5 MiB. [weston/OpenSolver](https://github.com/weston/OpenSolver) used 86.1 MiB.
- On 12 unseen OpenSolver trees split across two worker settings, Riffle used less peak memory and completed more iterations in all 12 four-thread timed comparisons. It returned lower exploitability in 11 timed and 10 fixed comparisons. OpenSolver still had a larger median proportional speedup from one to four workers including setup on both panels.
- Riffle reversed the known A♥ 8♦ 6♥ 4♠ loss against poker-flopsolve, 7.1242 versus 8.1675 chips of exploitability at 56 iterations. On six additional unseen trees Riffle had a lower gap on five at fixed steps and six at equal time.
- The release adds direct seat-swapped replays against Shark 2.0 and two exploratory comparisons to kfg021’s C++ engine. A separate averaging study tests an idea from b-inary’s Rust solver.

Measurements use a shared AMD CPU. Time budgets finish complete iterations. The benchmark report identifies the remaining losses, checks the matched trees and gives links to the raw results. No commercial or MIT championship ranking is claimed.
