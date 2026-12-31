# Riffle against postflop-solver and TexasSolver

A harness for running Riffle's heads-up flop and turn solver against two more free
solvers **on identical games**, and what a development run of it showed. It extends the
solver panel (`panel60.md`): same row layout, same shared evaluator, same comparison rule.

Nothing in this file is evidence for a strength claim. The only run so far is a
development run on a machine that was busy with other work.

| | postflop-solver | TexasSolver |
|---|---|---|
| Source | github.com/b-inary/postflop-solver | github.com/bupticybee/TexasSolver, branch `console` |
| Commit | `9d1509fe5077d019825f833eed04b16d342dfda1` | `02c8021ee1307c18aa1e76b772c6ae1451601bc6` |
| Licence | AGPL-3.0-or-later | AGPL-3.0 |
| Language | Rust | C++ with OpenMP |
| In this repository | an adapter that links it as a library | a driver that links it as a library, and a CMake file that lists its sources |

Neither solver's code is in this repository. Both are AGPL: they are built from their own
checkouts inside a container, and only our adapter, driver and scripts live here.

Commercial solvers (PioSOLVER, GTO+, GTO Wizard) are not in this comparison: they are paid,
Windows or web only, and nothing was bought or signed up for. They are **blocked**, not
measured.

## Files

| File | What it is |
|---|---|
| `docker/bench-peers/Dockerfile` | image `riffle-bench-peers:1`: the campaign image plus cmake, Rust 1.101.0 (minimal profile) and the adapter's crates |
| `scripts/peers2-docker.sh` | the launcher: one container, no network, four CPUs |
| `scripts/peers2-linux.sh` | everything inside the container: build, audit, measure, score, tables |
| `scripts/peers2-tree.mjs` | writes Riffle's own tree out as text, as wager lines and as both ranges hand by hand |
| `scripts/peers2-texas.mjs` | the same tree as a TexasSolver tree file |
| `scripts/peers2/pfs-adapter/` | postflop-solver adapter (Rust, with its `Cargo.lock`) |
| `scripts/peers2/texas-driver/` | TexasSolver driver (C++) and the CMake file that builds it |
| `scripts/peers2-run.py` | audit, measured runs, ladder, root-value comparison |
| `scripts/peers2-score.mjs` | scores every observed policy in the shared evaluator |
| `scripts/peers2-table.py`, `peers2-table-test.py` | tables and their tests |

## How to run it

```sh
# once: the image (the only step that downloads anything)
docker build -t riffle-bench-peers:1 --build-context pfs=PATH/TO/postflop-solver \
  --build-context adapter=scripts/peers2/pfs-adapter docker/bench-peers

# a comparison: REPO POSTFLOP TEXAS TREES OUT COMMIT [HARNESS]
REPEATS=5 LADDER=1 scripts/peers2-docker.sh REPO PATH/TO/postflop-solver PATH/TO/TexasSolver \
  TREES.json OUT edf9af1 bench-peers
```

`COMMIT` is the Riffle commit whose solver is built and run; `HARNESS` is the commit that
holds these scripts. The shared evaluator imports the `poker-flopsolve` package: run
`npm ci` beside the launcher first, or point `DEPS` at an installed copy of that package. Rerunning the same command resumes. A tree file that is not marked
`"purpose": "development"` is refused unless `MEASURE_PANEL=1` is set. Results are in `OUT`:
`audit.ndjson`, `raw.ndjson`, `calibration.ndjson`, `ladder.ndjson`, `values.json`,
`shared.ndjson`, `tables.md`, `tables.json`, `environment.txt`, `bin/sha256.txt`.

## The same game

A number from two different games is worthless, so three independent checks stand between
a tree and a measurement. A tree that fails one for a peer is not measured for that peer.

**1. The tree is handed over, not re-described.** Riffle builds its betting tree from
per-street size menus (`research/solver/river.ts`, `buildTree`). Neither peer is given
menus to rebuild it from. `peers2-tree.mjs` walks the tree Riffle itself built and writes
out every decision and every end of it.

* postflop-solver gets an empty tree configuration (no sizes, no all-in, no thresholds, no
  rake) and then every bet and raise of Riffle's tree as an explicit line through its
  `ActionTree::add_line`, parents first. It refuses a line it cannot add; none was refused.
* TexasSolver gets the tree as a tree file, node by node, read by its own loader
  (`GameTree(file, deck)`, the layout of its `resources/gametree` files). Its console
  cannot describe these trees from bet-size settings: it has no command for the raise limit
  (fixed at four in its header) and it sizes and rounds raises by other rules than Riffle.
  How many of the trees its settings could reproduce was not counted.

