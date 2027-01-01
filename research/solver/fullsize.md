# Full-size flop trees: Riffle, postflop-solver and TexasSolver

The solver panel (`panel60.md`) and the peer comparison (`peers2.md`) use small trees: a
flop solve there is 32 updates in a fifth of a second and 20 MiB. People run solvers on
100-big-blind flop trees that take gigabytes and minutes. This file is about that size:
what Riffle's solver can and cannot hold, a harness that runs it and the two strongest free
solvers on the same big trees, what a measured run on ten fresh trees showed, and the
development run before it.

**Only the section "Measured run" is evidence.** The development run was one board per tree
shape, one observation each, on a machine shared with two other jobs. Commercial solvers are
in neither: none was bought or run.

The peers, their commits, licences, builds and the image are those of `peers2.md`.
Neither peer's code is in this repository.

## Files

| File | What it is |
|---|---|
| `scripts/fullsize-trees.mjs` | the tree shapes; writes a tree file from a board list or a seed, with every tree's size |
| `scripts/fullsize-docker.sh` | the launcher: one container, no network, four CPUs, a memory cap |
| `scripts/fullsize-linux.sh` | everything inside the container: build, write the trees out, audit, time to target, equal time, root values, tables |
| `scripts/fullsize-run.py` | audit, timed runs, checked runs, root-value comparison |
| `scripts/fullsize-riffle.mjs` | one Riffle solve in a fresh process |
| `scripts/fullsize-table.py`, `fullsize-table-test.py` | tables and their tests |
| `scripts/fullsize-run-test.py` | test of the count correction for TexasSolver |
| `scripts/peers2-tree.mjs`, `peers2-texas.mjs`, `scripts/peers2/` | reused from `peers2.md`: Riffle's tree written out for the peers, the postflop-solver adapter, the TexasSolver driver |
| `research/solver/fullsize.test.ts` | test of the solver's storage limit |

## The trees

All trees are heads-up, 100 big blinds deep before the flop, start on the flop and run to
the river. A tree is a situation (pot, stack behind, both ranges) and a bet menu for each
street in Riffle's convention: a bet is a share of the pot, a raise is the call plus a
share of the pot after the call, amounts are whole chips, a wager that passes the stack
is the stack, and a cap limits the raises on a street. "a" below is all-in.

| Shape | Situation | Pot / stack | Flop menu | Turn menu | River menu | Raises, cap |
|---|---|---|---|---|---|---|
| `TXB` medium | TexasSolver's benchmark spot | 10 / 95 | bet 100%, a | out of position: 100%, a; in position: 100% | 100%, a | 50%, a; 4 |
| `3BPM` medium | three-bet pot, postflop-solver's README situation | 200 / 900 | 60% | 60%, a | 60%, a | flop 50%; turn and river 50%, a; 2 |
| `3BPL` large | the same situation | 200 / 900 | 33%, 75% | 50%, 100%, a | 50%, 100%, a | 50%, a; 3 |
| `SRPM` medium | button opens 2.5 bb, big blind calls | 110 / 1950 (20 chips a big blind) | in position 33%; no lead | 75% | 75% | 50%; 1 |
| `SRPL` large | the same | 110 / 1950 | in position 33%, 75%; no lead | 75% | 75%; in position also a | 50%; 1 |
| `SRPX` not run | the same, two sizes a street | 110 / 1950 | in position 33%, 75% | out of position 50%; in position 50%, 100% | 50%, 100%; in position also a | flop and turn 50%; river 50%, a; 2 |

Ranges: `TXB` and the three-bet pots use the ranges their authors published
(TexasSolver's `benchmark/benchmark_texassolver.txt`, postflop-solver's
`examples/basic.rs`). The single-raised pot is a button opening range of about 42% of
hands against a big-blind calling range, written for this benchmark; both are in
`scripts/fullsize-trees.mjs`. They are plausible, not solved, ranges.

**The two README spots are approximations, not the authors' trees.**

* `TXB` keeps TexasSolver's board (Qs Jh 2h), pot, stack, ranges, pot-size bets, half-pot
  raises and all-ins. Its file gives the seat in position no all-in on the turn at all;
  Riffle's menus have one raise list for both seats, so here only that seat's turn *bet*
  is without one. Whether the rest of the tree equals the one TexasSolver builds from its
  settings (rounding, its all-in threshold, its raise limit) was not checked. All three
  solvers are given this tree, not TexasSolver's.
* `3BPM` and `3BPL` keep postflop-solver's pot, stack, both ranges and, for `3BPM`, its
  flop (Td 9d 6h). Its example starts on the turn (Qc); these start on the flop. Its menu
  is "60%, e, a" bets with "2.5x" raises, a 50% river lead and three thresholds. A
  geometric size, a raise as a multiple of the bet and the thresholds are not shares of
  the pot, so they cannot be written as a Riffle menu. Kept: the 60% bet and the all-in.

Riffle's solver can also take a tree as explicit lines, which could carry either author's
exact tree. That was not built here.

`fullsize-trees.mjs` writes a tree file from `--boards "SHAPE=cards;..."` or from
`--seed N --per-shape K` (flops drawn from the seed; a flop equal up to suits to a
development flop, to an earlier one of the file or to any board in the files named by
`--exclude` is skipped). For every tree it states the size: decisions per street,
decisions and policy entries over all runouts, live hands, and an estimate of each
solver's storage.

### Size depends on the flop

Every solver here stores one strategy per runout and merges runouts that differ only by
a swap of suits. How much that saves is decided by the flop:

| Shape | Rainbow flop | Two-tone flop | Monotone flop |
|---|---|---|---|
| `TXB` | 1,611 | 982 (its own board) | |
| `3BPM` | 1,319 | 806 (its own board) | |
| `3BPL` | 3,327 | 2,037 | 973 |
| `SRPM` | 1,483 | 905 | |
| `SRPL` | 2,872 | 1,751 | 831 |
| `SRPX` | 13,722 | | |

Estimated MiB of strategy storage in Riffle, from `fullsize-trees.mjs` (command: the
script with `--boards`, boards as in its header; blank: not computed). The estimate was
within 1% of what the solver reported on the five development trees (982 against 982 MiB
of strategy columns on `TXB`, 3,327 against 3,327 on `3BPL`).

