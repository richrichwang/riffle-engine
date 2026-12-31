# Fixed replay and explicit mode-0 candidate

This folder answers one question before any match budget is spent: when a different policy book is configured, does the player actually act differently on the same public states? It does not say which player is stronger. That needs matches in the pinned MIT 2026 engine.

## What is here

| File | Purpose |
|---|---|
| `standin/skeleton/` | A local stand-in for the MIT Python skeleton, written from the behaviour Riffle's code and tests rely on. It is not the pinned engine. |
| `replay.py` | `record` plays 300 hands once and writes a fixture. `replay` feeds the recorded states to any number of player paths and counts differing actions by street. |
| `fixture.ndjson` | The recorded hands: six 50-hand segments, the last one at the end of a match, 1,467 hero decisions. Hero is the default `match` player. The opponent is a scripted bettor that mixes tree sizes with unusual ones. Recorded in the reference Linux image, and its first line names that environment: Linux aarch64, glibc 2.39, g++ 14.2.0, Python 3.12.3, numpy 2.3.5. The player and kernel of commit `62b1839` record the same bytes there. SHA-256 `403bc0c7c792ef92a295d6daac01a989de6e9a1a9bb399cf1756a45d5489c38f`. |
| `test_live.py` | Load guards, the unchanged default, the candidate, the audit log and bounded translation. Exact against the fixture and the record in the recording environment. Elsewhere those two checks count the differences and skip. |
| `records/` | Output of the replays that were run, made in the recording environment. |

## Platforms and exact replay

The default player's actions are not bit-identical across platforms. The fixture is therefore exact only where it was recorded, and a paired match comparison must run both policies in one environment: same machine type, C library, compiler and interpreter. Chips or action counts taken from two environments differ by platform as well as by policy, and the platform part cannot be subtracted afterwards.

The cause is one line. `calculate()` in `competition/equity.cpp` orders the opponent's possible holdings by made-hand score with `std::sort` before it weights them for a bet. Nearly all holdings tie with others, `std::sort` leaves the order of ties open, and the standard libraries of Apple clang and g++ leave them in different orders. On the two streets with cards to come the runouts are then drawn from one random stream in array order, so each holding meets different cards. The equity estimate moved by up to 0.036 on these hands, and a decision near a threshold flips. On the last street only the order of a sum changes, by about 1e-15. Only calls that carry a bet-pressure weight take this path: 179 of the 1,189 kernel calls on the earlier fixture, of which 146 returned a different value. With `std::stable_sort` in a scratch copy, macOS and Linux agreed bit for bit on all 1,189. The fix was not made here because it changes how the shipped default plays.

`exp` in the two C libraries also differs by one unit in the last place in 23 of 201,538 calls. No result changed because of it on these hands, but nothing rules that out on others. Python 3.12 and 3.14 passed bit-identical arguments to the kernel in every call.

What the checks do about it:

- `replay.py record` writes the platform, C library, kernel compiler, Python and numpy into the fixture header. The compiler is read from the kernel file, which names it on Linux and does not on macOS.
- In the recording environment (same system, machine, C library, compiler and Python minor version) `test_live.py` requires zero differing decisions, the same recorded hands byte for byte, and counts equal to `records/signed-4.29B.json` for every path it runs.
- Anywhere else those two checks print how many decisions differ and skip, with a message that exact replay is only guaranteed in the recording environment. A kernel with no compiler name is never taken for the recording environment. `--require-exact` turns the skip into a failure.
- Every other check runs on every platform, including one that records the hands again locally and replays that recording exactly.

On the campaign's macOS host (Apple clang, Python 3.14.2) the default player differs from this fixture in 1 of 1,467 decisions, on the fifth street. The earlier fixture, recorded on that host (SHA-256 `c46de678c2bd8c07dcf30d69c449e3c1323721421d5d3365d3f74daf0854784b`, in this folder up to commit `ef94263`), differs from the reference image in 2 of 1,469: hand 88, a raise at equity 0.7842 where macOS computed 0.7787 against a threshold of 0.78, and hand 93, a call at 0.3944 where macOS computed 0.3921 against 0.3933. The two fixtures share 288 of 300 hands. The other 12 follow hand 88 in the second segment.

## Recorded replays

