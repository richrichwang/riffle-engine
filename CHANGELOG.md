# Release history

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
