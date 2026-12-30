# Offline self-play for 2026 Toss or Hold’em

This experiment trains the discard and betting strategies together on the [2026 game](https://github.com/mitpokerbots/class-resources-2026/blob/main/variant.pdf). Use the trained model directly, or resume the checkpoint supplied with the experimental bundle. The competition client plays only the local protocol. All self-play, policy fitting and benchmarking happen separately.

See [training and independent match results](../../TRAINING.md) for performance, tested limitations and default selection.

## Build and run

Use a Linux x86-64 host with GCC, OpenMP, Make and Python 3.10+. These commands start at the repository root. A local build targets the current CPU. The trainer creates a checkpoint after each specified number of batches and always at the target.

```sh
make -C competition/train22
t=build/train22/train
"$t" --threads 8 --seed 2233 --batch 262144 --hands 67108864 --every 64 --out build/demo.ckpt
"$t" --threads 8 --resume build/demo.ckpt --hands 134217728 --out build/demo.ckpt
python3 competition/train22/pack.py build/demo.ckpt build/demo.rfl --loss 0.1
```

`--hands` is the cumulative training target. Stop at a batch boundary for a reproducible split. A partial final batch counts as an update. The on-disk state preserves both players' regrets, linear averaging sums, sampled action baselines, stream key, batch size and number of completed updates. It checks the format and a checksum on read and replaces the prior file by rename after a successful close. Use a separate output for forks. Checkpoints are little-endian binary files for this build family. Conserve the original when changing compilers or worker layout.

To resume the bundled checkpoint on a larger machine, set the worker count to the actual cores available. For example, on a machine with 128 CPU workers and room for their buffers, the following command sets a target of 4,294,967,296 hands.

```sh
build/train22/train --threads 128 --resume ../Riffle-3B.ckpt --hands 4294967296 --every 256 --out build/continued.ckpt
```

The training counter accepts 64-bit targets up to 10¹⁵. That capacity is separate from measured throughput. A different thread count changes the floating-point grouping and may change the learned strategy.

## Training game

- A single trajectory deals ten distinct cards. Each player starts with 400 chips. The button posts one, the other player posts two. Both players receive three private cards, two random cards flop, the big blind exposes one card, the button sees that choice and exposes one card, then betting continues on a four-card board followed by a turn and river. The six-card final board and two remaining private cards determine the best five. On an early all-in both still choose discards. Forced checks require no strategy row.
- Betting includes folds facing a price, checks, calls, a small blind open to four, half-pot and pot opens after a check or on later streets, selected pot raises and shoves. The menu is capped at two aggressive actions per street. Sizes that exceed the stack are merged into all-in. Each discard offers all three cards. The [rule test](test_rules.py) compares final payoffs and available actions with the official engine. Legal wagers outside this menu are possible in the official game.
- All 22,100 initial triples map to 1,755 suit-equivalent classes. Discard buckets combine strength, rank and whether sharing a card connects with the public board. Later groups use made-hand strength relative to the board, draws, overcards, compressed stack information and current legal actions. The finite index reserves rows for impossible combinations. We measure queries served in play separately. The grouping merges some histories, so the perfect-recall convergence theorem does not apply.
- The [sampler](sample.hpp) alternates the traversing seat by deal number. It integrates a traverser's known fold payoff exactly, samples other choices with 45% uniform exploration and 55% current conditional strategy, and samples the other player from the current strategy. With a running action baseline b fixed for this batch, the estimate for the sampled action is b plus (continuation − b) divided by sampling probability. Other unknown actions use b. An inverse prefix sampling probability corrects updates for prior traverser choices. The other seat contributes reach-corrected average strategy mass. The aggregate regret update clips negative cumulative regrets to zero once per batch. Later batches receive linearly larger average weights. This is an outcome-sampling MCCFR+ variant. A trajectory includes exploration, and many end in folds. Reported counts are neither completed showdowns nor exhaustively traversed games.
- Each rank holds a shared, read-only policy and private worker deltas. A local reduction combines thread buffers before any clipping. A distributed run sums the deltas across ranks before updating the identical replicated tables. The stream derives each deal from its absolute index and a mixed run key. Parallel ranks own disjoint index intervals. Evaluation uses a separate counter domain.

## Parallel and device builds

Each rank can request 1–256 CPU workers. With `--layout auto`, the trainer uses a dense 6.48 MiB update array per worker up to 32 workers. Above that it uses a private 16-bit index and allocates pages of 256 updates as new rows are reached. Pages are reused across batches. This saves space for small per-worker shards. The worst case is still about 1.65 GiB for 256 workers plus global tables and MPI buffers per rank. Use `--layout sparse` or `--layout dense` to compare layouts. The sparse path preserves double precision and merge order. The 128- and 256-worker tests oversubscribe nine logical CPUs. Stragglers at the batch barrier limit scaling. Use the [local scaling tool](scale.py) to select threads.

```sh
python3 competition/train22/scale.py build/train22/train --workers 1 4 8
make -C competition/train22 mpi
mpirun -np 2 build/train22/train-mpi --threads 4 --hands 16777216 --batch 262144 --out build/mpi.ckpt
```

MPI requires standard development headers and a launcher. Allocate disjoint cores to ranks through the cluster scheduler. Use a common filesystem for resumed input and let rank zero write the checkpoint. Every rank must use the same settings and identical starting file. Only the main thread enters collectives. Each reduction carries about 6.48 MiB of updates. Larger batches amortize this cost but also change the update frequency.

The accelerator path uses OpenMP target teams with per-entry atomics. It copies the current policy and a zeroed update buffer for each batch and copies the result back for a CPU update. It refuses silent CPU fallback. Supply GPU flags for the actual offload toolchain. A GPU and a cluster were unavailable here. This implementation still needs testing on accelerator hardware and multiple machines.

```sh
make -C competition/train22 target GPUFLAGS=-foffload=nvptx-none
OMP_TARGET_OFFLOAD=MANDATORY build/train22/train-target --threads 4 --hands 1048576 --out build/device.ckpt
```

The recorded [parity checks](parity.ndjson) used the local Open MPI 5 runtime with a minimal local declarations header because development headers were missing. Two local ranks with one worker each matched two local threads byte for byte. With two workers per rank, regrouping floating-point sums changed the checkpoint. The host test of the target kernel matched the one-thread checkpoint using one team, one thread and `-ffp-contract=off`. It sets `RIFFLE_TEST_HOST=1` only in that test. These results establish no GPU speedup.

## Deployment and compression

`pack.py` searches each average strategy row for a uniform or pure representation, then integer probability grids from 6 through 30 bits, with an unrounded fallback. It uses largest-remainder allocation with the final probability implied, compresses the stream with zlib, reloads it and checks every probability against the source. The precise guarantee is about **additional worst-case payoff loss caused by rounding**. It is not absolute exploitability or a proof that the original policy is good.

For a single seat, two versions of its policy can be coupled so their actions first differ at a node with probability at most the total variation distance of that row. Each seat makes at most two decisions on each betting street and one discard. With maxima d over rows on the five stages, the union bound is twice the sum of the four betting maxima plus the discard maximum. Net outcomes range from −400 to 400. Multiplying by 800 bounds the change in expected chips against every fixed opponent, and therefore the drop in the minimum payoff over opponents. The bound assumes identical action mapping and fallback on unseen rows in the same abstract game, up to numerical rounding. It cannot certify the model's abstraction, an adaptive match, a new bet menu or a 99% EV ratio near zero. This byte search is local to each row and does not prove global minimum file size.

- `trained` samples the compressed average policy with the standard lead lock and last-hand recovery. `trained-chips` disables match overrides. `hybrid` uses the policy for preflop and discards, then switches to the adaptive [range and match model](../belief22/README.md) on later streets. `blend` uses the opponent model throughout its supported decisions without the self-play table. All are optional. The original `match` default is unchanged.
- `selective` keeps the original player in charge of large wagers and its existing value raises. It permits the learned table to switch between discards within 0.005 estimated showdown share, to change calls or folds up to six chips near the pot-odds cutoff, or to raise just below the value threshold with at most 12 incremental chips and at most pot plus price. It also uses the last-hand recovery rule. See [the exact thresholds](player.py). Selective tests combine those changes, so wins cannot be attributed to the table alone.
- The bridge uses visible information only. It rebuilds the owner's original triple from the retained pair and its own exposed card, converts street-local wagers into total commitments, and checks raise legality. Lookup misses, bets beyond the raise cap and unsupported actions fall back to the existing player. Coverage counts queries served before any final-hand override. The [test](test_bridge.cpp) reproduced the same row and actions for 787,445 public observations.
- Follow the [competition setup](../README.md) for the official engine and pinned opponents. The harness compiles the appropriate library automatically. The optional `RIFFLE_POLICY` environment variable selects a different packed policy. Use the archive's trained.rfl file by default. To use the standalone runner, build train22/kernel.cpp instead of equity.cpp and set `RIFFLE_BOT_MODE=trained`, `hybrid` or `selective`.

```sh
python3 competition/match.py "$cache" --ids 4 5 --modes match trained hybrid blend --seed 22901 --pairs 1 --metrics
python3 competition/train22/run_panel.py "$cache" --jobs 4 > build/panel.ndjson
python3 competition/train22/run_panel.py "$cache" --selective --start 22401 --jobs 4 > build/held.ndjson
python3 competition/train22/run_panel.py "$cache" --confirm --start 22501 --seeds 24 --jobs 4 > build/confirm.ndjson
python3 competition/report.py build/panel.ndjson
python3 competition/report.py build/held.ndjson
python3 competition/report.py build/confirm.ndjson
```

## Validation

```sh
make -C competition/train22 test
python3 competition/train22/test_rules.py "$cache" build/train22/rules --traces 100000
python3 competition/train22/verify.py
python3 competition/train22/verify.py --checkpoint ../Riffle-3B.ckpt
python3 competition/train22/parity.py build/train22/train build/train22/train-mpi build/train22/train-target
```

The [official engine replay](test_rules.py) covered 100,000 trajectories and 2,443,043 menu entries. The C++ test also ran 100,000 sampler stress trajectories. AddressSanitizer and UndefinedBehaviorSanitizer passed with leak detection disabled. During development a four-card scoring bug and a low-probability sampling bias affected an initial pilot. The archived run began afresh after both fixes. No pilot hands were added to the candidate.

## Exact response audit on reduced games

[response.cpp](response.cpp) builds eight small games from keys 28800 through 28807. Each seat has two equally likely triples sharing one card. Two equally likely outcomes are possible on each of the three public streets, disjoint from all private cards. This makes 32 equally likely initial worlds per game. The betting menu, blinds, chip stacks, discard ordering and showdown rules are unchanged. The responder knows the restricted distributions and can remember the full public history.

At every node the evaluator groups worlds by the responder's own triple, public cards, wagers and exposed cards. Seeing the same exposed card from different triples cannot reveal its hidden slot. The evaluator sums over chance and the fixed opponent's action frequencies before maximizing across the responder's legal actions. It separately computes the value if neither seat deviates, checks zero-sum symmetry across both runs and verifies that the best response is at least as good as staying with the policy. Untrained rows use identical uniform fallback. No match clock, lead override or extra bet size is available here.

The seven columns of [the audit](response.ndjson) use the original average, the deployed table, then rounding on only preflop, discard, flop, turn and river in order. Each is re-optimized separately. The loss to seat 0 equals the increase in seat 1's best response, and conversely. In these reduced games the largest observed extra loss from packing every stage was 0.001240 chip. Rounding only the river produced the largest single-stage increase at 0.001414 chip. Stage costs need not add because errors can cancel and responses can change. The mean of the two best-response payoffs across the eight games was 61.446 chips before rounding. The fixed policy learned on a full deck faces opponents who know the specially restricted chance supports. This figure cannot be extrapolated to play on a full deck.

```sh
make -C competition/train22 response
python3 competition/train22/response.py build/train22/response ../Riffle-3B.ckpt competition/train22/trained.rfl > build/responses.ndjson
python3 competition/train22/verify.py --checkpoint ../Riffle-3B.ckpt
```