**2. The peer lists the tree back.** Each peer, after building its tree, prints every
decision (seat, actions with chip amounts, chips both seats have put in) and every end (who
folded, or showdown, and the chips), and both ranges hand by hand with weights. The audit
requires that text to equal Riffle's line for line and hand for hand. TexasSolver's driver
also checks every payoff stored in the loaded tree against the chips of the path to it.

**3. The values agree where no convergence is needed.** With both seats playing every
action equally often, each seat's value, and the value each seat is guaranteed against a
best response, are fixed numbers of the game. The audit compares them with Riffle's and
allows 0.002 chips. postflop-solver is read after one update (four numbers); TexasSolver
prints its best responses before its first update (two numbers; it prints no value for its
own strategy).

Two more checks follow from the measured runs:

* **Shared evaluator.** Every policy a peer produced is exported at every decision of every
  runout and scored by Riffle's replay evaluator. The export is checked decision by
  decision (seat, actions, amounts, chips, board length, strategies sum to one). The
  evaluator's numbers must agree with the peer's own report within 0.002 chips plus
  0.00001 of the pot.
* **Root values.** From a ladder of longer runs: each solver brackets the value of the game
  for a seat between what its strategy guarantees and the pot less what it guarantees the
  other seat. For the same game the brackets must overlap; `values.json` also says whether
  the values of both seats differ by no more than the sum of the two exploitabilities.

### Two things the audit found in TexasSolver

**Runout weights.** Where a card is dealt, TexasSolver weights every runout by
1 / (52 − board cards − 2), in its solver and in its best response alike. Each pair of
hands has only 52 − board cards − 4 runouts, so every payoff after a dealt card counts for
45/47 of its face value on the turn and a further 44/46 on the river, while a fold before
the card counts in full. That is a slightly different game. Measured with tree files
holding plain payoffs: under uniform play its guaranteed values differed from Riffle's
by up to 3.9 chips on XOF05 (pot 192) and 2.3 chips on XOT03 (pot 128). The tree file therefore
scales the payoffs after each dealt card by the inverse factor. With that, the same two
numbers agree with Riffle's within 0.0008 chips on all 20 development trees, and the
shared evaluator reproduces its reports. TexasSolver built from bet-size settings, as its
users run it, solves the uncorrected game; that configuration is not what is measured here.

**Suit isomorphism.** TexasSolver's `use_isomorphism` setting changes its own figures on
some boards. On XOF05 (Ks 5h 3d) the two guaranteed values under uniform play are 28.5488
and 19.6959 chips with the setting off (Riffle: 28.5488, 19.6958) and 28.5509, 19.7080
with it on. Its unmodified console program shows the same on/off difference on that board
with a tree built from its own settings. The likely cause, from reading
`include/tools/utils.h` (`exchange_color`), is that a hand whose suit-swapped partner was
removed by the board is swapped with hand number 0 instead of being left alone; this was
not confirmed further.

Passing the uniform-play comparison with the setting on is not enough. Two flops (XPF10,
XPF08) passed it, were measured with the setting on, and then the shared evaluator did not
reproduce their reports (0.68 to 0.72 chips apart on XPF10, pot 192; 0.03 to 0.04 on
XPF08). With the setting off both are reproduced. On those two and on one turn (XPT09)
its report after four updates also differs between on and off (0.006 to 0.033 chips),
where on the other nine turns it differs by at most 0.00013.

The audit therefore keeps the isomorphism for a tree only if both hold: the uniform-play
values match with it on, and its report after four updates is the same with it on and off,
each within 0.002 chips. Otherwise the tree is audited and run with it off. On the
development trees that leaves it on for nine of the ten turns and off for XPT09 and all ten
flops. This is the fastest configuration found that solves the same game.

## How strength is measured

For both peers: **re-scored in the shared evaluator**, the same program that scores Riffle
(`scripts/panel60-run.mjs`, `evaluator`). A row is "reproduced" when the evaluator agrees
with the peer's own report as above. If a policy cannot be exported or is not reproduced,
the tables fall back to the peer's own report for that tree and protocol and say so in the
column "peer value from" as `own report, not re-scored`.

Exports: postflop-solver's adapter walks the game with its public API (`play`, `strategy`)
and checks that every chance node deals exactly the unseen cards. TexasSolver's driver
uses its own strategy dump (`dumps`), which undoes the isomorphism itself, and reads the
dump along Riffle's paths. Policies are deterministic in the update count for both, so the
solve is repeated to the recorded count and must print the same report as the measured run.

## Protocols

Every tree is run with four workers, whatever protocol the tree file names:

| | flop | turn |
|---|---|---|
| Fixed work | 32 updates | 48 updates |
| Equal time | 3 s | 1 s |

One fresh process per observation, repeats with the order of the three solvers rotated.
A crash, timeout or out-of-memory kill is a row and counts as a loss of that repeat.

**Clock.** As in the panel: setup plus training, measured inside the process; scoring is
outside. Setup, clock, end-to-end time and peak resident memory are all recorded.