`records/signed-4.29B.json` holds the replay of eight paths on the fixture in the recording environment. `q0` and `q15` are the signed-regret books `q0.h4.bin` (SHA-256 `ef424570…f552`) and `q15.h4.bin` (`6fcecde6…4b6a`), kept outside the repository. Differing decisions out of 1,467:

| Comparison | Reference Linux image |
|---|---|
| `match` vs recorded | 0 |
| `ensemble` vs `match` | 135 |
| `ensemble` with `RIFFLE_PRICED=q0.h4.bin` vs `ensemble` | 0 |
| `candidate` q0 vs `ensemble` | 28 |
| `candidate` q15 vs `ensemble` | 25 |
| `candidate` q15 vs `candidate` q0 | 19 |
| `priced` vs `match` | 314 |
| `priced` vs `ensemble` | 381 |
| `candidate-priced` q0 vs `priced` | 334 |
| `candidate-priced` q15 vs `priced` | 150 |
| `candidate-priced` q0 vs `ensemble` | 472 |
| `candidate-priced` q15 vs `ensemble` | 354 |

Historical, macOS arm64 with Apple clang, on the earlier fixture of 1,469 decisions (the record at commit `310ba1a`), in the same order: 0, 133, 0, 25, 23, 18, 315, 383, 335, 147, 472, 353. The two rows of numbers come from different recorded hands and different platforms, so they are not a paired comparison.

## Lead protection switch

`RIFFLE_LEAD_PROTECTION=0` turns lead protection off in every mode that has it. Unset or `1` is the default and leaves every decision as it was: `match` still replays the recording with 0 differences, and the check `test_default_match_is_unchanged` runs with the switch code in place. Any other value is an error at start.

The fixture's last segment begins 45 of its 300 hands with the lead locked. `records/lead-protection.json` holds the replay with the switch on and off, book `q0.h4.bin`, in the recording environment. Differing decisions out of 1,467:

| Comparison | Reference Linux image |
|---|---|
| `match` off vs `match` | 27 |
| `match` off vs `chips` | 0 |
| `ensemble` off vs `ensemble` | 29 |
| `priced` off vs `priced` | 44 |
| `candidate` q0 off vs `candidate` q0 | 28 |
| `candidate-priced` q0 off vs `candidate-priced` q0 | 37 |

Every differing decision is in a locked hand. `chips` is `match` without lead protection, so the two agree once the switch is off. The replay is open loop, so these counts show the switch reaches the decisions and say nothing about chips. Each path's report carries `lead_protection`: the switch as the player read it and the number of hands it began locked.

## The candidate modes

`ensemble` asks for the calibrated book (feature mode 2) through `RIFFLE_CALIBRATED`. It never reads `RIFFLE_PRICED`, so pointing `RIFFLE_PRICED` at a signed book changes nothing in `ensemble`.

Two modes make a feature-mode-0 book drive decisions explicitly:

| Mode | Behaviour | Book |
|---|---|---|
| `candidate` | Same logic as `ensemble`: range model, close-decision table switches, downside adjustment, match utility, lead protection | `RIFFLE_CANDIDATE`, feature mode 0 |
| `candidate-priced` | Same logic as `priced`: the table decides wherever it has a trained row | `RIFFLE_CANDIDATE`, feature mode 0 |

Both need `RIFFLE_CANDIDATE=<book>` and `RIFFLE_CANDIDATE_SHA256=<digest>`. There is no default file. The digest is required because the book header records the feature mode but not the regret rule: a signed book and a floored book with the same settings differ only in their bytes.

Every book load now checks the file first (`engine23/books.py`) and raises `BookMismatch` with the reason: missing file, wrong format, wrong length, wrong feature mode, or a digest that differs from `RIFFLE_<SLOT>_SHA256` when that is set. Damaged rows are still caught by the kernel's checksum.

## Audit log

Set `RIFFLE_LIVE_LOG=<file>` to append one JSON line per event. It is off by default and only observes. `test_live.py` checks that actions are identical with it on and off.

| Event | Fields |
|---|---|
| `policy` | slot name, file name, SHA-256, feature mode, deals, resolution, guests, rows, whether pinned |
| `lookup` | hand, street, seat, `outcome`, `tree`, `bound_bp`, `distance_bp`, `accepted`, wagers, translated wagers, node, row, effective stack, pot, amount due, proposal, nanoseconds, and the public wager line when off the tree |
| `decision` | hand, street, baseline action, whether the table switched it, final action |
| `hand` | hand, chips won, first street with a switch, translated and off-tree lookups in the hand |
| `summary` | the per-street totals, written when the player closes the log |