The menus are sized to the memory this work was allowed (one container of 5 GB). That is
why the single-raised pot, where both ranges are about 450 to 500 hands, has one bet size
a street in its medium tree: the same menu costs two to three times the memory it costs
in a three-bet pot. Two sizes on every street of a single-raised pot (`SRPX`) would need
about 13.7 GB in Riffle, 14.0 GB in postflop-solver with 32-bit floats and 7.0 GB with its
16-bit compression (estimates); it was not run, and it is what many people mean by a
full-size tree.

## What Riffle's solver can hold

The native flop solver (`research/solver/wideNative.hpp`, built from `native.cpp`) was
read for every fixed limit, and then run on the five development trees.

| Limit in the code | Where | At full size |
|---|---|---|
| Tracked storage at most 2 GiB ("Tree exceeds native 2 GiB storage limit") | `Solver::account` | **Hit.** `3BPL` needs 3.26 GiB and `SRPL` 2.82 GiB on their development boards. Now an option, see below. |
| At most 200,000 decisions in the betting tree (one count for all runouts), 96 wagers along a line | `Rules::build` | Far away: the largest tree here has 542 such decisions, `SRPX` 755. |
| Work columns along one line: the sum of 3 x actions + 5 over its decisions at most 8,192 | `Rules::build` | Far away. |
| The staging that lets the workers share out the turn cards is allocated only if it fits 64 MiB; otherwise training runs on one worker | `Solver::init` | Not hit: under 1 MiB on every tree here. It would take several hundred flop lines that reach a turn. |
| River subtrees are gathered and solved in batches only when the whole tree has 2 to 32 of them | `Solver::init` | **Hit by `3BPL`** (53) and `SRPX` (56); the other four trees have 15 to 25. Above 32 every river subtree is walked on its own. A probe found no cost that stands out of the noise (below). |
| A request line at most 262,144 characters, at most 10,000 inspected decisions, at most 10,000 explicit lines, pot and stack at most 10,000,000 | `run` | Not a limit for these trees. |

Three more limits are of design, not of a constant:

* **Memory is the ceiling, and there is no smaller storage mode.** Riffle's compact
  storage took 0.82 to 0.83 of what postflop-solver takes with 32-bit floats on the five
  trees, and 1.57 to 1.63 times what postflop-solver takes with its 16-bit compression
  (own allocation figures, audit table below). A tree postflop-solver solves compressed
  in 2 GB needs about 3.2 GB in Riffle. Riffle has no 16-bit mode, no way to drop a street to
  disk and no coarser runout abstraction.
* **No exploitability during a flop solve.** The scoring step (`finalize`) rewrites the
  compact river storage in place, so a run can be scored once, at its end. Both peers can
  print their exploitability while they run and stop at a target; with Riffle a user who
  wants "solve to 0.3%" has to guess an update count or a time.
* **The clock stop overruns on big trees.** The training loop starts another update
  whenever the clock is under the budget (`while (g.t < steps && (!budget || ms() <
  budget))`). With updates of a second or more the overrun is up to one update. The
  harness works around it (Protocol); the solver was not changed.

### The one change to the solver

`wideNative.hpp` refused any tree above 2 GiB of tracked storage. The limit is now a
parameter: the native program takes `--memory-mib=N` after a wide mode and
`solveWideNative` takes `memoryMiB` (1 to 1,048,576). Without it the limit is 2 GiB and
the message is unchanged; a solve the limit allows is not changed by it. Nothing else in
the solver was touched.

