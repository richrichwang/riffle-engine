# Signed-regret volume tests: 1.07B and 4.29B hands

Written 2026-12-30. Covers the two follow-up experiments to audit track 2 (why the shipped 4.29B exact-history book loses to its pooled predecessor).

## Result

**Corrected 2026-12-30.** An earlier version of this section said that removing the per-trajectory regret floor, "and changing nothing else", turns the exact-history book into a winner against the pooled predecessor "at both volumes tested". Neither half of that holds:

- At 1,073,741,824 hands the signed book trained with 15% guests still lost 5.12 bb/100 to the pooled table. Only the signed book trained with no guests won at that volume. The signed book with guests won only at 4,294,967,296 hands.
- The comparison does not isolate the regret rule. The shipped floored book was trained with 6, then 7, then 8 workers (`competition/engine23/records/priced.ndjson`, `threads` field: 6 on line 1, 7 on lines 2 to 17, 8 on lines 18 to 41). Every signed book here was trained with one worker. Worker count and regret rule changed together, and no floored book was retrained.
- Guest mix and regret rule are separate variables. The table varies both.

What the table does show: three signed-regret books trained on one worker, one seed, and how each fared against the same pooled table. A controlled four-way experiment (floored against signed, 0% against 15% guests, five seeds, one worker) is needed before any effect is attributed to the regret rule.

| Hands trained | Shipped (floored) vs pooled | Signed regrets vs pooled | Signed, no guests vs pooled |
|---|---:|---:|---:|
| 1,073,741,824 | −70.96 ± 0.85 | −5.12 ± 0.76 | +19.47 ± 0.60 |
| 4,294,967,296 | −34.51 ± 0.76 | +8.05 ± 0.73 | +26.37 ± 0.55 |

Units are bb/100 ± one paired standard error over 5,000,000 duplicate-deal pairs, arena seed 237010. Sources: D1:13, D1:1, D1:5, D4:13, D4:4, D4:8 (citation key below).

