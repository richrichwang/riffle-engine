# The 60-tree solver panel

December 30, 2026

This page describes a test that has been written and frozen but **not run**. It reports no comparison between Riffle and any other solver. The panel trees have never been given to a solver. Only pilot trees, drawn by the same generator from a different seed, have been solved, and only to size the trees and prove the tools work.

## The panel

[`scripts/panel60-fixtures.py`](../../scripts/panel60-fixtures.py) writes 60 trees and 20 reserves from a fixed seed. It runs no solver.

| | weston/OpenSolver | poker-flopsolve |
|---|---|---|
| Flops | 15 | 15 |
| Turns | 15 | 15 |
| Reserve, in order of use | 5 flops, 5 turns | 5 flops, 5 turns |
| Workers | 4 | 1 |
| Fixed work | 32 flop updates, 48 turn updates | 20 flop updates, 56 turn updates |
| Common clock, setup included | 3 s flop, 1 s turn | 4 s both |

One update covers both seats.

Each group of 15 has five boards from each of three textures: rainbow, suited and paired flops (one suited flop in each group is a single suit); unpaired, three-to-a-suit and paired turns. Stacks run from 0.75 to 3 pots on flops and 1 to 6 pots on turns. Pots run from 128 to 768 chips. Both seats hold weighted ranges with at least two fractional weights each. Every tree has at least one raise and at least one decision with more than one bet or raise size. Bet menus are drawn separately for each street and each seat.

A flop or turn is excluded if any tracked text file in the repository names a board that starts with it, or with a board equal to it after relabeling suits. That covers every archived flop and turn fixture and the opening cards of every archived river, 1,759 boards in all. Three panel flops do occur as later cards of an archived river board, which is not the same game. No two trees in the file share a board up to suit relabeling, and no pilot tree shares one with the panel.

### Exact sizes

Every tree is a street-menu tree in Riffle's convention. The generator walks each candidate with exact fractions and rejects it unless every bet and raise is a whole number of chips before any rounding and no raise needs lifting to the minimum raise. Two sizes may coincide only when both reach the stack. Solvers therefore cannot disagree about rounding. OpenSolver takes cumulative wager lines, so its 30 trees also carry the same tree written as lines.

### Size limits

These came from pilot trees only. Memory was never the constraint: the largest peak in any pilot run was 194 MiB on a 16 GB machine.

| Street | Decisions over all runouts | Policy entries | Live hands per seat |
|---|---|---|---|
| Flop | 12,000 to 130,000 | at most 13 million | 45 to 90 |
| Turn | 400 to 16,000 | at most 4 million | 80 to 170 |

A policy entry is one hand at one action at one decision on one runout. The flop ceiling matches the archived [menu20](menu20.md) flops. A pilot flop of 26.6 million entries completed two to five updates in four seconds on a busy machine and overran the budget by 8% to 31%, so trees that large would turn the timed protocol into a test of the stop rule. Flops deeper than three pots did not fit: no draw at five pots passed in 4,000 attempts.

The pilot machine was running unrelated heavy jobs throughout. Its timings are not evidence of anything except that the tools run.

### Reserve rule

A panel tree may be replaced only for an incompatibility found by the structural audit before any measurement, and only by the lowest-numbered unused reserve of the same peer and street. The scorer enforces the order and requires a reason. Crashes, timeouts and out-of-memory failures during measured runs are results. They stay in the denominator.

## The tools

| File | What it does |
|---|---|
| [`scripts/panel60-run.mjs`](../../scripts/panel60-run.mjs) `validate` | Builds every tree in Riffle and in poker-flopsolve without solving, compares them node by node with the generator's counts and the wager lines, and checks cards, weights, budgets and duplicates |
| `run` | Measures Riffle v3.0.0, the candidate and poker-flopsolve. One fresh process per observation, five repeats, order rotated, one NDJSON row each |
| `score` | Recomputes each observed policy at its recorded update count and scores it in the shared evaluator |
| `ladder` | Fixed-work runs at doubling update counts from 8, for time to 0.1% of pot. The answer is the first rung that reaches it, so it can overstate the true time by up to a factor of two |
| [`scripts/panel60-open.py`](../../scripts/panel60-open.py) | The OpenSolver arm for x86-64 Linux: pinned commit, source fingerprint, one-update audit, then the same measurement with four workers. **Never run** |
| [`scripts/panel60-score.py`](../../scripts/panel60-score.py) | Turns the rows into one verdict per check: pass, fail or unverified |
| [`scripts/panel60-score-test.py`](../../scripts/panel60-score-test.py) | Tests of the scorer on synthetic records |
| [`scripts/short1000.mjs`](../../scripts/short1000.mjs) | 1,000 fresh native river solves at 512 updates with full output, idle and under contention. 99th percentile below 50 ms in each, every solve equal to the TypeScript reference within 1e-9 |
| [`docker/clean-linux`](../../docker/clean-linux) | Dockerfile and scripts for a clean Linux run. **Never built** |

