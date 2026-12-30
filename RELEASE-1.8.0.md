## Riffle Engine 1.8.0

[Node package](https://raw.githubusercontent.com/richrichwang/riffle-engine/v1.8.0/downloads/riffle-engine-1.8.0.tgz) · [Python wheel](https://raw.githubusercontent.com/richrichwang/riffle-engine/v1.8.0/downloads/riffle_engine-1.8.0-py3-none-any.whl) · [Checksums](https://raw.githubusercontent.com/richrichwang/riffle-engine/v1.8.0/downloads/SHA256SUMS) · [Benchmark report](https://github.com/richrichwang/riffle-engine/blob/v1.8.0/BENCHMARKS.md)

- Default peak memory was 9.9% below poker-flopsolve 0.5.0 at the median across ten games, with two losses. Large short jobs automatically reduce river average precision. Set `smallSums: false` for full precision.
- Packed prediction took 4.9% less time through training than compact at the median across five 32-update flops. Wide turn menus with at least five configured raise sizes now use a forecast when raising is enabled.
- The native `--fresh` entry point and `solveFreshRiverNative` launched a new process per request. On 36 small river games, 215/216 runs met 50 ms while reproducing the 1.7 strategy after 512 updates. One loaded launch took 117 ms. Rebuild the optional native binary on the target CPU.

Across 28 matched games against poker-flopsolve, Riffle earned positive two-seat EV in all 28 at both budgets. It had lower exploitability in 28 fixed and 26 timed games. Clocks include setup and training through a complete step, with scoring and export extra. The report includes archived measurements, six new games, GTO Lab comparisons and an OpenSolver game where the default lost at both limits. Full prediction lowered Riffle’s 60-step gap to 0.0347 versus OpenSolver’s 0.0420 in a follow-up that used 2.25 times the default training memory.