This is one training seed, one worker thread, raw-arena play only. See [Limits](#limits).

## Citation key

| Key | File | SHA-256 |
|---|---|---|
| D1:n | `books-1.07B/duels.ndjson`, line n | `9acb3541c13a71fb59f329ee9deb50a100661bfac2c7db36c14fd259ef10cf2d` |
| D4:n | `books-4.29B/duels.ndjson`, line n | `b64d73ef26b6d987766e2a390d55308e903ef40f92d7da807ac16b0456fc60e5` |
| L:name | `books-4.29B/<name>.4b.log` (one JSON line per 2^30-hand stage) | — |
| P:name.hK | `books-4.29B/<name>.hK.pack` (packer output for stage K) | — |
| patch | `track2.diff` | `30e6b2826b16881372125b1150046f57cca9ba5765582898daa214bb1d4013c7` |
| bundle | files inside `Riffle-Strategy-Lab.zip`, paths from the folder holding `START-HERE.md` | zip: `a24b5565c6c88d5d67ca2604c9849793e02d3ca7fa6f0f9fbd85e2cf4ee76a40` |

Book names: `q15` = signed regrets with 15% guest opponents, `q0` = signed regrets with no guests ("solo"), `q15long` = `q15` built with double-precision cells. `.h1`–`.h4` are the books packed after 1, 2, 3 and 4 × 2^30 hands. The `p15`/`p0`/`p15long` books in `books-1.07B/` are the same bytes as the `.h1` books (see [Checks](#checks)).

## What was changed

One line of the learning rule, behind a compile flag (patch, `learn.hpp` hunk at line 213):

```cpp
#ifdef RIFFLE_PLAIN_REGRET
    for(int i=0;i<s.n;i++)r.regret[i]=r.regret[i]+(e[i]-ev)*s.inv;
#else
    for(int i=0;i<s.n;i++)r.regret[i]=std::max(0.,r.regret[i]+(e[i]-ev)*s.inv);
#endif
```

`normalize()` now takes the positive part of each regret, which is a no-op for the default build because floored regrets are never negative (patch, `learn.hpp` hunk at line 113). The default build's output is unchanged: the patched `test_training.py` asserts the plain build differs from the default and that both resume deterministically (patch, `test_training.py` hunk at line 36).

Everything else matches the shipped 4.29B run. The headers of the shipped checkpoint and of my `q15` checkpoint carry the same settings:

| Header field | Shipped `checkpoints/Priced.ckpt` | `q15.s4.ckpt` |
|---|---:|---:|
| seed | 231217 | 231217 |
| hands | 4,294,967,296 | 4,294,967,296 |
| scale (`--resolution`) | 2 | 2 |
| learned (`--cluster`) | 0 | 0 |
| guests (`--population`) | 15 | 15 |
| rows | 1,346,847 | 1,346,847 |
| guest deals played | 644,290,861 | 644,290,861 |

Source: first 96 bytes of each file read with `xxd -l 128`, laid out per `struct Meta` in bundle `riffle-engine/competition/engine23/learn.hpp:39-42`. `Priced.ckpt` SHA-256 `ac2d6591dd9672b2c6830604ab5dfb1b467465b9b00cbeb703bb764baf0257a1` (bundle `SHA256SUMS:14`); `q15.s4.ckpt` SHA-256 `2b5aa3fa1bc47c872ee3d2d6eb314474cfc71ef34a60c9298f607c13ac2c579a`. These settings are also the documented training command (bundle `riffle-engine/competition/engine23/README.md:52`).

The header does not record worker count. The bundle documents `--threads 4` and says multi-worker runs are scheduling-dependent (bundle `riffle-engine/competition/engine23/README.md:51,59`), so the shipped run may differ from mine in threading as well as in the floor.

## Opponents

| Label | File | Hands | SHA-256 |
|---|---|---:|---|
| pooled | `previous.old`, made by bundle `riffle-engine/competition/engine23/legacy.py` from `train22/trained.rfl` | 3,221,225,472 | `5513757c0c8332690da9dce259ea745de342d0b0e72dac7547a7c1e3ec2fe9dd` |
| shipped 4.29B | bundle `riffle-engine/competition/engine23/priced.bin` | 4,294,967,296 | `0b1569304a322356e4991959b3deff35a527a1b991ec8d6b2abc433ae4b64872` |
| shipped 1.07B | bundle `baselines/1B.bin` | 1,073,741,824 | `ae030f3338f900c0cd74423db3648ed0d930c8ba0c426b073d7cba4f1fddddee` |
| fine | bundle `baselines/fine.bin` (268M hands, 16 refinements per bundle `START-HERE.md:31`) | 268,435,456 | `1432912524ba7d5763013c7cded9db9920a5907e1c8673a17a17708106f8b489` |

Hand counts are the `candidate` / `rival` fields the arena prints for each book (every D1 and D4 line). The pooled table has 3.22B hands, so the 3.22B row below is the hands-matched comparison against it.

## Volume curve against the pooled table

bb/100 ± SE, 5,000,000 pairs, arena seed 237010.

| Hands | `q15` signed + guests | `q0` signed, solo | `q15long` double precision | Shipped floored |
|---|---:|---:|---:|---:|
| 1.07B | −5.12 ± 0.76 (D4:1) | +19.47 ± 0.60 (D4:5) | −3.72 ± 0.76 (D4:9) | −70.96 ± 0.85 (D4:14) |
| 2.15B | +3.45 ± 0.74 (D4:2) | +24.05 ± 0.57 (D4:6) | +4.23 ± 0.74 (D4:10) | not in bundle |
| 3.22B | +7.37 ± 0.74 (D4:3) | +25.62 ± 0.56 (D4:7) | +7.73 ± 0.74 (D4:11) | −40.64 ± 0.77 (archive, other pairs) |
| 4.29B | +8.05 ± 0.73 (D4:4) | +26.37 ± 0.55 (D4:8) | +8.84 ± 0.73 (D4:12) | −34.51 ± 0.76 (D4:13) |

- The shipped 3.22B figure is the bundle's own record, arena seed 237817 (bundle `riffle-engine/competition/engine23/records/duels.ndjson:10`); that book is not in the bundle, so I could not re-run it on seed 237010.
- My shipped-1.07B duel reproduces the bundle's record to every printed digit: −70.963840 ± 0.847478 (D4:14 vs bundle `records/duels.ndjson:8`, same seed and pairs).
- The bundle's 50,000,000-pair figure for shipped 4.29B vs pooled is −34.71 ± 0.24 on arena seed 239579 (bundle `records/duels.ndjson:14`); mine on 5,000,000 pairs is −34.51 ± 0.76 (D4:13).

Gain per added 2^30 hands, computed from the unrounded `bb100` fields of D4:1–12:

| Step | `q15` | `q0` | `q15long` |
|---|---:|---:|---:|
| 1.07B → 2.15B | +8.57 | +4.59 | +7.94 |
| 2.15B → 3.22B | +3.92 | +1.57 | +3.50 |
| 3.22B → 4.29B | +0.69 | +0.75 | +1.11 |

The last step is under 1.2 bb/100 for all three books, against per-duel standard errors of 0.55–0.74. Row-to-row differences are differences of separate duels, not paired estimates.

## Head-to-head duels

bb/100 ± SE for the row book against the column opponent, 5,000,000 pairs.

| Book | vs shipped 4.29B (seed 240031) | vs shipped 1.07B (seed 240030) | vs fine (seed 240032) |
|---|---:|---:|---:|
| `q15` at 1.07B | +24.87 ± 0.77 (D1:3) | +109.86 ± 0.91 (D1:2) | +247.25 ± 1.09 (D1:4) |
| `q0` at 1.07B | +61.49 ± 0.73 (D1:7) | +97.32 ± 0.80 (D1:6) | +141.87 ± 0.83 (D1:8) |
| `q15long` at 1.07B | +26.29 ± 0.78 (D1:11) | +109.68 ± 0.91 (D1:10) | +244.44 ± 1.08 (D1:12) |
| `q15` at 4.29B | +57.87 ± 0.71 (D4:15) | +126.98 ± 0.88 (D4:17) | +241.57 ± 1.06 (D4:16) |
| `q0` at 4.29B | +66.15 ± 0.68 (D4:18) | +86.75 ± 0.74 (D4:20) | +112.67 ± 0.77 (D4:19) |
| `q15long` at 4.29B | +57.57 ± 0.71 (D4:21) | +128.53 ± 0.88 (D4:23) | +243.83 ± 1.07 (D4:22) |
| Shipped 4.29B | — | — | +193.66 ± 1.11 (D4:24) |

Twins and self-progress:

| Duel | bb/100 ± SE | Source |
|---|---:|---|
| `q0` vs `q15`, both 1.07B | +38.72 ± 0.70 | D1:18 |
| `q0` vs `q15`, both 4.29B | +37.71 ± 0.61 | D4:29 |
| `q15long` vs `q15`, both 1.07B | −1.65 ± 0.71 | D1:17 |
| `q15long` vs `q15`, both 4.29B | +0.24 ± 0.52 | D4:28 |
| `q15` 4.29B vs `q15` 1.07B | +53.43 ± 0.64 | D4:25 |
| `q0` 4.29B vs `q0` 1.07B | +25.93 ± 0.48 | D4:26 |
| `q15long` 4.29B vs `q15long` 1.07B | +52.92 ± 0.65 | D4:27 |
| fine vs pooled | −146.51 ± 0.92 | D1:16 |

## Readings against the track-2 hypotheses

Thresholds were fixed in the audit session before the 1.07B run; they are not recorded in a file.

1. **The per-trajectory regret floor is the main cause of the loss to pooled.** Threshold: a signed 1.07B book better than about −20 against pooled supports it, worse than −50 refutes it. Result: −5.12 (D1:1) against −70.96 for the floored book on the same pairs (D1:13). At matched 4.29B the two are +8.05 (D4:4) and −34.51 (D4:13). Supported at both volumes. The difference shrinks from about 66 to about 43 bb/100 because the floored book is still improving with volume while the signed book has flattened.
2. **The 15% guest objective costs strength against pooled.** Threshold: the solo book at least 10 bb/100 better than its guest twin against pooled. Result: 24.6 better at 1.07B (D1:5 vs D1:1) and 18.3 better at 4.29B (D4:8 vs D4:4); solo also beats the guest book directly by +37.71 (D4:29). Supported. The cost on the other side: against the weak `fine` book solo wins +112.67 where the guest book wins +241.57 (D4:19, D4:16), and solo's edge there fell from +141.87 at 1.07B (D1:8).
3. **Thin rows explain the residual.** Not tested by these runs. One related fact: the signed 4.29B guest book serves fewer rows than the shipped book, 586,311 against 632,884 (P:q15.h4; repack of `Priced.ckpt`, below), and still wins the head-to-head.

Float32 cells are not a material factor at either volume: the double-precision twin is within 1.5 bb/100 of the compact book against every opponent, and the direct duel at 4.29B is +0.24 ± 0.52 (D4:28).

## Training facts

| Book | Guest deals at 4.29B | Rows served at 1.07B / 2.15B / 3.22B / 4.29B | Training seconds, four stages |
|---|---:|---|---:|
| `q15` | 644,290,861 (15.0%) | 553,233 / 571,824 / 580,535 / 586,311 | 3,547.9 |
| `q0` | 0 | 562,815 / 583,786 / 594,144 / 600,433 | 3,208.6 |
| `q15long` | 644,290,861 (15.0%) | 552,618 / 570,249 / 578,879 / 585,106 | 3,594.6 |

Sources: guest deals and seconds from L:q15, L:q0, L:q15long (`populationDeals`, `seconds`); rows served from P:name.h1–h4 (`served`). All runs are `"threads":1` (same logs). Final-stage rate was about 1.41–1.43 million hands/s per run with three runs in parallel.

## Checks

| Check | Result |
|---|---|
| 1.07B stage of the from-zero 4.29B runs equals the earlier separate 1.07B runs | Identical SHA-256: `q15.h1.bin` = `p15.bin` = `6d2878cf…433d`; `q0.h1.bin` = `p0.bin` = `ffa1aee3…e3fc`; `q15long.h1.bin` = `p15long.bin` = `27a48040…52d4` (`books-1.07B/SHA256SUMS`; `shasum -a 256` of the `.h1` books) |
| Build command below reproduces the binaries used | Rebuilt `train-plain` `29f49eb4…0ca9`, `train-long-plain` `48e0baa2…7196`, `arena` `54169c96…ca31`, `pack` `d16da423…9896`, `pack-long` `7850cbf8…723a`; each equals the binary used for the runs |
| Arena and packer agree with the bundle on shipped files | Repacking `checkpoints/Priced.ckpt` with my `pack` gives SHA-256 `0b156930…4872`, equal to shipped `priced.bin` (bundle `SHA256SUMS:89`); shipped 1.07B vs pooled reproduces the bundle record exactly (above) |
| Bundle not modified by any of this | `shasum -a 256 -c SHA256SUMS` in the extracted bundle: 891 OK, 0 failed, run after the last duel |
| Saved 4.29B-run books intact | `books-4.29B/SHA256SUMS`: 9 OK |

## Commands

`$R` is the extracted bundle (the folder holding `START-HERE.md`), `$S` a writable copy of `$R/riffle-engine`, `$A` this folder, `$B` an empty output folder.

Patch a copy, never the bundle (skip this step on the `audit/3.0.0-signed-regret` branch, where the patch is already applied):

```sh
cp -R "$R/riffle-engine" "$S" && cd "$S" && patch -p1 < "$A/track2.diff"
```

Build as run here (macOS, Apple clang 21.0.0, no OpenMP runtime, so a single-thread stand-in header replaces `omp.h`):

```sh
mkdir -p "$B/stub" && cp "$A/omp-stub-mac-only.h" "$B/stub/omp.h" && cd "$S/competition/engine23"
c++ -O3 -std=c++17 -ffp-contract=off -Wall -Wextra -I "$B/stub" -DCLUSTER23 -DRIFFLE_PLAIN_REGRET train.cpp -o "$B/train-plain"
c++ -O3 -std=c++17 -ffp-contract=off -Wall -Wextra -I "$B/stub" -DCLUSTER23 -DRIFFLE_PLAIN_REGRET -DRIFFLE_LONG train.cpp -o "$B/train-long-plain"
c++ -O3 -std=c++17 -ffp-contract=off -Wall -Wextra -I "$B/stub" -DCLUSTER23 pack.cpp -o "$B/pack"
c++ -O3 -std=c++17 -ffp-contract=off -Wall -Wextra -I "$B/stub" -DCLUSTER23 -DRIFFLE_LONG pack.cpp -o "$B/pack-long"
c++ -O3 -std=c++17 -ffp-contract=off -Wall -Wextra -I "$B/stub" -DCLUSTER23 arena.cpp -o "$B/arena"
```

On a machine with OpenMP the patched Makefile target is `make -C competition/engine23 all long plain`. That build was not run here.

Pooled opponent:

```sh
python3 "$S/competition/engine23/legacy.py" "$B/previous.old"
```

Train and pack one book in four stages (shown for `q15`; use `--population 0` for `q0`, and `train-long-plain` with `pack-long` for `q15long`):

```sh
cd "$B"
./train-plain --out q15.s1.ckpt --threads 1 --hands 1073741824 --every 1073741824 --seed 231217 --cluster 0 --resolution 2 --population 15
./pack q15.s1.ckpt q15.h1.bin
./train-plain --resume q15.s1.ckpt --out q15.s2.ckpt --threads 1 --hands 2147483648 --every 1073741824
./pack q15.s2.ckpt q15.h2.bin
./train-plain --resume q15.s2.ckpt --out q15.s3.ckpt --threads 1 --hands 3221225472 --every 1073741824
./pack q15.s3.ckpt q15.h3.bin
./train-plain --resume q15.s3.ckpt --out q15.s4.ckpt --threads 1 --hands 4294967296 --every 1073741824
./pack q15.s4.ckpt q15.h4.bin
```

Duel (arguments: candidate, rival, pairs, threads, arena seed):

```sh
./arena q15.h4.bin previous.old 5000000 1 237010
./arena q15.h4.bin "$R/riffle-engine/competition/engine23/priced.bin" 5000000 1 240031
```

The exact scripts used, with this machine's scratch paths, are `books-4.29B/run4b.sh` and `books-4.29B/duel4b.sh`. Seeds per duel are in every D1 and D4 line.

## Limits

- One training seed (231217). Seed-to-seed variance of a trained book is not measured; the ± figures are arena sampling error only.
- One worker thread. The shipped book was trained with 6 to 8 workers (`competition/engine23/records/priced.ndjson`), so threading is not separated from the floor in the shipped-vs-signed comparison. Whether signed regrets behave the same under asynchronous multi-worker updates is untested.
- I did not retrain a floored book. The floored side of every comparison is a shipped file.
- Raw arena only. No MIT-engine match was played with any signed book, so nothing here bears on the +4.5 bb/100 panel result or on play against the public bots.
- Beating the pooled table or the shipped book is relative strength in one arena. It is not a measure of exploitability and says nothing about competition champions or commercial solvers.
- Nothing beyond 4.29B hands was trained. The floored book is still gaining with volume (−70.96 → −40.64 → −34.5), so the gap may keep narrowing.
- Hypothesis 3 (thin rows) remains open.
- The bundle identifies itself as a private snapshot based on v2.0.0 (bundle `START-HERE.md:3`; `riffle-engine/package.json:3` reads `"version": "2.0.0"`); the strings "3.0.0", "19f7ee0", "5f99965" and "strategy-23" appear nowhere in it. These tests are of that bundle. GitHub `v3.0.0` (commit `19f7ee0`) has byte-identical engine sources and the same `priced.bin`; see `WHAT-HAPPENED.md`.
- The three 4.29B checkpoints needed to train further are not in this folder. They are packaged in `Riffle-3.0.0-audit.zip` under `checkpoints/`.