### The shared evaluator

Every strength number comes from one program: Riffle's TypeScript replay of the full physical tree, which takes any complete policy and returns its value and both best responses. [`scripts/independent-check.py`](../../scripts/independent-check.py) checks that replay against an independent exact enumeration on small games. A solver's own exploitability report is recorded but never scored.

Riffle's policies are exported from the native solver at the recorded update count and must reproduce the values of the measured run exactly. poker-flopsolve's policy is read in process on a rerun at the recorded count, through the tree audit of [`flop12audit.mjs`](../../scripts/flop12audit.mjs).

This harness cannot export OpenSolver's full strategy. Its rows carry only its own report, and the scorer returns **unverified** for the OpenSolver strength checks instead of scoring them.

### Clocks

The clock starts before tree construction and covers setup and training. Each row also records the caller's wall time for the whole process, setup time alone, peak resident memory and, in the timed protocol, the overrun past the budget.

Riffle and OpenSolver stop themselves. poker-flopsolve is stepped by this harness, so the harness has to choose its stop rule. The default, `within`, starts another update only if it would finish inside the budget at the pace of the slowest update so far, and always runs at least one. That keeps the harness from making the peer overrun. `--peer-stop after` gives the rule the archived studies used: stop at the first update that ends past the budget. The rule is written into every timed peer row.

## Scoring rules

Fixed in the scorer and covered by its tests:

- A solver's value on a tree is the median over five repeats of exploitability as a percentage of the starting pot. A failed repeat counts as infinite.
- A tie is a difference of at most 0.01 percentage point.
- Against each peer, in each protocol: win or tie on at least 24 of 30 trees, with at least 11 of 15 on each street. Strict wins are reported separately.
- At equal time, the candidate's median over the peer's 30 trees is no worse than the peer's.
- Against v3.0.0, in each protocol: win or tie on at least 54 of 60.
- A solver whose clock exceeds the budget by more than 5% loses that timed tree. If both do, the comparison failed and counts as neither win nor tie.
- Fixed-work runtime and peak memory, candidate over v3.0.0, paired by tree: median ratio at most 1.05 and 95th percentile at most 1.25.
- Every loss is listed. Every failed run and every overrun above 5% is listed.
- Two solvers are compared only within one run directory, so on one host.

Four choices here interpret the plan and need review before the run:

1. Overrun is judged on the median clock over the five repeats, in line with medians per tree. Every single repeat above 5% is still listed.
2. The 95th percentile uses linear interpolation between ranks.
3. A loss is called large above 0.10 percentage point. The plan asks for large losses to be listed and gives no number. All losses are listed either way.
4. The peer stop rule above.

## Limits

- The panel has not been run. Nothing here supports a claim about OpenSolver, poker-flopsolve or any other solver.
- OpenSolver's 30 trees need x86-64 Linux and native builds with OpenMP. On the macOS machine used to write this, four-worker Riffle runs fail with "Build with OpenMP for multiple threads", so the 54-of-60 check against v3.0.0 cannot complete there either.
- Whether OpenSolver accepts every tree is unknown until its one-update audit runs. The reserve list exists for that.
- Cost ratios need an idle machine. In the pilot, two byte-identical Riffle builds differed by a factor of 1.4 in paired median clock on a busy machine. Running the baseline against itself beside the real run would show the noise floor.
- Timed results need an idle machine. On a busy one a flop update can take longer than 5% of the budget, and the overrun rule then decides the tree.
- The short-job test pins the caller to one CPU where the system allows it. macOS does not. There `--unpinned` puts a busy worker on every logical CPU for the loaded condition and accepts the idle condition only when the one-minute load average is below 1 at the start. The two forms of contention are not the same test and should not be pooled.
