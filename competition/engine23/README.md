# Price-aware Toss or Hold’em engine

Riffle trains an offline two-player competition policy with both public discards, two raises per betting round and a 400-chip stack per player. The normal Hold’em [multiway module](../../research/table23/README.md) and [subgame solver](../../research/continuation23/README.md) implement different rules. Those policies cannot be loaded by the MIT player.

[Results](../../UPGRADES.md) · [Fitted clusters](../cluster23/README.md) · [First-discard lookup](../cluster23/first_lut.md) · [MPI and offload](distributed.md) · [Match instructions](../README.md)

## Download training data

The four serving policies are included with the source. For optional artifacts, extract each ZIP into a separate folder next to your source checkout. The [quick start](../../README.md#resume-the-main-run) gives a complete restart example.

| Archive | Use |
| --- | --- |
| [Checkpoints](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Checkpoints-3.0.0.zip) | Use `train-long` and `pack-long` for Priced. The first-discard lookup is optional. |
| [Models](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Models-3.0.0.zip) | Set `K` to the absolute path of the extracted `baselines` directory for the response experiment below. |
| [Wide](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Wide-3.0.0.zip) | Use `train` and `pack` with `checkpoints/Wide.ckpt`. |
| [Training history](https://github.com/richrichwang/riffle-engine/releases/download/v3.0.0/Riffle-Training-History-3.0.0.zip) | Earlier trials and controls. Files in `checkpoints/train22` need the [previous trainer](../train22/README.md). |

## Build and play

Use a little-endian Linux host with C++17, OpenMP, Make and Python 3.12. Build from the repository root. The C++ training and paired-play commands have no Python dependencies. The optional match commands use the pinned upstream MIT engine, its Python skeleton and pkrbot 1.0.4. Follow the [cache preparation instructions](../README.md) before running third-party bots.

```sh
make -C competition/engine23 all long
make -C competition/engine23 test
make -C competition/cluster23 check
python3 competition/engine23/verify.py
b=$PWD/build/engine23
e=$PWD/competition/engine23
python3 "$e/legacy.py" "$b/previous.old"
"$b/arena" "$e/priced.bin" "$b/previous.old" 50000000 4 239579
python3 "$e/test_prices.py" "$CACHE" "$b/equity.so" "$e/priced.bin"
python3 competition/match.py "$CACHE" --ids 4 5 --modes match blend ensemble \
  --seed 23780 --pairs 1 --metrics --breakdown
```

For standalone use, prepare the competition folder and the official skeleton as in the parent instructions, including the engine23, cluster23, train22 and belief22 folders. Set `RIFFLE_KERNEL` to the absolute path of this build's equity.so. To use the official build command in the copied bot directory, copy [commands.json](commands.json) from engine23 into the bot root instead of its lightweight equivalent. Select a player with `RIFFLE_BOT_MODE`. The supplied default configuration remains the lightweight match player.

| Mode | Decisions |
|---|---|
| match | Existing equity player with a guaranteed-win lock |
| legacy | Archived 3.22B table with pooled prices, for replay |
| trained or priced | Exact modeled betting history, original hand features with a kicker split |
| clustered | Distribution clusters with nearest-center action alignment |
| calibrated | Distribution clusters with fitted within-triple action ordering |
| field | Population response built from independent prices, a pooled prior and rollouts against four frozen policies |
| hybrid | Priced table through the discards, then opponent range inference and match utility |
| selective or cluster-safe | Limited changes near the baseline's indifference thresholds using the priced or calibrated book |
| ensemble | Calibrated close decisions plus discard-response estimation, blended range inference, river downside adjustment and end-of-match utility |

The match runner can also select trained-chips without lead protection. The trained, trained-chips, hybrid and selective names now use the price-aware table. Set `RIFFLE_LEGACY_22=1` or point `RIFFLE_POLICY` at an old-format book for archival reproduction. Explicit priced, clustered and calibrated use their own paths. Override them with `RIFFLE_PRICED`, `RIFFLE_CLUSTERED` and `RIFFLE_CALIBRATED`. Override the population response with `RIFFLE_FIELD`. These variables must be absolute paths when running the wire harness.

## What the odds fix changes

`tree.hpp` constructs the complete public betting tree for the selected menu. Exact commitments, seat, street and ordered sequence of bets or raises identify 6,909 decision histories. Checks, calls and seat changes can be recovered from those events. The discards are observed through the card features. Two holdings at the same public history can still be merged. At a 48-chip river pot, a 24-chip wager costs 24/96 to call and a 48-chip wager costs 48/144. The old lookup sometimes reduced both to the same response row. The [tests](test_prices.cpp) walk every decision history and inspect the actual public API. They check all 355 river lines admitting both non-all-in wagers.

The Python bridge replays only public actions. No opponent private cards cross it. Unsupported action histories and untrained rows return distinct codes. The bot falls through to its own equity estimate at the true call price, preserving the observed line. This handles legal off-grid actions without rounding. It does not run a full game-theoretic re-solve inside the competition client. The [ordinary Hold’em re-solver](../../research/continuation23/README.md) is separate.

## Train

```sh
b=$PWD/build/engine23
"$b/train" --out "$b/start.ckpt" --threads 4 --hands 4194304 \
  --seed 231217 --cluster 0 --resolution 2 --population 15
"$b/train-long" --resume "$b/start.ckpt" --from-precision compact \
  --out "$b/long.ckpt" --hands 67108864 --threads 4 --every 16777216
"$b/train" --describe "$b/long.ckpt"
"$b/pack-long" "$b/long.ckpt" "$b/my.bin"
"$b/arena" "$b/my.bin" competition/engine23/priced.bin 200000 4 7234
```

- `--hands` is a cumulative number of sampled training trajectories. It includes folds. Each deal trains one traversing seat and the seat alternates. This is variance-reduced outcome sampling with positive cumulative regrets. Fold utility is known exactly. Other actions use 45% exploration plus 55% conditional strategy, a running action-value baseline and inverse sampling probability corrections. Later trajectories receive linearly larger average weights. Baseline observations are clipped to the payoff range. Regrets are updated per trajectory under row locks. Asynchronous workers are scheduling-dependent. One-worker restarts reproduce the same model state (settings, counters and every row) and the same packed policy. The checkpoint files still differ, because each records its own restarts.
- `--population` is an integer percentage from 0 to 99. A guest opponent plays a tight, passive or aggressive rule policy. Its play contributes to the traverser's updates and is excluded from the average policy. This changes the learning objective. All three guest types are simple synthetic styles. The controls below include self-play without guests.
- `--cluster` selects 0 for the fast features, 1 for aligned distributions, or 2 for calibrated distributions. `--resolution` can be 1, 2, 4, 8 or 16. The split orders the 91 possible private rank pairs by high card then low card, with the first cut at a queen or higher. It applies after the discards. Resolution 16 reserves 10,582,815 rows with fast features. Some card features or refinements cannot coexist. Count populated rows separately.
- `--threads` allows 1 through 256 per process and verifies the actual team size. Compact checkpoints use 64 bytes per row. The long build uses 128 with double-precision regret and strategy sums and 64-bit visit counts. Baselines and per-action probabilities stay single precision. Use the long build for extended work. It continues a compact checkpoint only when `--from-precision compact` states the conversion. The reverse conversion is rejected. These files use the host data layout. Architecture, evaluator, feature mapping and model weights must match.
- Four trainers share this command line. `make all` builds `train` (floored regrets, compact rows), `make long` adds `train-long` and `pack-long`, and `make plain` adds `train-plain` and `train-long-plain`, which keep signed cumulative regrets. `pack` reads compact checkpoints of either rule. `pack-long` reads both precisions.
- Checkpoints are version 2310. Besides seed, feature mode, guest percentage, resolution and counters they record the regret rule, the row precision and one history entry per training process: its range of trajectories, worker count, the code revision of the binary and the SHA-256 of the checkpoint it started from. `train --describe FILE` prints this as JSON and verifies the file. Any of the four trainers can describe any checkpoint. The revision comes from git at build time, with `-dirty` for uncommitted changes. Pass `make REVISION=...` to state it where git is absent. A trainer refuses a checkpoint written under the other regret rule. It refuses the other precision too, apart from the stated compact-to-double conversion.
- Version 2301 and 2303 snapshots, which every release up to 3.0.0 wrote, do not say which regret rule made them. Nothing infers it. State it with `--legacy-rule floored` or `--legacy-rule signed`, using the trainer built for that rule and precision. `--migrate OLD --legacy-rule RULE --out NEW` rewrites the snapshot as a current checkpoint without training. `--resume OLD --legacy-rule RULE` continues from it directly. The result is marked as declared and keeps the SHA-256 of the snapshot. Its earlier worker counts stay unrecorded. `--migrate` with `--from-precision compact` converts precision without training. The packers and the synchronous trainer accept snapshots only after migration.
- Deployment uses four unsigned 16-bit slots per row, including unused slots. Nonempty rows sum to 65,535. The packer reopens every export, checks row masses, records maximum per-street total variation and reports a conservative per-seat rounding penalty in chips. Each seat can act twice on each betting street and once at discard. Multiplying the sum of these distance bounds by the 800-chip payoff span gives the penalty for the raw policy under shared fallback behavior. This does not certify exploitability or match outcomes. Zero mass means no observation.

## Long runs and evaluations

```sh
python3 competition/engine23/campaign.py build/example --threads 4 \
  --resolution 2 --population 15 --cluster 0 --targets 1000000 4000000 --pairs 100000
```

Reissue the same command with new targets appended to extend it. Each stage saves a long checkpoint, a deployable book, hashes, measurements and a paired comparison if a prior exists. An interrupted stage restarts from the preceding completed stage. Do not change the binaries inside a campaign. To switch hardware or builds, use a fresh output folder and a compatible checkpoint via `--resume`. With a supplied starting checkpoint the first new stage also has an opponent. Default evaluation uses 50 million seat-swapped pairs, or 100 million played hands. Computational cost grows directly with the hand budget.

For a long run the following are example **targets**. They require separately provisioned compute and sufficient storage. They have not been reached here.

```sh
python3 competition/engine23/campaign.py build/extended --resume "$CHECKPOINT" \
  --threads 32 --targets 10000000000 100000000000 1000000000000 3000000000000 10000000000000
```

The synchronous backend uses `--backend cpu`, `mpi`, `target` or `multi` with the long binaries in build/engine23/distributed/long. MPI modes take `--ranks`, using a shared filesystem. Build the matching targets in [distributed.mk](distributed.mk). Only fast features are available for accelerator execution. See [what was physically tested](distributed.md).

## Comparing policies

The raw arena samples cards in a separate random stream from training. Each pair reuses a deal and a random stream across swapped policies. If seat-zero net chip scores are A then B, the candidate's mean big blinds per 100 hands is 25 times the mean of A − B. The standard error uses independent pairs. The optional final mask selects the candidate's stages. Bits 1, 2, 4, 8, 16 and 32 denote preflop, first discard, second discard, flop, turn and river. Other decisions use the opponent book. Mask 0 must give zero chip difference. All raw books use uniform fallback for missing rows. The arena excludes bankroll management, inference, wire overhead and off-grid bets.

The MIT panel instead runs the complete bots over sockets in the official engine. It checks action legality, clock, card-sequence digests, both seats and zero-sum payoffs. To repeat the two panels, use fresh output directories.

```sh
python3 competition/engine23/panel.py "$CACHE" build/initial --seed 23400 --pairs 6 --jobs 2 \
  --modes match legacy priced calibrated cluster-safe ensemble field
python3 competition/engine23/panel.py "$CACHE" build/check --seed 23780 --pairs 10 --jobs 2 \
  --modes match blend ensemble field
cat build/check/*.ndjson > build/check.ndjson
python3 competition/report.py build/check.ndjson
```

The default public bot uses lead protection, so a strong match record can coexist with negative chips. Report both. The original `match` lacks the final-hand rescue used by several research modes. Comparisons measure complete policies. Opponents can change sampling when clocks run low. Only the public source pins in [pins.json](../pins.json) are used. No private championship strategy or commercial poker software is included.

## Population response

The new response tools are intended for offline experiments. First use `transfer` to reduce the variance of thinly sampled rows. It takes a checkpoint with fast features and a pooled policy. It uses the number n of sampled updates in the exact row to weight its average by n/(n+k) and the prior by k/(n+k). An empty row falls back to the available prior. The result keeps separate rows, even when the prior is shared. An identical mix at two prices can still be appropriate.

Then `improve` samples a frozen population in equal proportions, alternating seats. At each visited hero decision it tries every action on the same private cards and continuation random stream. It saves the aggregate advantage relative to the original mixed action, grouped by the observable row. It never stores a strategy keyed by the opponent's hidden holding. With at least 128 samples it chooses the largest positive advantage after subtracting three empirical standard errors and 50/n chips, and mixes that action with the source distribution. This is a heuristic against the specified population. Many actions are tested, and changing earlier actions also changes later reach. There is no monotone improvement or exploitability guarantee.

The experiment used these exact inputs. Set `K` to the baselines folder in the archive. `selection.bin` is the raw 2,415,919,104-deal checkpoint export. `prior.bin` is the corresponding transfer result with k=3,000,000. `solo.bin` is the 16,777,216-deal self-play control. When a raw checkpoint is available, the transfer command is `$b/transfer "$CKPT" "$b/previous.old" 3000000 "$b/prior.bin"`.

```sh
"$b/improve" "$K/selection.bin" "$b/reply.bin" 16777216 2 237711 .50 \
  "$K/selection.bin" "$K/64M.bin" "$K/solo.bin"
"$b/improve" "$K/prior.bin" "$b/field.bin" 25165824 1 238211 .50 \
  "$K/selection.bin" "$K/64M.bin" "$b/previous.old" "$K/prior.bin"
"$b/arena" "$b/field.bin" "$b/previous.old" 50000000 4 239101
"$b/arena" "$b/field.bin" "$K/matched.bin" 50000000 4 239102
```

The export header retains the self-play counter of the base. Extra rollouts are reported separately in [response records](records/response.ndjson). First experiment opponents in the file are previous, 1B and selection. Second experiment opponents are previous, 1B, selection, prior and fine (the wide trial). Both experiments use two million pairs per comparison. The old policy and the 2.42B source are in the training population for field. The 3.22B exact-history book in matched.bin was a later checkpoint of the same training lineage. It did not participate in the rollouts. The two public opponents are independent of this training pool.

## Evidence map

- [Training](records/priced.ndjson), [raw distributions](records/clustered.ndjson), [calibration](records/calibrated.ndjson), [wide trajectory](records/wide.ndjson) and [short controls](records/controls.ndjson). A restart changes the start counter. Seconds and rates restart there too.
- [Raw duels](records/duels.ndjson) report candidate and opposing training counters, feature IDs and independent seed identifiers. Mode −1 denotes the pooled predecessor. Seed 237013 compares guest training with solo self-play. Seeds 239101 and 239102 use field. Other fast-mode entries use unmodified raw tables.
- [Stage swaps](records/ablation.ndjson) and [smoothing sweep](records/transfer.ndjson). Each weight record precedes its two evaluations against the previous policy and 1B in order. The pair before the first weight is the raw control. We explored the weights on these results.
- [Packing](records/packing.ndjson), [price test](records/prices.txt), [MIT matches](records/matches.ndjson) and [confirmation](records/confirmation.ndjson). The production bridge and raw arena have different fallbacks. Do not combine their metrics.
