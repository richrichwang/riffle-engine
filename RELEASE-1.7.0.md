## Riffle Engine 1.7.0

[Node package](https://raw.githubusercontent.com/richrichwang/riffle-engine/v1.7.0/downloads/riffle-engine-1.7.0.tgz) · [Python wheel](https://raw.githubusercontent.com/richrichwang/riffle-engine/v1.7.0/downloads/riffle_engine-1.7.0-py3-none-any.whl) · [Checksums](https://raw.githubusercontent.com/richrichwang/riffle-engine/v1.7.0/downloads/SHA256SUMS) · [Benchmark report](https://github.com/richrichwang/riffle-engine/blob/v1.7.0/BENCHMARKS.md)

- Wide solves share suit-equivalent private hands and avoid an extra policy copy. Median peak memory fell 32.8% across ten games versus 1.6. Use `releaseWorkspace()` on retained results when there is room to copy the policy. Optional `smallSums` reduces memory further at a precision cost.
- A balanced opening strategy and a specialized SIMD path improve packed prediction. Riffle had positive two-seat expected value against poker-flopsolve 0.5.0 on 22/22 games at fixed updates and again on matched training clocks. Exploitability was lower on 20/22 and 22/22. Timed runs finish the crossing update and exclude final scoring.
- JavaScript adds `solveFreshRiver` and `prepareFreshRiver`. On 36 small games all 216 fresh calls in a running process met 50 ms. One of 24 cold calls missed. The short default favors responsiveness over additional updates.

Default peak memory was still 10.1% above the peer at the median. Packed training still trailed current compact on three short flops. Six games were new, and results apply to the measured trees and budgets. Python requires Node. Rebuild any optional native binary.
