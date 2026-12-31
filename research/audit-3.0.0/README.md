# Riffle 3.0.0 audit: what happened

29–30 December 2026. One orchestrator and four worker agents audited the Riffle strategy lab, then two follow-up training experiments tested the main finding. This file is the plain account; the numbers and their sources are in [VOLUME-TESTS.md](VOLUME-TESTS.md) and the files beside it.

## The short version

- The shipped 4.29B exact-history policy loses to its pooled predecessor because of one line in the learning rule, not because of a bug in averaging, lookup, packing or the arena. Flooring each sampled regret update at zero (`competition/engine23/learn.hpp`, the `std::max(0., …)` update) is the main cause.
- With that floor removed and nothing else changed, the same run goes from −34.5 to +8.1 bb/100 against the pooled table at 4.29B hands, and from −71.0 to −5.1 at 1.07B. Without the 15% guest opponents it reaches +26.4.
- About 40% of lookups in the confirmation matches miss the table because the opponent's bet is not one of the three trained sizes. That is by design, not a defect; an opt-in nearest-price translation was added and is off by default.
- The published +4.5 bb/100 ensemble result has a paired interval that includes zero. A paired report now prints that alongside the win counts.
- All of this is one training seed, one worker thread and raw-arena play. No MIT-engine match was played with a signed-regret policy. Nothing here says anything about competition champions or commercial solvers.

## What was audited

The input was `Riffle-Strategy-Lab.zip` (137,394,945 bytes, SHA-256 `a24b5565c6c88d5d67ca2604c9849793e02d3ca7fa6f0f9fbd85e2cf4ee76a40`, 927 entries). The brief called it "Riffle v3.0.0, commit 19f7ee0".

The zip itself says it is a private snapshot based on v2.0.0 (`START-HERE.md:3`) and contains none of the strings "3.0.0" or "19f7ee0". The link turned up later: GitHub `richrichwang/riffle-engine` `main` is commit `19f7ee0bb5ab2ed191ab40a93abab1132728cc45`, tagged `v3.0.0`, "Publish Riffle 3.0.0", dated 2026-12-30 05:52:59 UTC. Its parent is `5d855f8` (`v2.0.0`), the base the zip's `Strategy.patch` names. Comparing the zip's `riffle-engine/` folder with that commit shows 32 differing paths, all release notes, READMEs, packaging scripts, examples and extra records. The engine sources and the shipped policy are byte-identical (`learn.hpp`, `train.cpp`, `arena.cpp`, `pack.cpp`, `kernel.cpp`, `player.py`, `Makefile`, `test_training.py`, `priced.bin`, `competition/report.py`, `scripts/check-strategy.sh`, `train22/trained.rfl` all compare equal). So the audit of the zip applies to v3.0.0's engine.

The brief's other references, commit `5f99965` and branch `strategy-23`, are not refs on GitHub (branches are `main` and `solver-1.6`) and were not found.

## The four tracks

### 1. Off-grid betting histories

Root cause: the policy is indexed by exact betting history. `locate()` in `competition/engine23/kernel.cpp` replays public actions against a tree whose only bet sizes are half pot, pot and all-in, with two raises per street, and returns −1 for anything else. The player then falls back to an equity estimate at the true call price. The public opponents bet other sizes, so misses are common.

Measured on the 40 confirmation matches (`python3 competition/engine23/verify.py` prints these): 31,839 table hits, 21,975 off-tree misses and 586 unvisited rows out of 54,400 lookups, which is 40.4% off-tree. A worker's replay put the miss rate at 18.6% preflop rising to 69.7% on the river.

Change made: `priced_action_near()` in `kernel.cpp` maps an off-grid bet to the trained size with the nearest closing-call price, within a tolerance in basis points, and refuses otherwise. `competition/engine23/player.py` uses it only when `RIFFLE_TRANSLATE_BP` is set (0–5000; unset means the old behaviour). `competition/engine23/test_translate.cpp` checks that on-grid lookups are unchanged, that a 25-chip bet into 48 needs 52 bp to reach the half-pot row, and that inconsistent or capped requests are rejected.

Not done: no match was played with translation on, so its effect on results is unknown.

### 2. Why 4.29B loses to pooled (−34.7) while the population response wins (+40.8)

No coding bug was found in averaging, discounting, lookup, packing or the arena. Repacking the shipped checkpoint reproduces `priced.bin` byte for byte, and a duel with every stage masked returns exactly 0.

The three hypotheses, each with a test that could fail:

1. The per-trajectory regret floor causes most of the loss. Tested and supported at 1.07B and 4.29B hands (below).
2. The 15% guest opponents cost strength against pooled. Tested and supported: the solo book is 24.6 bb/100 better than its guest twin against pooled at 1.07B and 18.3 better at 4.29B. Guests still help against a weak opponent.
3. Thinly visited rows explain what remains. Not tested.

The +40.8 figure is the field response measured against a member of its own training pool, so it is an in-pool best response and not comparable with the −34.7.

Change made: a compile flag, `RIFFLE_PLAIN_REGRET`, keeps signed cumulative regrets. `make plain` builds `train-plain`. The default build is unchanged: the patched and unpatched default trainers write the same checkpoint bytes (SHA-256 `405ae478…5ed5` for 4,194,304 hands at the archived settings).

### 3. Evaluation and the solver table

The +4.5 bb/100 ensemble-over-incumbent result comes from 10 seeds, two opponents, both seats, 1,000 hands a match. Recomputed from the archived match log: +4.5 with a seed-bootstrap interval of −3.3 to +11.5, and +7.6 (−1.1 to +16.5) against the blend. Split by opponent it is −0.1 against Agent-1.2 and +9.1 against the CFR+ bot. The win counts, 39 of 40 against 34 of 40, are what moved. Only match-level pairing is possible from the archived log; hand-level duplicate pairing would need new matches.

