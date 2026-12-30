# Where Riffle 1.9 spent memory and waited for work

The comparison uses [weston/OpenSolver](https://github.com/weston/OpenSolver/tree/91580f6b6b0b536d4e92b95d886576ac9a35b680), a heads-up no-limit Hold’em solver. Its [flop script](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/tests/pio_compare/bench_flop.txt) specifies Q♠ 8♦ 7♠, 60 in the pot, 940 behind, two ranges and five betting lines. The spreadsheet add-in has the same name. These diagnostics use the [old development games](open19-games.json) to explain [the 1.9 measurements](native19.md). They do not count as unseen tests.

## Why the process used about 132 MiB against 86 MiB

**The strategy arrays alone explain 29.13 MiB of the difference.** We counted live vector elements immediately after tree setup in both engines. Riffle had fewer padded hand-action slots, but spent 12 bytes per slot. OpenSolver spent 8.

| Storage on Q♠ 8♦ 7♠ | Riffle 1.9 | weston/OpenSolver |
|---|---:|---:|
| Allocated hand-action slots | 8,995,808 | 9,676,176 |
| Regrets, MiB | 34.32 | 36.91 |
| Accumulated strategy, MiB | 34.32 | 36.91 |
| Predicted policy, MiB | 34.32 | 0 |
| Total strategy arrays, MiB | 102.95 | 73.82 |
| Precomputed equity counts, MiB | 10.14 | 0 |
| Rank and blocker rows, MiB | 10.55 | 3.93 |

The [probe results](../../scripts/diagnosis20.ndjson) confirm that [OpenSolver's automatic 16-bit storage](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/src/upi.cpp#L1156-L1189) was **off** for both one and four requested threads. Prediction was also off. Both of its [training arrays](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/src/game.cpp#L1280-L1321) used float32. [Riffle's third array](https://github.com/richrichwang/riffle-engine/blob/v1.9.0/research/solver/wideNative.hpp#L587-L598) cached the next predicted strategy. Removing it outright would require recomputing the forecast or changing the training algorithm.

OpenSolver [indexes showdown data by a set of cards](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/src/game.cpp#L94-L101). The 1,429 ordered representative runouts use just 799 showdown tables. Swapping the turn and river preserves the final hand ranks even when it changes the betting strategy. Riffle attached ranks and blocker information to each ordered deal. It also used 2.56 MiB of parent maps, 2.82 MiB of return buffers and 0.20 MiB of one-thread scratch. The [signed equity counts](https://github.com/richrichwang/riffle-engine/blob/v1.9.0/research/solver/wideNative.hpp#L252-L287) cached outcomes for forced checkdowns and all-ins. On a turn, the net win count for any compatible hand pair is bounded by 44 legal rivers, so one signed byte is exact.

The table counts selected allocated elements. Riffle rows span all streets. OpenSolver rows include showdown entries, strength groups and blocked hands. Tree indexes, allocator overhead, spare capacity and page residency differ. Use the process measurements for actual peak memory. Totals use unrounded byte counts.

## Where threads waited

[Riffle 1.9](https://github.com/richrichwang/riffle-engine/blob/v1.9.0/research/solver/wideNative.hpp#L520-L553) divided the first street's cards statically, waited for every worker, then combined values in card order. It repeated that cycle for every betting history that needed play on a later street. The flop had five histories × 36 turns per seat. The Q♠ 8♦ 7♠ 2♥ turn had nine × 48 rivers. At 60 full iterations across both seats that means **600 and 1,080 parallel joins** before scoring. A delayed worker could stall the entire team at each join. Even on an idle machine, some flop tasks cover 35 distinct rivers and others 48.

[OpenSolver groups eligible flop histories by turn card](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/src/solver.cpp#L3386-L3559), subject to action and scratch limits. It can also schedule [sibling actions](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/src/solver.cpp#L2748-L2777) on larger subtrees. A worker [waiting for its own job](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/src/parallel.cpp#L102-L150) can take work from other jobs.

We varied how long GCC's OpenMP runtime spins before sleeping with the same Riffle 1.9 executable, four logical CPUs and 60 iterations on the turn. Each process started fresh. The second pass reversed the order. Times include setup and training.

| GOMP_SPINCOUNT | Pass 1, ms | Pass 2, ms |
|---:|---:|---:|
| 0 | 785.28 | 912.24 |
| 500 (1.9 wrapper default) | 627.93 | 355.19 |
| 100,000 | 317.15 | 299.63 |

[All six runs](../../scripts/diagnosis20-spin.ndjson) returned the same 0.229677062353-chip gap. The old loop was sensitive to worker waiting. Two passes on a shared EPYC 9V74 cannot establish the best spin count or isolate every cause of the speed difference. The structural fix is to collect incoming ranges across histories, dispatch a card's work together and reduce in a fixed order. That removes repeated joins while keeping the accumulation order independent of worker completion.

## What these comparisons can establish

Neither [GTO Wizard's free custom flop](https://help.gtowizard.com/how-to-build-custom-solutions/) nor [PioSOLVER Free's two example flops](https://piosolver.com/docs/product_comparison/) supplies a matched commercial benchmark across arbitrary held-out trees. The [earlier commercial results](external16.md) remain published reference points. The [2025 and 2026 MIT champions](modern15.md) played hidden-bounty and public-discard variants. A fresh search of the linked repositories and team names found no verifiable runnable champion package with its trained policy. No commercial or championship win follows from these measurements.

## Reproduce

Use Linux, GCC 14.2 with OpenMP, Python 3.11 or newer, Node 24 and a full Riffle clone with the v1.9.0 tag and development dependencies installed. Build the pinned OpenSolver checkout as in [the reference instructions](open19.md#reproduction) and set `src` to its absolute path. Choose available CPU IDs. The storage probe instruments temporary copies, verifies the upstream source digest and performs no training. Only the second script times solves, using the unmodified release.

```sh
work=$(mktemp -d)
taskset -c 3 python3 scripts/diagnosis20.py "$src" > "$work/storage.ndjson"
git archive v1.9.0 research/solver shared package.json tsconfig.json | tar -C "$work" -x
ln -s "$PWD/node_modules" "$work/node_modules"
(cd "$work" && node --import tsx --input-type=module -e \
  'import {buildNative} from "./research/solver/native.ts"; buildNative("./riffle19")')
taskset -c 4-7 python3 scripts/diagnosis20-spin.py "$work/riffle19" > "$work/spin.ndjson"
```
