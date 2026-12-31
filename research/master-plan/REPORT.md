# Riffle master-plan campaign: final report

2026-12-31. Nothing in this report has been pushed, tagged or released.

Result in one paragraph: three of the plan's four core rows pass (correctness, strategy compression, usability). The heads-up solver row passes eight of its ten checks; the frozen scorer could not decide the other two, so the row is inconclusive and "core complete" is not declared. The competition row fails its promotion threshold by 0.31 points and the default player is unchanged.

Paths are relative to the campaign folder (`riffle-campaign/`), which is the archive: code in `repo/`, raw records in `runs/`, frozen inputs in `frozen/`. The day-by-day record, decisions D1 to D18 and every frozen hash are in `CAMPAIGN.md`. The release candidate is branch `campaign-int`: code commit `d294a2e` plus one documentation commit that adds this report. The specification is `MASTER-PLAN.md` (SHA-256 `2b7dcd23…892b82`).

## 1. Acceptance table

| Plan row | Target | Baseline (v3.0.0, `62b1839`) | Measured | Uncertainty and limits | Verdict | Evidence |
|---|---|---|---|---|---|---|
| Correctness | Release checks pass from a clean Linux checkout | 8 of 8 steps pass (L0) | L5 at `d294a2e`: 10 of 10 steps exit 0; 286 of 286 tests; independent check 662 pass, 0 fail, 1 skipped, on 26 base and 51 variant small games, largest gap 0.00000017 of pot against a 0.00001 limit; exact live replay with a signed book. Repeated as L6 and, on the documentation commit, as L7: same results, byte-identical package files | Linux arm64 only; no x86-64 run. Malformed and incompatible inputs are covered by cases inside the test suite and the independent check, not by a separate campaign | **PASS** | `runs/L5-int/steps.tsv`, `runs/L6-int/`, `runs/L7-rc/` |
| Heads-up solver | §4 limits on 60 unseen flop and turn trees against two peers and v3.0.0 | not measured before the campaign | One sealed run at `d294a2e`. 8 of 10 checks pass: both peers at fixed work, poker-flopsolve at equal time (count and median), v3.0.0 in both protocols, runtime ratio (median 0.47, 95th percentile 0.61) and memory ratio (0.75, 1.01). Against OpenSolver at equal time: 2 wins, 27 ties, 0 losses, 1 tree without an OpenSolver number. 0 failed runs, 0 overruns. Short jobs: 99th percentile 8.1 ms idle, 15.8 ms under contention (limit 50). Small games: 77 against exact enumeration, largest gap 0.00000017 of pot | Five repeats per tree, medians. One machine, Linux arm64. On tree OF10 OpenSolver's exported policy did not reproduce its own report, so the frozen scorer gives the two OpenSolver equal-time checks no verdict. Neither could fail for any value of that number (§2.3) | **INCONCLUSIVE** on 2 of 10 checks by the frozen rule; the other 8 pass. Not rerun | `runs/solver-final/verdict.txt`, `runs/short-final/` |
| Strategy compression | 100 new rivers: at least 90 with two verified playbooks at 5x or more, median at least 10x over all 100, both 99% tests, 0.10% of pot limit, no false certificate | no certified export existed | 100 of 100 verified at 5x or more; median 23.12x; minimum 9.42x; 0 fallbacks; second evaluator and independent Python checker agree on 100 of 100 | Single sealed run, not repeatable by design. Ratio is against full-precision baseline bytes | **PASS** | `runs/river-final/RESULT.md` |
| Usability | Fresh user installs, solves, exports and independently verifies in five minutes, no repository checkout | packaged files had no certified export, no independent check, no explanation | Scripted run from the two Linux-built package files in a new container with no network and no checkout: 23 of 23 steps as expected, 5.5 s in total against 300 s. Both routes (Node package, Python wheel) produce the same files; eight tamper checks are refused | Scripted, not a human trial. Prerequisites (Node 24.2 or later, Python 3.10 or later with numpy) were already in the image and are not in the 5.5 s. A worker's earlier run on macOS-built files took 8.2 to 8.7 s | **PASS** | `runs/usability-final/steps.tsv` |
| Competition player | Frozen candidate gains at least 5 points of match score over default, with §6 checks | default `match`: 88.0% of matches against the two public opponents | Signed book in candidate mode: 92.7%, gain +4.69 points; chip rate +4.21 bb/100; zero failures in 1,280 matches | 95% interval +1.88 to +7.50 points (160 deal seeds, 20,000 bootstrap draws); chips +1.96 to +6.55 | **FAIL** by 0.31 points (does not block core); default retained | `runs/S6-confirm/verdict.txt` |