Tests: `research/solver/fullsize.test.ts` (the same tree under the default, 2048, 8192
and a just-sufficient limit gives identical output apart from durations; a limit below
the tree's need is refused; bad values are rejected by the wrapper and by the program).
The solver test suite in the bench image at `daaa1b9` (this change merged with main's
fix of a crash in river batches of folds, `6089061`): 273 pass and 3 fail; on main at
`6089061`: 272 pass and the same 3 fail. Those three need the `tsx` loader, which the
image does not have, and pass on the host with it. `tsc --noEmit` passes.

Evidence, at the merged commit `daaa1b9`, four workers, one update:

| Tree | No option | `memoryMiB: 2048` | `memoryMiB: 4096` |
|---|---|---|---|
| `3BPL00` | refused: "Tree exceeds native 2 GiB storage limit" | refused, same message | runs: 3,336 MiB tracked, 3,362 MiB peak |
| `SRPL00` | refused, same message | refused, same message | runs: 2,887 MiB tracked, 2,902 MiB peak |

(The refusals: `probe-limit.sh` in the campaign's work folder, four solves through
`scripts/fullsize-riffle.mjs`. The runs: the audit rows of the development run.)

### The river batching limit, probed

`3BPL` has 53 river subtrees, over the 32 up to which the solver gathers them into
batches. A copy of the solver with that one number raised to 64 was built next to the
unchanged one and both were run on `3BPL00` for the same update counts in turn, in the
same container. The results were identical to every printed digit (exploitability and
both guaranteed values after 12 and after 20 updates), the peak memory was the same, and
the time per update was:

| Updates | Limit 32 (as shipped), s per update | Limit 64, s per update |
|---|---|---|
| 12 | 1.92, 1.31 | 1.06, 0.96 |
| 20 | 0.84, 0.81, 0.95 | 0.76, 1.02, 0.84 |

The first two pairs ran while the machine was heavily loaded, the last three when it was
calmer. Four of five pairs favour 64, by between 9% and 45%, and one favours 32 by 26%.
That is not a measurement; the solver was left as it is. It is worth one quiet run before
anyone concludes either way.

## The same game

The three checks of `peers2.md` are kept unchanged, and run before anything is measured:

1. **The tree is handed over, not re-described.** Every tree here is a Riffle street-menu
   tree. `peers2-tree.mjs` walks the tree Riffle built and writes out every decision and
   end; postflop-solver gets every bet and raise as an explicit line
   (`ActionTree::add_line`), TexasSolver gets the tree as a tree file.
2. **Each peer lists the tree back**, and both ranges hand by hand with weights. The text
   must equal Riffle's line for line and hand for hand.
3. **Uniform play has the same value.** Each seat's value, and what each seat is
   guaranteed against a best response, when every action is played equally often: four
   numbers from postflop-solver after one update, two from TexasSolver before its first.
   They must agree with Riffle's within 0.002 chips.

TexasSolver's two corrections are kept as well: the tree file scales payoffs after each
dealt card so that its runout weights give the game Riffle solves, and its suit
isomorphism is used on a tree only if the uniform-play values match with it on and its
report after four updates is the same with it on and off.

Two things are new at this size.

* Riffle's native solver builds its own tree from the menus, and the listing comes from
  the TypeScript tree builder. On small trees the panel compares the two at every
  decision. Here the audit compares the number of decisions on each street and both hand
  counts in full, and the actions at 400 decisions spread evenly over the listing.
* If Riffle cannot hold a tree, the peers are still audited: the first peer that builds it
  becomes the reference for the uniform-play values of the others.

## How strength is measured

**Every strength figure in this file is the solver's own report**: the exploitability its
own best-response code computes for its own strategy, as a percentage of the starting pot.
Nothing is re-scored in the shared evaluator. That is weaker evidence than `peers2.md`
gives, and it is a consequence of the size:

* The shared evaluator (`scripts/panel60-run.mjs`) needs the whole strategy of a solver:
  one probability for every hand, action and decision on every runout, in a file and then
  in memory as 64-bit numbers. The trees here have 182 to 452 million policy entries, so one solver's
  strategy on one tree is 1.5 to 3.6 GB in memory before anything is computed, and its
  text file is larger. Four solvers on five trees would be written and read 20 times.
* The campaign's rule for this work forbids leaving exported strategies of big trees on
  disk, and the machine had under 3 GB of disk free.

What stands in for it:

* **Small trees.** On the 20 development trees of `peers2.md` the shared evaluator
  reproduced 186 of 190 policies of the two peers within 0.002 chips plus 0.00001 of the
  pot, and the four it did not were TexasSolver with its isomorphism on, which the audit
  now switches off on such boards. The same adapter, driver and report code are used here.
  Riffle's own report is checked against the same evaluator by the solver panel.
* **Root values, on every tree** (`values.json`). A solver's report brackets the value of
  the game for a seat: at least what its strategy guarantees that seat, at most the pot
  less what it guarantees the other seat. If two solvers solve the same game and both
  reports are right, their brackets for a seat overlap. The table says for every pair of
  solvers on every tree whether they do, and whether the midpoints differ by no more than
  the sum of the two exploitabilities. A wrong best response that reports too low an
  exploitability narrows a bracket and shows up as a disagreement once two solvers are
  both close to the solution; it would not show up while either is still far from it.

What this does not catch: an error in a solver's best response that only appears on big
trees and moves both ends of its bracket together. None is known.

## Protocol

Four workers for every solver, one fresh process per observation, one container at a time.

**Audit.** Above. It also records what each solver allocates (its own figure), the peak
resident memory of the process, setup time and the time of one update.

**Time to target.** Clock at the first report at or below 1%, 0.5% and 0.3% of the pot.

* postflop-solver's own `solve` computes the exploitability every tenth update and stops at
  a target; TexasSolver's console default (`print_interval 10`, `set_accuracy`) is the
  same. Each runs once, checks every tenth update, and stops at 0.3% or when the next
  update would pass the tree's longer budget. Two clocks are recorded at every check: setup
  plus updates, and the same with the time of the checks so far. A user who watches the
  number pays the second; the first is what the solving itself took.
* Riffle has no exploitability check during a flop solve: its scoring step rewrites the
  compact river storage. It is run fresh at a ladder of update counts (8, 12, 16, 24, 32,
  48, ...) up to the target or the longer budget, and its time to a target is the clock
  of the first rung at or below it. That is an upper bound: the true crossing lies
  between two rungs, up to a third earlier.
* For every solver an equal-time run of its own that ended at or below a target sooner
  also counts.

**Equal time.** Two budgets per tree, of setup plus training, as in the panel.

* Riffle stops on its own clock. It starts another update whenever the clock is short of
  the budget, which on a tree where an update takes seconds overruns by up to one update.
  The harness therefore gives it the budget less 1.2 updates at the pace of its longest
  earlier run on the tree, and judges its clock against the full budget.
* postflop-solver is stepped with the panel's `within` rule and the hold at its averaging
  resets (`peers2.md`).
* TexasSolver cannot stop on a clock. It is given the update count that fills 95% of the
  budget at the pace of its own longest earlier run on the tree (an unmeasured solve first
  when that run was much shorter). If that solve leaves more than a fifth of the budget
  unused, or passes it, it counts as a pilot and one more solve is made with the count its
  own pace gives; only the second is kept. Its dictionary load and best-response passes
  are outside its clock, as in `peers2.md`. The correction was added after the
  development run below; the measured run is the first that used it on TexasSolver. `TEXAS_CORRECTION=0` switches it off.

A clock more than 5% over the budget loses the comparison; a crash, timeout or
out-of-memory kill is a row and a loss.

**Configurations.**

| | Riffle | postflop-solver | postflop-solver, 16-bit | TexasSolver |
|---|---|---|---|---|
| Storage | compact (as shipped) | 32-bit floats | its 16-bit compression (`allocate_memory(true)`) | 32-bit floats |
| Algorithm | as shipped | its discounted CFR | the same | `discounted_cfr` |
| Suit isomorphism | its own, on | its own, on | on | as the audit accepted it |
| Memory limit | 4,096 MiB of storage, by the new option | none | none | none |
| Build | `buildNative` | as in `peers2.md` | the same binary | as in `peers2.md` |

postflop-solver's 16-bit mode is a separate, labelled configuration. Riffle has no
counterpart to it.

At its default storage limit Riffle refuses both large trees. The container is capped at
5 GB for every solver in the development run and at 7 GiB in the measured one.

## Running it

    scripts/fullsize-docker.sh REPO POSTFLOP TEXAS TREES.json OUT COMMIT [HARNESS]

`REPO` is a clone holding the Riffle commit to measure (`COMMIT`) and the commit with
these scripts (`HARNESS`, default `bench-full`); `POSTFLOP` and `TEXAS` are the peers'
sources at the pinned commits; all are mounted read-only into `riffle-bench-peers:1`,
which runs without network on four CPUs. `OUT` receives `environment.txt`, `steps.log`,
`audit.ndjson`, `trajectory.ndjson`, `raw.ndjson`, `calibration.ndjson`, `values.json`,
`tables.md` and the three binaries. The same command resumes a stopped run; a folder
holds the results of one Riffle commit only. `IDS`, `ENGINES`, `STEPS`, `REPEATS`,
`RIFFLE_MEMORY_MIB`, `MEMORY` and `TEXAS_CORRECTION` are environment variables; a tree
file that is not a development file needs `MEASURE_PANEL=1`.

Tree files:

    node --import tsx scripts/fullsize-trees.mjs --development > dev.json
    node --import tsx scripts/fullsize-trees.mjs --boards "3BPM=Ks 7d 2c;SRPL=9h 8h 3c" > trees.json
    node --import tsx scripts/fullsize-trees.mjs --seed N --per-shape 2 --exclude A.json,B.json > fresh.json

The sizes go to the standard error stream. `--seed` was checked to run (two flops a shape,
ten trees); the measured run used such a file.

**How long a run takes.** Nearly all of it is fixed by the budgets. Per tree and repeat:
the audit (one to four minutes), three checked runs of at most the longer budget,
Riffle's ladder (about two to three times the longer budget in all), and four solvers at
both budgets. In the development run a medium tree took about 26
minutes and a large tree about 50 (three medium trees in 58 minutes with the peers' audit
and two trees' checked runs already done; two large trees in 88 minutes with the peers'
audit already done), plus about four minutes of building once. The count correction for
TexasSolver can add one more solve per TexasSolver cell: at most 4.5 minutes a medium tree
and 9 a large one. A file with one flop per shape is therefore about three and a half
hours alone on the machine, two flops per shape about seven (the measured run took five). Each further repeat of the
equal-time step (`REPEATS`) adds 10 minutes a medium tree and 20 a large one.

The container's 5 GB is tight for TexasSolver on a rainbow `3BPL` flop (peak 4,876 MiB
here). On another rainbow flop with a few more live hands it may be killed for memory;
that would be a result of the cap, not of the solver. `MEMORY=7g` avoids it where the
machine allows.