Outcomes are `exact`, `unvisited`, `off_tree`, `translated`, `translated_unvisited` and `rejected`. Off-tree and unvisited are never merged. `distance_bp` is the smallest bound at which the kernel accepts the history, found by asking the kernel itself, so it cannot drift from the rule that plays.

```sh
python3 competition/engine23/livelog.py LOG.ndjson
```

## Run it

Build the kernel, then run the checks (about one minute, 16 checks):

```sh
make -C competition/engine23 OUT=/tmp/riffle23 /tmp/riffle23/equity.so
python3 competition/replay24/test_live.py /tmp/riffle23/equity.so
```

In the reference image add `--require-exact`, so that a run which is not recognised as the recording environment fails instead of skipping. Add `--signed q0.h4.bin` to compare the signed book's paths with the record as well.

To record the fixture again, run this in the environment that should become the reference, then update the SHA-256 and decision count in `test_live.py` and replay the paths into `records/`:

```sh
python3 competition/replay24/replay.py --kernel /tmp/riffle23/equity.so record competition/replay24/fixture.ndjson
```

Replay any set of paths. The first lines of output compare each path with the recording, the rest compare paths with each other:

```sh
python3 competition/replay24/replay.py --kernel /tmp/riffle23/equity.so replay competition/replay24/fixture.ndjson \
  --path 'match=match' --path 'ensemble=ensemble' \
  --path "signed=candidate;RIFFLE_CANDIDATE=$BOOK;RIFFLE_CANDIDATE_SHA256=$(shasum -a 256 "$BOOK" | cut -d' ' -f1)"
```

With the pinned skeleton staged by `sources.py`, add `--skeleton "$stage/0/python_skeleton"` to run the same fixture on the real state classes. That route is written but untested here, because the pinned skeleton was not available. If the pinned rules reject a recorded action the replay stops and says so.

## Limits

- The stand-in agrees with the trained betting tree at all 6,909 decision nodes (`engine23/test_prices.py` run against it). Its minimum-raise rule for other sizes and its button numbers on the two toss streets are inferred, not checked against the pinned engine.
- The replay is open loop. Every path sees the recorded states, including ones its own earlier action would not have reached.
- The fixture's opponent is scripted. Its share of off-tree lookups is lower than the 40.4% measured against the public opponents, so counts here do not predict match counts.
- A differing action shows the book is consulted. It carries no information about chips or wins.
- Exact replay holds in one environment only. See "Platforms and exact replay".

## Prepared for the untrained-price comparison

These are ready and have not been run on development deals, because that needs the pinned engine.

| Arm | Setting |
|---|---|
| Exact fallback | `RIFFLE_TRANSLATE_BP` unset or `0`. An off-tree history falls back to the range-based player at the true price. |
| Bounded translation | `RIFFLE_TRANSLATE_BP=<bound>`, 1 to 5000 basis points of call price. Beyond the bound, or when the tree has no matching raise, the kernel refuses and the true price is used. |

```sh
for bound in 0 50 150 400; do
  RIFFLE_TRANSLATE_BP=$bound RIFFLE_LIVE_LOG=$out/live-$bound.ndjson \
  RIFFLE_CANDIDATE=$BOOK RIFFLE_CANDIDATE_SHA256=$DIGEST \
  python3 competition/match.py "$cache" --ids 4 5 --modes candidate --seed $DEV_SEED --pairs $PAIRS --metrics --breakdown > $out/dev-$bound.ndjson
done
```

Each arm replays the same deal seeds, so chips pair by seed. The log gives translation distance, accepted and refused requests, effective stack, switches and lookup time by street. `match.py` gives chips, clock and fallback counts. The bounds above are placeholders: freeze the list and the development seeds before the first run.

Not built:

- **Sparse rows by visit count.** A packed book keeps probabilities only. Visit counts are in the training checkpoint. The log records the row index of every lookup, so a reader for the checkpoint's count field can join them. That reader does not exist yet.
- **Targeted expansion for frequent sizes.** This is a training change: new raise sizes in `train22/game.hpp`'s menu change the tree, the row count and every checkpoint, so it needs a retrain from zero and a new feature-compatible book. The `line` field of off-tree lookups gives the size histogram to choose from once development matches exist.