**Core complete: not declared.** The plan requires the first four rows to pass on one version from a clean checkout. Correctness and usability pass on `d294a2e`. Strategy compression passed on `0adb8eb`, and the compression code is byte-identical at `d294a2e`. The heads-up solver row has eight passing checks and two that the frozen scorer could not decide, and the plan forbids recasting an inconclusive result as a pass.

**Campaign complete: yes, in the plan's sense.** Every row has a recorded decision and evidence. A completed campaign can miss its targets; this one misses the competition target and leaves two solver checks undecided.

Verdict words: **pass** and **fail** are decided by a rule frozen before the data was opened. **Inconclusive** means the frozen rule returned no verdict. **Blocked** means the measurement could not be made here; blocked items are listed in §4.

## 2. What was established

### 2.1 Trainer (plan §5)

Question: why did the shipped priced book lose to the pooled predecessor, and does the signed-regret rule fix it at matched volume?

- Four-way experiment T1 (rule × guest mix, five seeds, one worker, 2^30 hands, 5,000,000 duplicate pairs per duel), plan frozen before training. Medians against pooled, bb/100: floored with 15% guests about −71, signed with guests −5.8, floored without guests about −34, signed without guests +19.6.
- The one-worker floored book with guests reproduces the shipped multi-worker book's −70.96 at the same volume. Worker count did not cause the loss; the regret rule did, and the guest mix costs a further 25 to 37 bb/100 under both rules.
- Extension T2 to 2^32 hands (the plan's ceiling), signed against floored, no guests:

| Hands | Signed vs pooled | Floored vs pooled | Signed vs shipped priced | Signed minus floored, direct |
|---|---:|---:|---:|---:|
| 2^30 | +19.62 | −34.00 | +60.98 | +56.42 |
| 2^31 | +23.45 | −16.59 | +65.70 | +41.27 |
| 2^32 | +26.74 | −4.22 | +66.67 | +30.59 |

- The plan's advance thresholds are met at 2^32 (direct gain positive on 5 of 5 seeds, median +30.59 against a required +5; signed above pooled). Seed-to-seed range about 1 bb/100.
- Four-worker check T3 (two seeds, Linux, GCC with OpenMP): direct gain within −0.5 to +1.9 bb/100 of the one-worker value at every volume.
- Deployable book by the frozen rule: seed 4, `runs/T2/S0-s4/h32.bin`, SHA-256 `02f58eae…a2b0eb`.

Negative results kept:
- The signed-minus-floored gain shrinks at every doubling (−26.7, −21.7, −15.1, −10.7 bb/100). Whether the two rules meet at larger volume is open; the plan forbids training past 2^32 to find out.
- The floored control is still below pooled at 2^32 (−4.22) on all five seeds.
- Signed regrets with guests do not qualify (−5.81 against pooled at 2^30).

Evidence: `runs/T1/RESULTS.md`, `runs/T2/RESULTS.md`, `runs/T3/RESULTS.md`, `frozen/T1-plan.json`, `frozen/T2-plan.json`.

### 2.2 Strategy compression (plan §3): PASS

One sealed run on 100 unseen river spots, commit `0adb8eb`, Linux image, no network, 2026-12-31 09:40 UTC.

| Measure | Required | Measured |
|---|---|---|
| Spots with two verified playbooks at 5x or more | 90 of 100 | 100 of 100 |
| Median reduction over all 100 | 10x | 23.12x |
| Minimum reduction | — | 9.42x (`final-paired-19`, the only spot under 10x) |
| Worst seat floor drop | 0.10% of pot | 0.09999% |
| Worst pair exploitability rise | 0.10% of pot | 0.09996% |
| Worst full-strategy exploitability | 0.05% of pot | 0.03994% |
| Fallbacks, crashes, timeouts | — | 0 |
| Second evaluator, independent Python checker | agree | 100 of 100 each |
| Export time | 60 s cap | median 0.23 s, maximum 5.98 s |

Limits:
- The margins on the 0.10% limits are thin by construction: the search stops as soon as a playbook is inside the limit.
- The ratio depends on the baseline format. Against a six-decimal baseline the development median was 9.71x, and against three decimals 6.88x (reviewer's figures; not recomputed on the sealed panel). The plan defines the ratio against full-precision bytes, which is what is reported.
- One environment (Linux arm64). The release candidate must keep the frozen compression files identical to `0adb8eb` (decision D11).

### 2.3 Solver (plan §4): 8 checks pass, 2 inconclusive

One sealed run on 60 unseen trees (15 flops and 15 turns per peer), commit `d294a2e`, Linux image, no network, 2026-12-31 14:34 to 17:27 UTC. 1,800 solver runs, all completed. Every exported policy was scored again by one shared evaluator; win, tie and loss use those numbers, with a tie band of 0.01 point of pot.

| Check | Required | Measured | Verdict |
|---|---|---|---|
| OpenSolver, fixed work (32 flop, 48 turn updates) | 24 of 30, 11 of 15 per street | 27 wins, 0 ties, 3 losses (flop 13-0-2, turn 14-0-1) | pass |
| OpenSolver, equal time (3 s flop, 1 s turn, four workers) | 24 of 30, 11 of 15 per street | 2 wins, 27 ties, 0 losses, 1 tree without a number (flop 1-13-0 plus that tree, turn 1-14-0) | **unverified** |
| OpenSolver, median at equal time | no worse than the peer | 29 trees: 0.0054% against 0.0108% of pot | **unverified** |
| poker-flopsolve, fixed work (20 flop, 56 turn updates) | 24 of 30, 11 of 15 per street | 29 wins, 1 tie, 0 losses | pass |
| poker-flopsolve, equal time (4 s, one worker) | 24 of 30, 11 of 15 per street | 22 wins, 8 ties, 0 losses | pass |
| poker-flopsolve, median at equal time | no worse than the peer | 0.0062% against 0.116% of pot | pass |
| v3.0.0, fixed work | 54 of 60 | 60 ties (difference exactly zero on every tree) | pass |
| v3.0.0, equal time | 54 of 60 | 30 wins, 30 ties, 0 losses | pass |
| Fixed-work runtime against v3.0.0 | median at most 1.05x, 95th percentile at most 1.25x | 0.47x, 0.61x (largest 0.75x) | pass |
| Peak memory against v3.0.0 | median at most 1.05x, 95th percentile at most 1.25x | 0.75x, 1.010x (largest 1.014x) | pass |

Overall by the frozen scorer: **unverified** (exit 3). The run is not repeated, no tree is replaced and the scorer is unchanged (decision D18).

**The inconclusive pair.** The harness solves each OpenSolver tree again to the same update count, exports every row of its strategy and scores it. The result counts only if it agrees with OpenSolver's own report. On OF10 (pot 128) it did not in any of the five equal-time runs (767 to 849 updates): 0.034 to 0.047 chips of exploitability by the shared evaluator against 0.009 reported, a gap of 0.022 to 0.034 point of pot. The pre-registered fallback (D15) covers gaps up to the tie band only, so OF10 has no OpenSolver number at equal time, and the scorer gives both OpenSolver equal-time checks no verdict. At 32 updates the same tree agreed to 0.00045 chips. The fallback was used on one other tree, OF06 (gap 0.005 point; OpenSolver's own, lower number was taken; Riffle still wins it). Without the fallback the two checks are unverified as well, so both rules give the same verdicts. The cause was not established. The same harness agrees with OpenSolver's report to its print precision (0.0005 chips) on all 30 trees at fixed work, and at equal time on all 15 turn trees and 8 of 15 flop trees. On the other seven flop trees the gap is larger (0.0007 to 0.043 chips), and on the five largest the exported policy scores worse than the report, not better. That pattern points at how OpenSolver stores or exports flop strategies and not at the shared evaluator, but this was not tested.

What can be said without that number, as arithmetic and not as a verdict:
- Riffle's exploitability on OF10 is 0.0038% of pot, which is inside the tie band by itself. The tree is a tie or a win for any OpenSolver number (0.0070% by its own report, 0.026 to 0.037% by the shared evaluator). The count would be 30 of 30 without a loss.
- Over all 30 trees Riffle's median is 0.0046% of pot. OpenSolver's is between 0.0080% (OF10 set to zero) and 0.0108%.
- Per the plan, the equal-time strength claim against OpenSolver is withheld on OF10.

Other results from the same run:
- Losses: three, all to OpenSolver at fixed work: OF02 by 0.082 point of pot, OF09 by 0.037, OT08 by 0.097. None is above the 0.10 "large" mark. On those three trees the equal-time result is a tie.
- At fixed work the candidate and v3.0.0 produce the same policy; the candidate takes 0.47 of the time. That is where the equal-time gain over v3.0.0 comes from (median updates completed, flop 362 against 183, turn 1,311 against 719 on the OpenSolver trees).
- Overrun: none above 5%. Largest single clock against its budget: Riffle 1.009, v3.0.0 1.023, OpenSolver 1.022, poker-flopsolve 0.999.
- End-to-end latency at equal time, median and largest: 2.20 s and 3.30 s on the OpenSolver trees (OpenSolver 2.01 s and 3.08 s); 4.13 s and 4.27 s on the poker-flopsolve trees (poker-flopsolve 4.10 s and 4.47 s).
- Peak resident memory at equal time, median and largest: Riffle 23 and 89 MiB, 25 and 92 MiB; OpenSolver 33 and 114 MiB; poker-flopsolve 90 and 190 MiB.
- Every Riffle run was reproduced by the shared evaluator (655 of 655; largest difference from its own report 0.0000056% of pot).

Short jobs (`runs/short-final/`, same binary): 1,000 river solves, one new process each, 512 updates. Idle: 99th percentile 8.1 ms, largest 14.4 ms. With a busy thread on the same CPU: 99th percentile 15.8 ms, largest 22.3 ms. Limit 50 ms. All 2,000 results are bit-identical to the reference solve.

Small games: the independent check in the clean Linux run compares 26 base and 51 variant games with exact enumeration; largest gap 0.00000017 of pot against a limit of 0.00001 (`runs/L5-int/`).

Report items measured on the 20 development trees, not on the sealed panel:
- Time to 0.1% of pot, one worker, ten poker-flopsolve development trees, measured by doubling the update count (so to within a factor of two in updates): Riffle 1.1 to 5.1 s on flop trees (median 3.4 s) and 0.09 to 1.6 s on turn trees (median 0.63 s). v3.0.0 needs the same update counts and 2.3x the time at the median (candidate over v3.0.0: 0.35 to 0.67). poker-flopsolve reached the target on seven trees, where Riffle took 0.11 to 0.38 of its time; on three flop trees the ladder stopped on poker-flopsolve's own report before the shared evaluator agreed, so it has no figure there. OpenSolver trees and four workers were not measured (`runs/dev20-clock-r2/verdict.txt`).
- Scaling at 1, 2 and 4 workers on ten trees (`runs/solveropt-r2/report-scaling-new-wrapper.md`): time per update falls by 1.60 to 1.80x at two workers (median 1.63 flop, 1.77 turn) and 2.25 to 2.45x at four (median 2.36). OpenSolver on the same trees: 1.19 to 1.64x and 1.71 to 2.25x. There is no 8-worker figure: the machine has four equal performance cores.

How the candidate got here:
- Round 1 replaced the river-terminal kernel for builds without AVX2 and roughly halved time per update in the Linux image, with bit-identical output. On Apple clang the same change gives about 1.1x, so most of that gain is a compiler effect on this platform.
- After round 1 the development median at equal time was worse than OpenSolver's (0.0090% against 0.0068% of pot).
- Round 2 found two causes: workers slept through the serial part of each traversal on small turn trees, and work per update. It batches up to sixteen showdowns and folds per river sweep and raises the wait spin count (§3). Development median after it: 0.0039% against 0.0046%.
- No third round was run: no development check failed after round 2 (D16).

Negative results kept:
- Development tree XOT05 is a loss to OpenSolver in both protocols (0.129 point at fixed work, 0.013 at equal time). No single solver control explains it, and the best combination found is up to 2.0x worse on two other trees, so it was not adopted.
- Riffle completes 5 to 13% fewer timed updates than its early rate predicts. Unexplained.
- At equal time Riffle is level with OpenSolver, not ahead: 27 of 30 sealed trees are ties.

Limits: one machine (Apple M4 under Docker, Linux arm64, GCC 14.2); flop stacks 0.75 to 3 pots because of the 16 GB memory limit; OpenSolver reports three decimals from single-precision sums; no claim is made about any solver outside the two pinned peers.

### 2.4 Competition player (plan §6): FAIL, default retained

Design, frozen before any match (`frozen/S6-development.json`): 14 policies screened on 20 development deals (3,360 matches), the best four re-screened on 40 fresh development deals (2,400 matches), one selected by a fixed rule, then one confirmation on 160 new deals.

- Selected on development: the signed book from §2.1 in `candidate` mode, lead protection on, no translation. Development gain on the 40 stage-2 deals: +6.88 points.
- Confirmation (one run, plan hash `039797f4…847b09`, 1,280 matches of 1,000 hands, clean clone, no network):

| Check | Required | Measured | Result |
|---|---|---|---|
| Match-score gain | at least +5 points | +4.6875 | fail |
| Lower bound of the 95% interval | above 0 | +1.875 | pass |
| Chip-rate lower bound | above −3 bb/100 | +1.96 | pass |
| Each opponent | no drop over 5 points | +1.875 and +7.5 | pass |
| Timeouts, illegal actions, crashes, hidden-state violations | 0 | 0 | pass |

- Verdict by the frozen rule: not promoted. `match` stays the default.
- Reading: the candidate is better than the default on these deals (match score 92.7% against 88.0%, sign-flip p 0.002), almost all of it against one of the two opponents. The gain is smaller than the plan requires, so no promotion claim is made. The development figure of +6.88 overstated it, as expected for the best of four.

Negative results from screening (development only):
- The signed book in `candidate-priced` mode loses about 11 points of match score to the default while level on chips.
- Lead protection off gains 108 to 200 bb/100 in chips against the public opponents and loses 2.5 to 16 points of match score.
- Translation bounds of 150 and 400 basis points did not help either book.

Evidence: `runs/S6-stage1/`, `runs/S6-stage2/select.txt`, `frozen/S6-confirm-plan.json`, `runs/S6-confirm/verdict.txt`, `runs/S6-confirm/confirm.ndjson` (SHA-256 `01d6c1ab…fd040c`).

### 2.5 Usability (plan §1): PASS

Before the campaign the packaged files could not produce a certified playbook, check one independently or explain one. Added: `--certify`, `--check` and `--explain` in the packaged command, an independent Python checker shipped in both the wheel and the tarball, and a quick-start page.

The check (`scripts/usability-check.sh`, output `runs/usability-final/`) starts a new container with two CPUs and no network. It mounts only the two packed files from the clean Linux run and never sees a checkout.

| Part | Steps | Time |
|---|---|---|
| Install the Node package | 1 | 0.60 s |
| Solve and export the bundled spot, verify it with the Python checker, print the rules, re-check | 4 | 1.02 s |
| The same for a spot written during the run | 3 | 0.85 s |
| Prepare and run seven tamper checks (strategy, weight, format, game), each refused with the expected exit code | 8 | 1.30 s |
| Install the wheel, export, verify, explain, one tamper case, Python API | 6 | 1.38 s |
| Both routes give the same files | 1 | 0.00 s |
| Total | 23, all as expected | 5.51 s including time between steps (limit 300 s) |

What `--explain` prints for the bundled spot, shortened:

```text
Board Ks 7h 7d 4c 2s. Pot 100, stack 200. All amounts are chips.
What the rules cost
  Full strategy, one row per hand: an opponent who adapts perfectly gains at most 0.0360 per 100 of pot.
  These playbooks, 8 and 8 rules: at most 0.1329 per 100 of pot.
  The rise is 0.0969 per 100 of pot. The limit is 0.1000.
  Size: 3250 bytes for both seats against 52461 for the full strategy (16.14x).
  Recomputed from the files by two evaluators: certified (largest difference between them 1.1e-15 of pot).
Seat 0: 8 rules for 85 hands
  Rule 3, 3 hands: KdKh KcKh KcKd
    first to act: check 84%, bet 100 16%
    after check > bet 50: raise to 200 100%
```

Limits: this is a script, not a person. The five-minute target assumes the documented prerequisites (Node 24.2 or later, Python 3.10 or later with numpy; `docs/quickstart.md`) are installed; installing them is not timed. One environment, Linux arm64.

## 3. Defaults changed

One, in the flop and turn solver wrapper (`research/solver/native.ts`, commit `588353f`):

- With more than one worker, the wrapper now asks the OpenMP runtime for 100,000 spins before a waiting worker sleeps (was 500), unless the caller sets `OMP_WAIT_POLICY` or `GOMP_SPINCOUNT`.
- Why: with 500, workers slept through the serial part of every traversal on small turn trees. Time per update at four workers on one development turn tree fell from 0.59 ms to 0.35 ms.
- Cost: waiting workers use CPU during a solve. With four workers on a two-CPU quota one tree was 3 to 8% slower; two four-worker solves sharing four CPUs were 3 to 5% slower on one flop tree. The count was chosen from measurements on one machine.
- Results do not depend on it; only speed does.

Not changed: the default player is still `match`, the default book is the shipped one, and the frozen compression code is identical to `0adb8eb` (the 29 files it imports show no difference at `d294a2e`).

The solver's river-terminal evaluation for builds without AVX2 was rewritten (rounds 1 and 2). It is not a default in the sense of a setting, and at a fixed number of updates its output is bit-identical to v3.0.0.

### Audit follow-ups

The audit package's README (`research/audit-3.0.0/README.md`) lists two known issues. Both are resolved on the release candidate and the historical README is left as written:
- `competition/paired.py` no longer labels unregistered logs "(confirmatory)"; it requires a registered plan and hash, and defaults old logs to exploratory.
- The `-Wmissing-field-initializers` warning in `test_translate.cpp` is gone under Apple clang with `-Wall -Wextra`. GCC was not checked for this warning specifically; the Linux build steps pass.

## 4. Limits and blocked items

Limits that apply to the whole report:
- All Linux evidence is arm64 in a Docker image on an Apple M4. The archived v3.0.0 records are x86-64.
- The machine was never fully idle (other applications used about two cores). Timed results were taken with no other campaign job running, and load is recorded beside each.
- `pkrbot` is pinned by version (1.0.4), not by hash; the repository pins none.
- The default player is not bit-identical between macOS and Linux because of an unstable sort at `competition/equity.cpp:337` (decision D9: left unchanged; a stable sort is recommended for a version that regenerates its records). All paired match evidence runs both policies in one environment.
- Version number is still 3.0.0 on the campaign branches, which collides with the published downloads. Choosing the next version is the owner's decision at release.

Blocked on this machine, with no result either way:
- Any x86-64 build or run, including the AVX2 solver kernel that the published v3.0.0 records used. Rounds 1 and 2 changed only the path for builds without AVX2.
- Scaling at 8 workers: the machine has four equal performance cores.
- The MPI trainer build (`mpicxx` not installed) and the two optional checks that need `eval7`.
- `scripts/package-release.py`: it needs the four published v3.0.0 archives, which were not downloaded.
- A human fresh-user trial. The usability result is a scripted run.

## 5. Reproducing the results

Quick local check, no Docker, about ten seconds. It rebuilds every verdict from the raw records and compares each with the recorded one:

```bash
tools/scorecard.sh
```

Recorded output: frozen hashes ok; Linux check 10 of 10; solver panel "unverified", identical to the record; short jobs pass; river panel 100 of 100, median 23.12x; competition "fail", identical to the record; exit 0.

Full commands, each from the campaign folder with Docker running. They need the image `riffle-campaign:1` (`tools/docker/`). Only the clean check uses the network, for `npm ci` from the lockfile:

| Result | Command | Time here |
|---|---|---|
| Clean Linux check and packed files | `tools/run-linux-check.sh d294a2e runs/<new folder>` | 7 min |
| Solver benchmark, all protocols, on the 20 development trees | `SCORE_JOBS=2 wt/survey/scripts/panel60-docker.sh panel repo peers/OpenSolver work/survey/dev20.json runs/<new folder> d294a2e` | 1 h |
| Short jobs | `wt/survey/scripts/panel60-docker.sh short repo peers/OpenSolver runs/<new folder> d294a2e` | 1 min |
| Usability | `wt/int/scripts/usability-check.sh runs/L5-int/art runs/<new folder>` | under 1 min |
| Scorecard from any solver run folder | `python3 wt/int/scripts/panel60-score.py --panel <trees file> runs/<folder>` | seconds |

The three sealed runs (river panel, competition confirmation, solver panel) are not repeatable by design: each input was opened once and its launcher refuses a second run. To test the same claims again, generate new inputs with a new seed (`scripts/river-panel.mjs`, `competition/confirm.py new-plan`, `scripts/panel60-fixtures.py`) and run the same launchers on them.

## 6. Release candidate

- Code: commit `d294a2e` on local branch `campaign-int` of `repo/`, followed by one commit that adds only this report (`research/master-plan/REPORT.md`). The clean Linux check, the sealed solver panel and the short-job test all ran on `d294a2e`. The clean check was repeated on the documentation commit (L7) and packed byte-identical files. The sealed river panel ran on `0adb8eb`; the 29 files that code imports are unchanged at `d294a2e`. The competition confirmation ran on `e53caaf`, an ancestor.
- Packed files from the clean Linux run, `runs/L5-int/art/`: `riffle-engine-3.0.0.tgz` (SHA-256 `e406cb9a…643cfa`) and `riffle_engine-3.0.0-py3-none-any.whl` (`0be71f60…fc9f4`). The usability check ran on these two files. Two further clean runs (L6, L7) produced the same two hashes.
- Not in the candidate as a default: the signed-regret book (`runs/T2/S0-s4/h32.bin`). It is better than the shipped book in direct play (§2.1) and did not reach the promotion threshold in live matches (§2.4), so the shipped book and the `match` player stay.
- Hashes of every evidence file: `EVIDENCE-SHA256.txt`.
- Nothing has been pushed, tagged or released. Publishing needs the owner's go-ahead and a version number.
