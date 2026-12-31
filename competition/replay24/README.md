# Fixed replay and explicit mode-0 candidate

This folder answers one question before any match budget is spent: when a different policy book is configured, does the player actually act differently on the same public states? It does not say which player is stronger. That needs matches in the pinned MIT 2026 engine.

## What is here

| File | Purpose |
|---|---|
| `standin/skeleton/` | A local stand-in for the MIT Python skeleton, written from the behaviour Riffle's code and tests rely on. It is not the pinned engine. |
| `replay.py` | `record` plays 300 hands once and writes a fixture. `replay` feeds the recorded states to any number of player paths and counts differing actions by street. |
| `fixture.ndjson` | The recorded hands: six 50-hand segments, the last one at the end of a match. Hero is the default `match` player, recorded with the player and kernel of commit `62b1839`. The opponent is a scripted bettor that mixes tree sizes with unusual ones. SHA-256 `c46de678c2bd8c07dcf30d69c449e3c1323721421d5d3365d3f74daf0854784b`. |
| `test_live.py` | Load guards, the unchanged default, the candidate, the audit log and bounded translation. |
| `records/` | Output of the replays that were run. |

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

Build the kernel, then run the checks (about one minute):

```sh
make -C competition/engine23 OUT=/tmp/riffle23 /tmp/riffle23/equity.so
python3 competition/replay24/test_live.py /tmp/riffle23/equity.so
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