## Measured run

Run once, on 2027-01-01 from 09:22 to 14:21 UTC, on a plan and ten trees frozen before any
solver saw them: two fresh flops per shape, tree seed 2027010255, none sharing a flop (up to
suit relabelling) with an earlier tree. Riffle at `daaa1b9`, harness `dcebf95`, four workers,
`--cpus 4`, `MEMORY=7g`, no network, one observation per cell, solver order rotated. No other
container ran; other programs on the host used about 2.3 of its 10 cores at the start. Host
load was recorded at the start and the end, not in between. Strength is each solver's own
report, in % of the starting pot, and was not re-scored.

**Longer budget (the primary result: Riffle against postflop-solver in 32-bit).**

| Tree | Budget, s | Riffle | postflop-solver | 16-bit | TexasSolver | postflop-solver / Riffle |
|---|---|---|---|---|---|---|
| TXB01 | 120 | 0.076 | 0.252 | 0.276 | 4.180 | 3.3 |
| TXB02 | 120 | 0.028 | 0.120 | 0.137 | 3.339 | 4.3 |
| 3BPM01 | 120 | 0.013 | 0.075 | 0.058 | 1.596 | 5.9 |
| 3BPM02 | 120 | 0.012 | 0.053 | 0.062 | 1.393 | 4.4 |
| SRPM01 | 120 | 0.036 | 0.098 | 0.107 | 1.485 | 2.7 |
| SRPM02 | 120 | 0.014 | 0.038 | 0.040 | 1.004 | 2.7 |
| 3BPL01 | 240 | 0.127 | 0.609 | 0.583 | 7.203 | 4.8 |
| 3BPL02 | 240 | 0.149 | 1.025 | 1.120 | 7.743 | 6.9 |
| SRPL01 | 240 | 0.076 | 0.304 | 0.295 | 2.082 | 4.0 |
| SRPL02 | 240 | 0.009 | 0.035 | 0.034 | 3.981 | 4.0 |

Riffle won 10, tied 0 and lost 0 of the ten trees (a tie is within 0.01 point of pot). The
record is the same 10-0-0 at the shorter budget (30 s medium, 60 s large), against the
16-bit configuration, and against TexasSolver. At the shorter budget postflop-solver's
report is 2.5 to 7.1 times Riffle's.

* **Pace.** In equal time Riffle made 1.6 to 2.3 times postflop-solver's updates. Taking
  only each solver's fastest stretch on a tree, which host load affects least, Riffle's
  update is 1.7 to 2.0 times as fast on every tree.
* **Time to 0.3% of pot.** Riffle reached it on all ten trees inside the longer budget;
  postflop-solver on seven, its 16-bit configuration on eight, TexasSolver on none (nor
  0.5% or 1%). On the seven, postflop-solver took 1.5 to 2.2 times Riffle's time. Riffle's
  time is an upper bound from a ladder of fresh runs.
* **Memory: postflop-solver's 16-bit mode is clearly better.** Its peak is 0.61 to 0.63 of
  Riffle's, for about the same strength as its own 32-bit mode. In 32-bit it needs 1.20 to
  1.21 times Riffle's peak; TexasSolver 1.4 to 5.1 times. Everything fitted in 7 GiB.
* **Checks.** All 40 audits accepted. 80 of 80 equal-time runs and 126 of 126 checked or
  ladder runs ended normally; none was more than 5% over its budget (the worst, TexasSolver
  on 3BPL01, 4.3%). Root values agree in all 60 solver pairs. The unexplained development
  outlier (postflop-solver on SRPL00) did not recur. The TexasSolver count correction ran
  against the real solver here for the first time and kept every run within the 5% allowance.