Change made: `competition/paired.py` prints paired differences, the bootstrap interval, a paired t interval, a sign-flip p-value and win/draw/loss by opponent from an existing log. `competition/test_paired.py` checks it against a fixture and the archived figures, and `scripts/check-strategy.sh` runs that test. `competition/report.py` is untouched.

A four-row table separating numbers Riffle measured itself from numbers quoted from other publications was drafted as `track3-table.diff` and is not applied, because the brief said not to rewrite marketing text.

### 4. Release parity

The counts in the brief match the zip exactly: 6 tests in `python/tests/test_riffle.py`, 28 in `competition/test_player.py`, 17 from `test_continuation.py` (12) plus `test_flop.py` (5), and 927 zip entries. The patch from v2.0.0 removes no tests. That mapping is inferred from the matching counts, not stated anywhere.

Checksums: all 891 entries in the zip's `SHA256SUMS` pass, 30 of 30 in `competition/engine23/records/sha256.json`, 4 of 4 in `downloads/SHA256SUMS`. "About 310 MB" matches only the `checkpoints/` folder (315 MB). A proposed asset manifest was drafted; v3.0.0 has since shipped its own `downloads/manifest-3.0.0.json`, so the draft is superseded.

## The two volume tests

Three books were trained from hand 0 with the archived seed and settings, single-threaded: signed regrets with guests, signed regrets without guests, and a double-precision twin. Each was packed and dueled at 1.07B, 2.15B, 3.22B and 4.29B hands, 5,000,000 duplicate pairs per duel.

| Hands | Shipped (floored) vs pooled | Signed + guests vs pooled | Signed, solo vs pooled |
|---|---:|---:|---:|
| 1.07B | −70.96 ± 0.85 | −5.12 ± 0.76 | +19.47 ± 0.60 |
| 4.29B | −34.51 ± 0.76 | +8.05 ± 0.73 | +26.37 ± 0.55 |

Head to head at 4.29B the signed books beat the shipped book by +57.87 ± 0.71 (guests) and +66.15 ± 0.68 (solo). Double precision made no material difference (+0.24 ± 0.52 against the compact twin). The signed books have nearly stopped improving by 4.29B, while the floored book is still gaining, so the gap narrows with volume.

The shipped checkpoint's header carries the same seed, guest share, hand count and guest-deal count as the signed run, so the comparison differs in the learning rule and possibly in worker count, which the header does not record.

Full tables, per-duel sources, checksums and the exact commands are in [VOLUME-TESTS.md](VOLUME-TESTS.md).

## What changed in the code

Against v3.0.0 (`19f7ee0`), 7 files modified and 3 added, 115 lines added and 14 removed in the modified files:

| File | Change |
|---|---|
| `competition/engine23/learn.hpp` | `RIFFLE_PLAIN_REGRET` flag; `normalize()` takes the positive part |
| `competition/engine23/Makefile` | `plain` and `test_translate` targets; `test` runs both |
| `competition/engine23/test_training.py` | resume and difference checks for `train-plain` |
| `competition/engine23/kernel.cpp` | `priced_action_near()` |
| `competition/engine23/player.py` | `RIFFLE_TRANSLATE_BP`, off by default |
| `competition/engine23/test_translate.cpp` | new test |
| `competition/paired.py`, `competition/test_paired.py` | new paired report and its test |
| `scripts/check-strategy.sh` | runs `test_paired.py` |
| `competition/engine23/records/sha256.json` | `learn.hpp` entry updated from `cb4f287c…0102` to `4848ed89…8c2d` |

The last row matters: `verify.py` pins the hash of `learn.hpp`, so editing that file without updating the pin makes `verify.py` fail. The first audit pass missed this; it was caught while preparing the GitHub branch.

No default behaviour changes. No shipped policy, record, README, release note or version number was touched.

Tests run on the patched v3.0.0 tree, on macOS without OpenMP, using a single-thread stand-in for `omp.h`:

- `make -C competition/engine23 test` with the stand-in: `test_prices`, `test_translate` and `test_training.py` pass ("All 3 feature modes passed resume, promotion, paired play and corruption tests.").
- `python3 competition/engine23/verify.py`: exit 0.
- `python3 competition/test_paired.py`: exit 0.

## What was not done

- No real OpenMP build. Every binary here was single-threaded.
- No MIT-engine match of any kind, so `competition/test_player.py` (28 tests) and the panel were not re-run.
- No Node tests or typecheck, none of the scipy-dependent tests, and `scripts/check-strategy.sh` was not run end to end.
- No second training seed, no floored retrain, nothing beyond 4.29B hands.
- Hypothesis 3 (thin rows) is open.

## Known issues left in the changes

- `competition/paired.py` labels any pair not passed to `--exploratory` as "(confirmatory)", which mislabels the six-seed panel.
- `competition/engine23/test_translate.cpp:195` compiles with one `-Wmissing-field-initializers` warning.

Both were found by the workers and left alone under the brief's rule of one fix-and-verify cycle per issue.

## Where things are

- GitHub: `richrichwang/riffle-engine` `main` holds the code changes above and this folder as `research/audit-3.0.0/`, without the policy files. It was merged by fast-forward from branch `audit/3.0.0-signed-regret`, two commits on top of `v3.0.0`. The `v3.0.0` tag and its release still point at `19f7ee0`.
- Zip: `Riffle-3.0.0-audit.zip` holds that tree, the twelve signed-regret policies, the three 4.29B checkpoints needed to train further, and the patches.
- The signed-regret policies are identified by the `SHA256SUMS` files in `books-1.07B/` and `books-4.29B/`.
