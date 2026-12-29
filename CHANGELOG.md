# Release history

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
