## Riffle Engine 1.9.0

[Native guide](https://github.com/richrichwang/riffle-engine/blob/v1.9.0/research/solver/native19.md) · [Benchmark report](https://github.com/richrichwang/riffle-engine/blob/v1.9.0/BENCHMARKS.md) · [Checksums](https://github.com/richrichwang/riffle-engine/releases/download/v1.9.0/SHA256SUMS)

The Node archive now includes a C++17 solver for full flop and turn trees. Build it on the target CPU with `buildNative`, then call `solveWideNative` from `@riffle/engine/native`. The Python wheel retains the WebAssembly interface. Existing native users should rebuild their executable.

- Native Riffle had lower exploitability at 60 iterations on three OpenSolver trees. The original flop was effectively tied at 12 seconds. OpenSolver completed more work in five of six four-thread trials.
- Against poker-flopsolve 0.5.0, native Riffle was faster in 28 of 28 fixed games and had a lower gap on 27 fixed and 28 timed games. Two additional small games favored Riffle in direct seat-swapped play at both limits.
- WebAssembly used less peak memory in 30 of 30 short comparisons. The native solver uses more memory on some large games. All 216 cold river calls on 36 small spots finished under 50 ms, with identical 512-step strategies to the prior release.

Timings come from a shared CPU. The three OpenSolver games informed update tuning. These results cover selected trees and do not establish an overall solver ranking.
