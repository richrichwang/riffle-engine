# Release history

## 3.0.0 · 2026-12-29

- Split competition decisions by betting history. The trainer now distinguishes different pot odds at the same hand and board. Unsupported prices go to a fallback.
- Added calibrated discard clustering, opponent inference, a population response and an optional ensemble. [Match results](UPGRADES.md#official-mit-game) cover 328,000 hands against two public opponents.
- Added resumable parallel training, deployable policies, continuation weights and the [training inventory](downloads/manifest-3.0.0.json). The main run reached 4,294,967,296 sampled trajectories.
- Added the experimental `@riffle/engine/table` API for 2–9 seats, [continuation estimates](research/continuation23/README.md) and [reference checks](research/reference23/README.md). Updated the Python wheel and Node package.
- **Migration.** `trained` selects the price-aware book. Use `legacy` to replay the 3.22B policy. The default competition player stays `match`. The two trainer generations use different snapshot formats.

## 2.0.0 · 2026-12-29

- [Native C++](research/solver/native20.md) uses one parallel pass per seat after the first iteration for eligible trees. The pass groups future boards across betting histories, schedules cards dynamically and batches compatible river showdowns. Ordered reduction preserves worker-count parity.
- Compact river storage is now the native default. Only the next strategy is quantized. Averages omit one redundant column per decision. Rebuild the executable and use `storage: 'float32'` for the prior storage layout. The native result exposes storage, strategy bytes, tracked bytes and shared final boards.
- [Large raise menus](research/solver/menu20.md) at turn starts retain more negative regret. Set `retentionRamp: 32` to restore the old discount on those games.
- [Published comparisons](BENCHMARKS.md) include held-out trees, repeated scaling tests, an eight-thread extension, independent policy replay, verification of compact sums and new C++ opponents.

## 1.9.0 · 2026-12-29

- [Native multi-street solving](research/solver/native19.md) adds the Node `solveWideNative` API, complete flop and turn traversal, cumulative betting lines, vectorized policy updates, runout symmetry, batched showdowns and per-combo inspection. Rebuild the optional executable locally. Multiple workers require OpenMP.
- [WebAssembly](research/solver/memory19.md) streams sorted river rows into its own memory and reuses temporary buffers. The cold native river update fuses normalization and regret updates.
- Added [OpenSolver profiling](research/solver/open19.md), 28 fixed and timed comparisons, [two independently replayed matches](research/solver/cross19.md), cold latency tests and precision checks. [Benchmarks](BENCHMARKS.md) separate native and WebAssembly results.

## 1.8.0 · 2026-12-29

- [Wide defaults](research/solver/wide.md) use packed prediction for turns with at least five configured raise sizes and raising enabled. Packed flops discount positive regrets with power 1.5. The first out-of-position pass computes the river showdown and compatible reach once per board and betting history.
- Large short packed and compact WebAssembly jobs now select 16-bit river averages automatically. This can change the final probabilities. Set `smallSums: false` to keep 32-bit strategy totals.
- [Native cold starts](research/solver/fresh18.md) add `--fresh` and `solveFreshRiverNative`. Rebuild the optional C++ executable locally. In-process WebAssembly uses faster decoding when available.
- Added [28 matched games](research/solver/stable18.md), speed and memory comparisons and [external checks](research/solver/external18.md) against GTO Lab and OpenSolver.

## 1.7.0 · 2026-12-29

- [Reduced peak memory](research/solver/memory17.md) by grouping suit-equivalent private hands on the river and returning views of completed policy tables. Added `releaseWorkspace()` and optional `smallSums`.
- [Improved packed flop training](research/solver/stable17.md) with a balanced opening prior and a specialized SIMD traversal. Updated fixed-step, timed, and compiled-package comparisons.
- Added [fresh river solves](research/solver/fresh17.md) with a soft 50 ms default, an optional reusable untrained game layout, and separate measurements for cold calls, repeated calls and fixed iteration counts.

## 1.6.0 · 2026-12-29

- Added [packed prediction](research/solver/stable16.md) in TypeScript and C++/WebAssembly for full multi-action flops. Full multi-action turns use compact averaging. Explicit predictive settings remain available.
- Reduced [setup costs](research/solver/setup16.md) by sharing board masks and building smaller lookup tables. Fused fold and showdown work and cached eligible all-in outcomes. Added [six held-out games](research/solver/unseen16.md).
- Added [river time budgets](research/solver/clock16.md), minimum work checks and [prepared Node sessions](research/solver/deadline16.md). Use `serve` for a prepared answer and `solve` to wait for a new attempt. Rebuild any optional native executable.

- Added [external policy validation](research/solver/external16.md), two commercial reference checks, a public [Pokerbots diagnostic](research/solver/coverage16.md) and repeatable throughput tests. The Node package includes 1.6 logs. The repository holds earlier archives.

## 1.5.0 · 2026-12-29

- Ported the predictive update to [wide turns and flops](research/solver/wide15.md) in TypeScript and C++/WebAssembly. Full multi-size and raise games use it by default. Use `averaging: 'refined'` for the preceding wide schedule. Added external profile scoring, a training-only budget including setup and training memory accounting.
- Made [tapered averaging](research/solver/small15.md) the high-level river default. Up to 4,096 padded hand-action cells it chooses the better guaranteed EV by seat from two running averages. Larger games keep the 1.4 predictive schedule. Rebuild optional native binaries.
- Published full-deal comparisons with poker-flopsolve, GTO Lab NumPy and GTO Lab Rust WebAssembly, including individual timings, losses, controls and reproduction scripts. Only the first two peers expose complete strategies for direct play.
- Added [2026 public bot matches and turn opening compression tests](research/solver/modern15.md), with separate competition and Hold’em results. Node archives include the 1.5 measurement logs. Earlier logs are available in the repository.

## 1.4.0 · 2026-12-29

- Changed the high-level [river default](research/solver/river14.md) to `predictive`. The TypeScript, WebAssembly and native kernels use a separate one-step forecast, longer memory for negative regrets and a seventh-power strategy average. Rebuild optional native binaries. Low-level defaults, adaptive playbooks and earlier streets are unchanged.
- Added a replay of the 23 original losses to GTO Lab, 24 unseen boards at fixed iterations and fixed clocks, a 12-configuration study, nine boards at ten budgets and eight sequence-form checks.
- Added [historical Pokerbots match runners](competition/winners/README.md) for Discard, River of Blood and Auction Hold’em. Opponent source files, policy tables and historical engines are fetched separately by pinned references.
- Bundled 1.4 river measurements in the Node archive. Older measurements and historical competition files remain in the source repository.

## 1.3.0 · 2026-12-29

- Added the [2026 competition player](competition/README.md), a C++ equity evaluator and a duplicate match runner with five pinned opponents. See the [offline results](research/solver/pokerbots13.md).
- The high-level [river solver](research/solver/river13.md) now uses `stable`. The equity-based opening reduces the largest fixed-budget errors in these tests. v1.2's `refined` remained better on average under the 500 ms clock. Rebuild the optional native binary. Low-level defaults are unchanged.
- Added an opt-in portfolio with a separate best-response check in each seat. It trains two strategies for the requested number of iterations each.
- Changed the opening prior for full multi-action [turns](research/solver/wide13.md). Full flops keep the prior used by v1.2. Compact export reduces the amount of retained policy data.
- Added [constrained opponent adaptation](research/solver/exploit13.md), including a self-play loss budget, drift detection, the `--exploit` CLI and Python's `exploit_river`. Published aggregate forecasts on public hand histories separately from the simulated EV tests.
- The package includes the new research reports. Older raw benchmark data remains in the repository and is linked from packaged documentation.

## 1.2.0 · 2026-12-29

- Changed the high-level river default to `refined`. It reduces the influence of old regrets and puts more weight on later decisions. Low-level defaults and adaptive playbook sources remain unchanged.
- Added a safeguard for longer refined river solves on TypeScript, WebAssembly and native C++. `policyIteration` identifies the returned strategy. Rebuild the optional native binary before using refined mode.
- Added `solveWideTurn`, the `--wide-turn` CLI and the Python `wide-turn` mode, with full runouts, inspection, replay and a soft clock.
- Specialized WebAssembly updates for three and four actions. Multi-size and raise-enabled full wide trees now default to refined. Pass `averaging: 'accelerated'` for the previous full-tree schedule.
- Published [controlled comparisons](BENCHMARKS.md), raw results and reproduction scripts for all three streets.

## 1.1.0 · 2026-12-29

- Added a SIMD WebAssembly backend to the full wide flop search, including shared terminal sweeps, exact suit permutations, a soft clock and independent expanded-policy replay. Sampled solves retain the TypeScript path.
- Changed full wide solves to quartic averaging and 50% negative-regret retention. Use `averaging: 'cubic'` with `backend: 'typescript'` to reproduce the older trajectory.
- Made accelerated averaging the high-level river default. The low-level APIs retain their prior defaults. Explicit adaptive averaging, playbooks, verification and historical models are still available. Rebuild the optional native binary for the new schedule.
- Added packed binary river policies for JavaScript with independent retention checks in both seats.
- Added paired wall-clock studies, fixed-iteration controls, a decision-level diagnosis, and tests of techniques reported by MIT Pokerbots teams.


## 1.0.0 · 2026-12-29

- Added portable river playbooks, export and replay checks for both EV targets, and a Python mixed-integer search for minimum consecutive mixed groups.
- Added 169-class heads-up jam/fold solving with exact all-in equity, a neural estimate for 2–20 BB and chart compression under a per-seat chip budget.
- Added a wide three-street solver with full or sampled training and exhaustive final runout evaluation.
- Added a C++17 batch solver for parallel river games, a rolling completed-hand opponent tracker and a Python wheel.
- Added a direct JSON river solve, two optional experimental schedules, and matched benchmarks against two solvers and a published bot's river policy.
- Kept existing Node package entry points, solver defaults and viewer tabs. The Compress tab opens on Playbook. Protected mix and Fewest groups remain available.

See [benchmarks](BENCHMARKS.md), [usage permission](LICENSE) and the [v1.0.0 release](https://github.com/richrichwang/riffle-engine/releases/tag/v1.0.0).

## 0.5.0

The [v0.5.0 release](https://github.com/richrichwang/riffle-engine/releases/tag/v0.5.0) introduced adaptive river comparisons, validation runs and an independent sequence-form audit.