* Riffle stops on its own clock, exactly as `panel60-open.py` runs it.
* postflop-solver is stepped by the adapter with the panel's `within` rule: another update
  starts only if, at the pace of the slowest update so far, it would end inside the budget.
  One addition, in its favour: its discounting empties the average strategy at updates
  16, 64, 256, …, and for a while after each of those the average is worse than it was
  (XOF05: 0.255% of pot at 64 updates, 0.932% at 65, 0.196% at 80). When the count reaches
  such a power P and the budget left cannot carry the run to 1.25 × P, the adapter stops at
  P. The factor 1.25 comes from a probe on two trees only.
* TexasSolver has no clock stop. Before every timed observation it is solved unmeasured at
  its current update count, and the count is re-sized from that solve's pace to end at 95%
  of the budget (up to four such solves the first time a tree is met, up to two before
  later repeats). The measured run uses that count and records the clock it really took. Its clock is setup plus the "time used" it prints.
  Loading its 2.6-million-line hand-rank dictionary (about 4.7 s per process here) is
  outside its clock, as a start-up cost that does not depend on the tree; it is in the
  end-to-end time. Its two best-response passes are outside the clock too.

A median clock more than 5% over budget loses the tree (the panel's rule).

**Configuration of each solver.**

| | Riffle | postflop-solver | TexasSolver |
|---|---|---|---|
| Build | as the panel builds it (`buildNative`) | Rust 1.101.0, `cargo build --release --locked --offline`, `opt-level=3`, fat LTO, one codegen unit, `-C target-cpu=native` | g++ 14.2, `-O3 -mcpu=native`, OpenMP, CMake Release |
| Threads | 4 | 4 (rayon) | 4 (OpenMP) |
| Algorithm | as shipped | its discounted CFR (`solve_step`), the only one it has | `discounted_cfr`, the only one it accepts; no warm-up, no Monte Carlo |
| Storage | as shipped | 32-bit floats; 16-bit compression off | 32-bit floats |
| Other | | features `rayon` on, `bincode`/`zstd` off; `custom-alloc` off (it needs nightly Rust; not tried) | isomorphism as the audit accepted it |

Build workarounds, neither changing the peers' code:

* postflop-solver does not compile on Rust 1.101.0 as it stands: three places in
  `src/action_tree.rs` trip the lint `dangerous_implicit_autorefs`, an error by default
  now and not in 2023. `RUSTFLAGS` carries `-A dangerous_implicit_autorefs`.
* TexasSolver's own `CMakeLists.txt` also configures its vendored pybind11, which needs
  Python's `distutils` (gone in Python 3.12). `scripts/peers2/texas-driver/CMakeLists.txt`
  lists the same source directories and builds the library, its unmodified console program
  and our driver. No Qt and nothing else was needed.

## Tables

`peers2-table.py` uses the panel scorer's `Cases.compare` unchanged: median exploitability
over the repeats as a percentage of the starting pot, tie band 0.01 point, the overrun rule
above. It prints win/tie/loss for Riffle per peer and protocol, by street, medians, costs,
overruns and failures, and time to 0.5% and 0.1% of pot from the ladder. It applies no
threshold and gives no verdict.

## Development run

Three repeats, `REPEATS=3 LADDER=1 MAX_UPDATES=256`, Riffle at `edf9af1`, on the 20
development trees (10 flops, 10 turns), in a container limited to four CPUs and 4 GB while
another job used the machine. **Development; machine not quiet; not evidence.** Output:
campaign folder, `runs/bench/peers-dev/r1` (harness commit `f076079`).

**Matching.** Both peers: 20 of 20 trees matched by the audit (largest uniform-play
difference 0.0010 chips for postflop-solver, 0.0008 for TexasSolver). Root values: all 40
tree-and-peer pairs agree within the sum of the two exploitabilities, with overlapping
brackets. Shared evaluator: 186 of 190 policies reproduced (largest difference from a
peer's own report 0.00001 chips for postflop-solver and 0.00005 for TexasSolver); the four
that were not are TexasSolver on XPF10 and XPF08 with its isomorphism on, described above.
All 360 measured observations and all 319 ladder runs completed: no crash, timeout or
out-of-memory kill.

**Riffle's record, win / tie / loss, and median exploitability (% of pot).**

| Against | Protocol | All 20 | Flops | Turns | Riffle | Peer | Peer value from |
|---|---|---|---|---|---|---|---|
| postflop-solver | fixed work | 16 / 2 / 2 | 10 / 0 / 0 | 6 / 2 / 2 | 0.781 | 1.125 | shared evaluator: 20 |
| postflop-solver | equal time | 15 / 5 / 0 | 9 / 1 / 0 | 6 / 4 / 0 | 0.017 | 0.047 | shared evaluator: 20 |
| TexasSolver | fixed work | 18 / 0 / 2 | 10 / 0 / 0 | 8 / 0 / 2 | 0.781 | 1.034 | shared evaluator: 18; own report, not re-scored: 2 |
| TexasSolver | equal time | 20 / 0 / 0 | 10 / 0 / 0 | 10 / 0 / 0 | 0.017 | 1.865 | shared evaluator: 18; own report, not re-scored: 2 |

Riffle's two fixed-work losses are the same trees against both peers: XOT05 (0.61 point
behind postflop-solver, 0.26 behind TexasSolver) and XPT02 (0.04 point behind each).

**By street, median exploitability (% of pot).**

| Protocol | Street | Riffle | postflop-solver | TexasSolver |
|---|---|---|---|---|
| fixed work | flop | 0.975 | 1.213 | 1.123 |
| fixed work | turn | 0.569 | 0.973 | 0.769 |
| equal time | flop | 0.029 | 0.178 | 6.054 |
| equal time | turn | 0.007 | 0.023 | 0.255 |

**Cost, medians over trees.**

| Protocol | Solver | Updates | Clock ms | End-to-end ms | Peak MiB | Over budget |
|---|---|---|---|---|---|---|
| fixed work | Riffle | 40 | 193 | 360 | 21 | |
| fixed work | postflop-solver | 40 | 296 | 326 | 23 | |
| fixed work | TexasSolver | 40 | 1398 | 5753 | 136 | |
| equal time | Riffle | 329 | 2001 | 2179 | 21 | 0 trees, 0 of 60 observations |
| equal time | postflop-solver | 191 | 1748 | 1777 | 23 | 0 trees, 0 of 60 |
| equal time | TexasSolver | 41 | 1564 | 6186 | 136 | 0 trees, 4 of 60 |

(The medians mix flops, at a 3 s budget, with turns, at 1 s.) TexasSolver does the same
number of updates three to sixteen times slower than Riffle here, so at equal time it has
made 10 to 43 updates on a flop where Riffle has made 120 to 480.

**Time to target**, clock of the first ladder rung at or below the target, judged by each
solver's own report:

| Target | Riffle | postflop-solver | TexasSolver |
|---|---|---|---|
| 0.5% of pot | 20 of 20 trees, median 0.46 s | 20 of 20, 0.94 s | 20 of 20, 3.6 s |
| 0.1% of pot | 19 of 20, 0.90 s | 17 of 20, 2.1 s | 18 of 20, 11.8 s |

The ladder stopped at 256 updates, which is why some trees did not reach 0.1%.

**Two things in this run that the harness has since changed** (commit `8d839b6`):

* TexasSolver's update count was calibrated once per tree, while the machine's speed moved
  under it: its timed runs used between 55% and 197% of the budget, median 83%. It is now
  re-sized before every timed observation. Its timed numbers above therefore understate
  it somewhat. The direction is not in doubt: at 32 flop updates, more than its budget
  allows, it is at 0.7% to 2.3% of pot against Riffle's 0.004% to 0.07% at equal time.
* XPF10, XPF08 and XPT09 were run with TexasSolver's isomorphism on. A second run of those
  three trees with the final rule (isomorphism off; `runs/bench/peers-dev/r2`) reproduced
  every policy in the shared evaluator, used 88% to 99% of the budget in eight of nine
  timed runs, and Riffle won all three trees in both protocols.

postflop-solver's hold rule stopped 9 of its 60 timed runs early at a reset (at 64, 256 or
1024 updates); the other 51 ran to the budget. Its timed clocks were 81% to 100% of budget.

**Run time.** 20 trees with three repeats took 86 minutes on the busy machine: audit 3,
measuring 27, ladder 22, shared evaluator 33. Five repeats with the per-observation
re-sizing should take roughly two and a half to three hours, about eight minutes a tree
(estimated, not measured).

## Limits

* One development run (and a three-tree rerun), three repeats, on a machine that was not quiet. The timed protocol
  depends on machine load; the fixed-work strength numbers do not.
* The 20 development trees are the survey's development set. The frozen panel was not
  touched by this work.
* TexasSolver is measured on a corrected game and, on some boards, with its isomorphism
  off. Both choices are explained above; both make its numbers comparable, and neither is
  how its console runs by default.
* TexasSolver's timed runs use a calibrated update count, not a clock. The calibration
  solves are not charged to it.
* postflop-solver's `custom-alloc` feature was not tried, and the hold factor of its stop
  rule rests on two trees.
* Time to target is read from whole runs at doubling update counts, so it is an upper
  bound within a factor of two, and the rungs are judged by each solver's own report
  unless `SCORE_LADDER=1` is set.
* The shared evaluator is Riffle's own code. It agrees with both peers' independent
  best-response code on every policy scored so far, which is the evidence that it is fair
  to them.