* **Against postflop-solver's interest.** On TXB02 the hold at its averaging resets stopped
  it at 101 of 120 s and 26 of 30 s (16-bit: 105 and 27). Its pace also varied by up to 2.2
  times within a large tree (Riffle's by up to 2.0), which points to host load. By estimate
  neither accounts for the gap on those trees; no rerun was made to prove it.

Limits: ten trees, one observation each, one arm64 machine, four workers, this benchmark's
ranges and menus, no tree above about 4.4 GiB in postflop-solver's 32-bit mode, no commercial
solver. Nothing is claimed
beyond these ten trees.

## Development run

**Development, machine not quiet.** One flop per shape, one observation per cell, four
workers, `--cpus 4 --memory 5g` (the container's `cpu.max` was 400000/100000). Riffle at
`daaa1b9` (this branch merged with main `6089061`), built in the container by the
launcher; harness at the same commit; postflop-solver `9d1509f`, TexasSolver `02c8021`.
2027-01-01, 02:54 to 05:27 UTC, in two starts of the launcher (the three medium trees,
then the two large ones) into one folder.

The machine was shared with two other jobs throughout. The host's one-minute load average
(ten cores) was between 21 and 270 while the medium trees ran (median 105 during their
time-to-target step, 57 during their equal-time step) and between 9 and 55 while the large
trees ran (median about 13). Timings of the medium trees in particular are not
reproducible, and **no timing in these tables is evidence of speed**. What does not
depend on the load: memory, update counts, and the exploitability after a given number
of updates.

The tables below were written again from the recorded rows after the run, by
`fullsize-table.py` as it now is: the first version counted an equal-time run toward a
time to target for Riffle only, which was unfair to the peers; now it counts for every
solver. No row changed.

Three more things to know before reading the tables:

* The peers' audit rows, and the peers' checked runs on `TXB00` and `3BPM00`, were made
  an hour or two before Riffle's, in an earlier start under a different load (Riffle was
  rerun after the merge of main; the peers did not change). In the audit table the column
  "One update" is therefore not comparable between Riffle and the peers, and on those two
  trees neither is the time to a target. The equal-time rows of one tree and budget were
  made one after another and are the closest thing to a like-for-like timing here.
* TexasSolver's update counts were sized from paces measured under a different load. It
  used 26% to 82% of the budget in eight equal-time cells and ran 36% and 39% over in two
  (both losses by the rule). Its checked runs stopped at 33% to 129% of the cap. The
  count correction described under Protocol was added because of this and was not part
  of this run.
* One postflop-solver observation is an outlier that was not explained: on `SRPL00` at
  240 s, 32-bit, it made 10 updates in 196 s, against 172 updates in 239 s in its checked
  run on the same tree an hour earlier and 133 updates by its 16-bit configuration
  minutes before. It is the last observation of the run; another job may have started.
  It stays in the tables and should not be read as postflop-solver's speed.

### Trees

| Tree | Board | Pot / stack | Hands | Decisions flop / turn / river | Over all runouts | Policy entries | Stored after suit merging | Turn / river subtrees |
|---|---|---|---|---|---|---|---|---|
| TXB00 (medium) | Qs Jh 2h | 10 / 95 | 225 x 310 | 16 / 59 / 160 | 379,227 | 222 M | 135 M | 7 / 25 |
| 3BPM00 (medium) | Td 9d 6h | 200 / 900 | 180 x 265 | 8 / 62 / 158 | 374,662 | 182 M | 111 M | 7 / 25 |
| 3BPL00 (large) | Ah 8s 4d | 200 / 900 | 172 x 258 | 22 / 128 / 392 | 928,278 | 452 M | 452 M | 11 / 53 |
| SRPM00 (medium) | Ks 7d 2c | 110 / 1950 | 463 x 505 | 4 / 18 / 86 | 203,158 | 208 M | 208 M | 3 / 15 |
| SRPL00 (large) | Jc 8h 5s | 110 / 1950 | 443 x 501 | 6 / 30 / 163 | 384,852 | 397 M | 397 M | 5 / 25 |

### Audit, memory and one update (development, machine not quiet)

| Tree | Solver | Audit | Uniform-play difference, chips | Solver's own allocation figure, MiB | Peak after the audit run, MiB | Setup, s | One update, s |
|---|---|---|---|---|---|---|---|
| TXB00 | Riffle | ok |  | 992 | 1,002 | 6.5 | 0.66 |
| TXB00 | postflop-solver | ok | 0.00001 | 1,206 | 1,210 | 0.1 | 0.93 |
| TXB00 | postflop-solver, 16-bit | ok | 0.00001 | 624 | 628 | 0.1 | 0.66 |
| TXB00 | TexasSolver | ok (isomorphism on) | 0.00027 |  | 1,560 | 0.0 | 3.38 |
| 3BPM00 | Riffle | ok |  | 813 | 825 | 0.5 | 0.39 |
| 3BPM00 | postflop-solver | ok | 0.00035 | 996 | 999 | 0.1 | 0.92 |
| 3BPM00 | postflop-solver, 16-bit | ok | 0.00035 | 518 | 522 | 0.1 | 0.50 |
| 3BPM00 | TexasSolver | ok (isomorphism off) | 0.00051 |  | 2,083 | 0.0 | 2.75 |
| 3BPL00 | Riffle | ok |  | 3,336 | 3,362 | 1.8 | 0.95 |
| 3BPL00 | postflop-solver | ok | 0.00024 | 4,035 | 4,039 | 0.1 | 3.53 |
| 3BPL00 | postflop-solver, 16-bit | ok | 0.00024 | 2,098 | 2,102 | 0.1 | 2.74 |
| 3BPL00 | TexasSolver | ok (isomorphism off) | 0.00073 |  | 4,876 | 0.1 | 16.32 |
| SRPM00 | Riffle | ok |  | 1,499 | 1,513 | 4.0 | 1.18 |
| SRPM00 | postflop-solver | ok | 0.00038 | 1,834 | 1,837 | 0.2 | 2.06 |
| SRPM00 | postflop-solver, 16-bit | ok | 0.00038 | 935 | 939 | 0.2 | 1.54 |
| SRPM00 | TexasSolver | ok (isomorphism off) | 0.00055 |  | 2,417 | 0.0 | 5.45 |
| SRPL00 | Riffle | ok |  | 2,887 | 2,902 | 0.6 | 0.76 |
| SRPL00 | postflop-solver | ok | 0.00083 | 3,477 | 3,480 | 0.4 | 10.49 |
| SRPL00 | postflop-solver, 16-bit | ok | 0.00083 | 1,771 | 1,775 | 0.4 | 9.69 |
| SRPL00 | TexasSolver | ok (isomorphism off) | 0.00105 |  | 4,334 | 0.3 | 48.20 |

### Seconds per update (development, machine not quiet)

Over every run and every stretch between two checks (four updates or more), setup left out.

| Tree | Solver | Fastest stretch | Slowest stretch | Stretches |
|---|---|---|---|---|
| TXB00 | Riffle | 0.35 | 1.18 | 11 |
| TXB00 | postflop-solver | 1.29 | 3.47 | 7 |
| TXB00 | postflop-solver, 16-bit | 1.13 | 2.60 | 7 |
| TXB00 | TexasSolver | 5.85 | 9.00 | 3 |
| 3BPM00 | Riffle | 0.32 | 1.12 | 11 |
| 3BPM00 | postflop-solver | 0.59 | 1.41 | 12 |
| 3BPM00 | postflop-solver, 16-bit | 0.89 | 2.30 | 12 |
| 3BPM00 | TexasSolver | 4.39 | 10.39 | 2 |
| 3BPL00 | Riffle | 0.86 | 1.13 | 12 |
| 3BPL00 | postflop-solver | 1.49 | 2.17 | 16 |
| 3BPL00 | postflop-solver, 16-bit | 1.47 | 2.14 | 16 |
| 3BPL00 | TexasSolver | 8.94 | 14.50 | 3 |
| SRPM00 | Riffle | 0.43 | 2.44 | 11 |
| SRPM00 | postflop-solver | 0.79 | 2.00 | 10 |
| SRPM00 | postflop-solver, 16-bit | 0.82 | 2.63 | 7 |
| SRPM00 | TexasSolver | 2.99 | 10.02 | 2 |
| SRPL00 | Riffle | 0.67 | 1.27 | 12 |
| SRPL00 | postflop-solver | 1.23 | 19.47 | 19 |
| SRPL00 | postflop-solver, 16-bit | 1.16 | 1.78 | 20 |
| SRPL00 | TexasSolver | 6.57 | 10.51 | 3 |

### Equal time (development, machine not quiet)

| Tree | Budget, s | Solver | Updates | Clock, s | % of pot | Peak, MiB | Note |
|---|---|---|---|---|---|---|---|
| TXB00 | 30 | Riffle | 42 | 28.9 | 2.933 | 1,002 |  |
| TXB00 | 30 | postflop-solver | 22 | 29.6 | 25.984 | 1,210 |  |
| TXB00 | 30 | postflop-solver, 16-bit | 22 | 29.0 | 26.531 | 628 |  |
| TXB00 | 30 | TexasSolver | 3 | 22.5 | 145.817 | 1,560 |  |
| TXB00 | 120 | Riffle | 165 | 119.6 | 0.213 | 1,002 |  |
| TXB00 | 120 | postflop-solver | 91 | 117.8 | 0.853 | 1,210 |  |
| TXB00 | 120 | postflop-solver, 16-bit | 105 | 118.6 | 0.638 | 628 |  |
| TXB00 | 120 | TexasSolver | 15 | 98.8 | 29.711 | 1,560 |  |
| 3BPM00 | 30 | Riffle | 57 | 29.5 | 1.012 | 824 |  |
| 3BPM00 | 30 | postflop-solver | 30 | 29.2 | 6.276 | 999 |  |
| 3BPM00 | 30 | postflop-solver, 16-bit | 32 | 29.0 | 5.918 | 522 |  |
| 3BPM00 | 30 | TexasSolver | 2 | 11.0 | 106.481 | 2,083 |  |
| 3BPM00 | 120 | Riffle | 372 | 119.6 | 0.038 | 824 |  |
| 3BPM00 | 120 | postflop-solver | 201 | 118.7 | 0.197 | 999 |  |
| 3BPM00 | 120 | postflop-solver, 16-bit | 133 | 119.1 | 0.267 | 522 |  |
| 3BPM00 | 120 | TexasSolver | 10 | 44.0 | 26.301 | 2,083 |  |
| 3BPL00 | 60 | Riffle | 65 | 59.3 | 1.883 | 3,362 |  |
| 3BPL00 | 60 | postflop-solver | 34 | 56.9 | 10.326 | 4,039 |  |
| 3BPL00 | 60 | postflop-solver, 16-bit | 37 | 58.8 | 8.964 | 2,102 |  |
| 3BPL00 | 60 | TexasSolver | 5 | 44.8 | 79.149 | 4,876 |  |
| 3BPL00 | 240 | Riffle | 216 | 238.9 | 0.167 | 3,362 |  |
| 3BPL00 | 240 | postflop-solver | 140 | 235.9 | 0.586 | 4,039 |  |
| 3BPL00 | 240 | postflop-solver, 16-bit | 109 | 233.2 | 0.935 | 2,102 |  |
| 3BPL00 | 240 | TexasSolver | 23 | 333.7 | 15.612 | 4,876 | 39% over budget |
| SRPM00 | 30 | Riffle | 56 | 29.4 | 1.457 | 1,513 |  |
| SRPM00 | 30 | postflop-solver | 33 | 28.4 | 3.306 | 1,838 |  |
| SRPM00 | 30 | postflop-solver, 16-bit | 25 | 28.4 | 7.476 | 939 |  |
| SRPM00 | 30 | TexasSolver | 2 | 7.8 | 166.154 | 2,417 |  |
| SRPM00 | 120 | Riffle | 280 | 119.7 | 0.086 | 1,513 |  |
| SRPM00 | 120 | postflop-solver | 150 | 118.3 | 0.177 | 1,837 |  |
| SRPM00 | 120 | postflop-solver, 16-bit | 145 | 119.0 | 0.189 | 940 |  |
| SRPM00 | 120 | TexasSolver | 11 | 32.9 | 29.865 | 2,417 |  |
| SRPL00 | 60 | Riffle | 65 | 60.0 | 1.581 | 2,902 |  |
| SRPL00 | 60 | postflop-solver | 32 | 57.6 | 8.399 | 3,481 |  |
| SRPL00 | 60 | postflop-solver, 16-bit | 38 | 58.1 | 5.585 | 1,775 |  |
| SRPL00 | 60 | TexasSolver | 7 | 46.0 | 70.479 | 4,334 |  |
| SRPL00 | 240 | Riffle | 187 | 239.4 | 0.217 | 2,902 |  |
| SRPL00 | 240 | postflop-solver | 10 | 196.0 | 88.684 | 3,480 |  |
| SRPL00 | 240 | postflop-solver, 16-bit | 133 | 237.3 | 0.508 | 1,775 |  |
| SRPL00 | 240 | TexasSolver | 31 | 325.8 | 8.603 | 4,334 | 36% over budget |

Riffle's record at equal time (win / tie / loss; a tie is within 0.01 point; a failed or over-budget run loses):

| Against | Budget | Win | Tie | Loss | Neither finished |
|---|---|---|---|---|---|
| postflop-solver | shorter budget | 5 | 0 | 0 | 0 |
| postflop-solver | longer budget | 5 | 0 | 0 | 0 |
| postflop-solver, 16-bit | shorter budget | 5 | 0 | 0 | 0 |
| postflop-solver, 16-bit | longer budget | 5 | 0 | 0 | 0 |
| TexasSolver | shorter budget | 5 | 0 | 0 | 0 |
| TexasSolver | longer budget | 5 | 0 | 0 | 0 |

### Time to target (development, machine not quiet)

Clock (setup + updates) of the first report at or below the target; in brackets the same with the time of the solver's own checks included. An equal-time run of the same solver that ended at or below the target sooner counts too; "Best reached" and "Last report" are of the checked run or ladder alone.

| Tree | Solver | 1% | 0.5% | 0.3% | Best reached, % | Last report at, s | How |
|---|---|---|---|---|---|---|---|
| TXB00 | Riffle | 70.8 s (96 updates) | 119.6 s (165 updates) | 119.6 s (165 updates) | 0.326 | 125.6 | fresh runs at a ladder of update counts |
| TXB00 | postflop-solver | 117.8 s (91 updates) | not reached | not reached | 4.378 | 113.6 | one run, checked every tenth update |
| TXB00 | postflop-solver, 16-bit | 118.6 s (105 updates) | not reached | not reached | 2.702 | 117.2 | one run, checked every tenth update |
| TXB00 | TexasSolver | not reached | not reached | not reached | 19.669 | 154.4 | one run, checked every tenth update |
| 3BPM00 | Riffle | 39.2 s (64 updates) | 60.4 s (96 updates) | 55.7 s (128 updates) | 0.238 | 55.7 | fresh runs at a ladder of update counts |
| 3BPM00 | postflop-solver | 98.7 s [108.9] (80 updates) | 118.7 s (201 updates) | 118.7 s (201 updates) | 0.457 | 119.4 | one run, checked every tenth update |
| 3BPM00 | postflop-solver, 16-bit | 96.4 s [104.9] (80 updates) | 119.1 s (133 updates) | 119.1 s (133 updates) | 0.503 | 118.8 | one run, checked every tenth update |
| 3BPM00 | TexasSolver | not reached | not reached | not reached | 23.061 | 114.3 | one run, checked every tenth update |
| 3BPL00 | Riffle | 108.0 s (96 updates) | 111.0 s (128 updates) | 194.3 s (192 updates) | 0.207 | 194.3 | fresh runs at a ladder of update counts |
| 3BPL00 | postflop-solver | 186.8 s [204.1] (110 updates) | not reached | not reached | 0.594 | 237.0 | one run, checked every tenth update |
| 3BPL00 | postflop-solver, 16-bit | 185.2 s [202.0] (110 updates) | not reached | not reached | 0.582 | 237.4 | one run, checked every tenth update |
| 3BPL00 | TexasSolver | not reached | not reached | not reached | 31.107 | 107.3 | one run, checked every tenth update |
| SRPM00 | Riffle | 68.9 s (96 updates) | 82.0 s (128 updates) | 119.7 s (280 updates) | 0.319 | 82.0 | fresh runs at a ladder of update counts |
| SRPM00 | postflop-solver | 86.3 s [93.6] (60 updates) | 118.3 s (150 updates) | 118.3 s (150 updates) | 0.662 | 118.1 | one run, checked every tenth update |
| SRPM00 | postflop-solver, 16-bit | 119.0 s (145 updates) | 119.0 s (145 updates) | 119.0 s (145 updates) | 1.246 | 118.5 | one run, checked every tenth update |
| SRPM00 | TexasSolver | not reached | not reached | not reached | 29.865 | 110.4 | one run, checked every tenth update |
| SRPL00 | Riffle | 64.7 s (96 updates) | 94.1 s (128 updates) | 140.5 s (192 updates) | 0.207 | 140.5 | fresh runs at a ladder of update counts |
| SRPL00 | postflop-solver | 138.5 s [151.1] (100 updates) | 193.6 s [211.4] (140 updates) | not reached | 0.313 | 238.8 | one run, checked every tenth update |
| SRPL00 | postflop-solver, 16-bit | 127.4 s [138.7] (100 updates) | 176.8 s [192.4] (140 updates) | 224.3 s [244.0] (180 updates) | 0.291 | 224.3 | one run, checked every tenth update |
| SRPL00 | TexasSolver | not reached | not reached | not reached | 39.942 | 78.7 | one run, checked every tenth update |

### Root values

| Tree | Solvers | Verdict | Bracket midpoints differ by, % of pot | Sum of the two exploitabilities, % of pot |
|---|---|---|---|---|
| 3BPL00 | Riffle / postflop-solver | agree | 0.1250 | 0.7529 |
| 3BPL00 | Riffle / postflop-solver, 16-bit | agree | 0.1168 | 0.7493 |
| 3BPL00 | Riffle / TexasSolver | agree | 1.4824 | 15.7794 |
| 3BPL00 | postflop-solver / postflop-solver, 16-bit | agree | 0.0082 | 1.1675 |
| 3BPL00 | postflop-solver / TexasSolver | agree | 1.3573 | 16.1976 |
| 3BPL00 | postflop-solver, 16-bit / TexasSolver | agree | 1.3655 | 16.1940 |
| SRPL00 | Riffle / postflop-solver | agree | 0.0172 | 0.5201 |
| SRPL00 | Riffle / postflop-solver, 16-bit | agree | 0.0197 | 0.4980 |
| SRPL00 | Riffle / TexasSolver | agree | 0.1959 | 8.8101 |
| SRPL00 | postflop-solver / postflop-solver, 16-bit | agree | 0.0025 | 0.6039 |
| SRPL00 | postflop-solver / TexasSolver | agree | 0.1787 | 8.9160 |
| SRPL00 | postflop-solver, 16-bit / TexasSolver | agree | 0.1763 | 8.8938 |

### Failures and overruns (development, machine not quiet)

* 3BPL00 TexasSolver timed 240 s: over budget. clock 333.7 s
* SRPL00 TexasSolver timed 240 s: over budget. clock 325.8 s

### What the development run shows

Measured, on one flop per shape on a shared machine:

* **Riffle solved every tree.** All 62 Riffle solves at `daaa1b9` (5 audit, 47 ladder,
  10 equal-time) ended normally, and so did the 26 made before the merge of main's crash
  fix (5 audit, 21 ladder, with the pre-merge solver; not in the tables): no crash,
  timeout or memory kill before or after. The two large trees run only with the new
  storage option.
* **Memory.** Riffle 813 to 3,336 MiB of storage; postflop-solver 1.20 to 1.22 times that
  with 32-bit floats and 0.61 to 0.64 of it with 16-bit compression; TexasSolver's peak
  1.5 to 2.5 times Riffle's peak.
* **Equal time.** Riffle's own report was the lowest in all ten cells against each peer.
  postflop-solver's report was 2.1 to 8.9 times Riffle's (nine cells; the outlier cell
  aside), its 16-bit configuration's 2.2 to 9.0 times, TexasSolver's 40 to 690 times.
* **Where the lead comes from.** Riffle made 1.5 to 2.1 times as many updates as
  postflop-solver in the same time (1.4 to 2.8 against its 16-bit configuration), and 7 to
  14 times as many as TexasSolver. Per update the two converge about equally at this
  size: the first report at or below 1% came after 64 to 96 updates for Riffle (ladder
  rungs) and after 60 to 110 for postflop-solver (checks every tenth update, or the end of
  an equal-time run) on the five trees.
  The large per-update advantage Riffle shows on small trees was not seen here.
* **Time to target.** Within the longer budget Riffle got to 0.3% or below on all five
  trees; postflop-solver on two in 32-bit (`3BPM00`, `SRPM00`) and on three in 16-bit
  (those and `SRPL00`). On the two large trees, whose runs were made in one start: 1%
  after 108 s and 65 s for Riffle against 187 s and 139 s for postflop-solver; 0.3%
  after 194 s and 141 s for Riffle, and after 224 s for postflop-solver's 16-bit
  configuration on `SRPL00` only.
* **Root values.** Every pair of solvers agreed on every tree. Between Riffle and
  postflop-solver, both below 0.6% of the pot, the bracket midpoints differ by 0.01% to
  0.13% of the pot.

Not shown by it: anything about other flops, about a quiet machine, about more than four
workers, or about trees above 4 GB. One flop per shape is an anecdote, not a sample.

## Limits found in the peers

**postflop-solver.** It built and solved all five trees in both configurations, with no
failure. Its 32-bit storage was 1.20 to 1.22 times Riffle's, its 16-bit storage 0.61 to
0.64 of Riffle's (own allocation figures). This file's size estimate for it
(`fullsize-trees.mjs`) came out 15% to 18% below what it allocated, so the `SRPX` figures
above for postflop-solver are that much too low; the estimate for Riffle was within 1%.
Its exploitability check is not free: one check took 1.1 to 2.2 s on these
trees, 8% to 9% of a run when made every tenth update.

**TexasSolver.** It built and solved all five trees, with the most memory of the three
and the slowest updates by a wide margin. Three things limit the comparison:

* *Isomorphism.* The rule from `peers2.md` (uniform-play values within 0.002 chips with
  it on, and the same report after four updates with it on and off) kept it on for `TXB00`
  only. On the other four trees the values with it on were off by 0.004 to 0.012 chips.
  That is 0.003% to 0.011% of the pot, far below any target here, but more than the 0.0005
  to 0.0011 chips measured with it off, and the rule is in chips. Three of those four
  flops are rainbow, where its peak memory was the same either way (4,920 against 4,876
  MiB on `3BPL00`), so nothing was lost. The fourth is `3BPM00` (two-tone): 1,309 MiB and
  2.0 s for the audit update with it on, 2,083 MiB and 2.7 s with it off. On `TXB00`, where
  it stayed on, switching it off would have cost 2,497 against 1,560 MiB and 3.9 against
  2.0 s an update. TexasSolver on two-tone and monotone flops is therefore measured at up
  to 1.6 times the memory and about 1.4 to 1.9 times the time per update of a configuration
  that this audit rejects for a difference far smaller than the strength targets. Its gap
  to the other two solvers here is several times larger than that.
* *No clock stop.* It is given an update count sized from its own earlier pace. When the
  machine's load changes between the pace run and the timed run, it stops early or late.
  In the development run it used between 26% and 139% of its budgets.
* *Its runout weights.* As in `peers2.md`, its tree file is compensated so that it solves
  the game Riffle solves; without that it solves a slightly different game on every flop
  tree.

## What cannot be compared

* **The authors' exact README trees.** Both are approximated (see The trees). TexasSolver's
  published figures for its benchmark (its README: 172 s and 1,600 MB to 0.275% for
  itself, 242 s and 492 MB to 0.29% for PioSolver, on its authors' machine and tree) are
  therefore not comparable with any number here, and nothing here is a statement about
  PioSolver or any other commercial solver.
* **Re-scored strength.** Own reports only, with the root-value cross-check.
* **Time to a target, like for like.** The peers are checked during one run; Riffle
  cannot be, and gets a ladder of fresh runs, whose crossing is an upper bound.
* **Trees above about 4 GB.** `SRPX`, two sizes on every street of a single-raised pot,
  was not run by any solver: it needs about 13.7 GB in Riffle and more in
  postflop-solver's 32-bit mode; the machine gives a container 5 GB. postflop-solver's
  16-bit mode would need roughly 8.5 GB. On a 16 GB machine that tree is open to
  postflop-solver compressed and to nothing in Riffle.
* **Memory, like for like.** Riffle and postflop-solver report what they allocate;
  TexasSolver does not, so its column is the peak of the process. Peaks include each
  program's other memory and are not the same quantity as the allocation figures.
* **Many-core machines.** Everything is four workers on a ten-core laptop chip (four fast
  cores). How the three scale beyond four workers was not looked at.

## Limits of this work

* The measured run has two boards per shape and one observation per cell, so it gives no
  spread for a cell. The development run has one board per shape on a shared machine.
* The trees are Riffle's menu trees handed to the peers. A tree built by each peer from
  its own settings might suit that peer better; the README spots are approximations.
* The single-raised-pot ranges were written for this benchmark, not solved.
* The audit compares Riffle's native tree with the listed tree by counts and a sample of
  400 decisions, not decision by decision.
* The storage limit option is tested on a small tree and exercised on the two large
  trees; no test in the suite builds a tree above 2 GiB, because the suite could not
  afford it.
* Riffle's ladder and the peers' checked runs were not run at the same moments; on a
  shared machine that alone can move a time to target by a factor of two or more.
* The three tests that fail in the bench image for lack of the `tsx` loader were run on
  the host. The whole suite (`npm test`, 288 tests) and the other nine steps of the
  repository's clean Linux check pass on `2a23049`.
