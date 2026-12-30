# Riffle 1.9 WebAssembly memory

December 29, 2026

**Riffle used less peak resident memory than poker-flopsolve 0.5.0 on all ten games.** The median reduction was 13.9% across games. Peak memory was lower in all 30 paired trials. The two flops where 1.8 still exceeded the peer were Kd 9d 5c and As 9s 6s.

[Measurements](memory19.ndjson) · [Benchmark](../../scripts/memory19.mjs) · [Regression checks](memory19.test.ts) · [Game configurations](stable16.ndjson)

## Why the smaller training arrays were insufficient

On Kd 9d 5c, both Riffle versions allocated 63.3 MiB of training vectors. The 1.8 process had already reached 107.3 MiB before the first iteration. It built all 2,352 physical river frames, cached hand rankings in JavaScript, then encoded the relevant rankings into WebAssembly too.

The [1.9 encoder](wideKernel.ts) sorts hands in reusable buffers and writes each representative river directly into linear memory. Tied hands retain the original combination order. The [JavaScript traversal](wide.ts) constructs physical river frames on the first inspection or replay through that turn. On Kd 9d 5c the peak at setup fell to 76.6 MiB. Both Riffle versions still traverse 1,429 representative rivers and account for all 2,352 ordered public runouts.

## Measured costs

Each cell is a median of three fresh Node processes. Peak RSS in MiB includes construction, three full iterations, strategy scoring, export and a root query. Elapsed milliseconds cover the same work after imports. The peer used a single WebAssembly worker with float32 DCFR. Riffle used its default full WebAssembly schedule and precision for each game, including reduced-precision river sums. These are fixed-work measurements for the WebAssembly backend.

| Board       | 1.8 MiB | 1.9 MiB | Peer MiB | 1.8 ms | 1.9 ms | Peer ms |
| ----------- | ------: | ------: | -------: | -----: | -----: | ------: |
| Qh 7h 4s 9s |   121.0 |   120.4 |    135.8 |    805 |    688 |     990 |
| Kd 9d 5c    |   198.9 |   149.7 |    167.9 |  1,324 |  1,216 |   1,599 |
| Jc 7c 2d Ts |   289.7 |   288.4 |    359.6 |  2,294 |  2,519 |   2,927 |
| As 9s 6s    |   212.2 |   192.7 |    210.2 |  1,876 |  1,845 |   2,415 |
| Th 9d 4h Qd |   234.0 |   234.2 |    270.7 |  1,930 |  1,743 |   2,362 |
| Qh 8h 3h    |   456.2 |   418.7 |    500.3 |  5,015 |  4,687 |   6,640 |
| Ks Td 7s    |   351.9 |   312.6 |    376.0 |  3,140 |  3,028 |   4,576 |
| Ah 8d 6h 4s |   145.6 |   144.5 |    168.5 |  1,560 |    865 |   1,116 |
| 5d 6d 7d    |   284.8 |   264.6 |    301.5 |  2,756 |  2,901 |   3,601 |
| Tc 9h 8s 7d |   184.0 |   183.4 |    220.2 |  1,286 |  1,671 |   1,890 |

Compared with 1.8, peak RSS fell on nine games, with a median reduction of 3.9% across all ten. The exception was Th 9d 4h Qd, up 0.2 MiB.

Riffle 1.9 finished sooner on seven games against 1.8 and all ten against the peer. Median elapsed time fell by 5.1% relative to 1.8 and 23.8% relative to the peer. These short runs include instrumentation and share a host with other processes. On Tc 9h 8s 7d, the largest relative timing loss versus 1.8, the three 1.9 runs ranged from 1,123 to 1,768 ms. The corresponding 1.8 runs ranged from 1,179 to 1,606 ms.

At this three-iteration checkpoint, Riffle reported lower exploitability on eight games. Poker-flopsolve reported lower exploitability on Ks Td 7s (199.46 vs 201.41 chips) and 5d 6d 7d (258.88 vs 284.46). Both programs measured their own strategies. These results do not establish head-to-head playing strength or long-run convergence.

All 30 paired Riffle trials produced matching SHA-256 digests of the full raw strategy sums in tree order. Out-of-position EV, exploitability, policy bytes and the digest of a sampled river decision also matched exactly. A separate test detaches a policy before inspecting any rivers, then checks both players against an ungrouped solve on all 2,352 ordered runouts of a weighted monotone flop.

## Costs after return

The first query through a turn now incurs the cost of restoring its physical river maps. Memory after a full external replay can therefore exceed the return measurement. The archive includes a separate Riffle checkpoint after reading the raw sums and querying a river. The median peak through that query remained below the peer's return peak on all ten games.

Calling `releaseWorkspace()` copies the action sums before freeing the workspace. The temporary peak through this optional copy was below the peer's return peak on only one game, Kd 9d 5c. On As 9s 6s the copy raised the Riffle peak from 192.7 to 223.2 MiB. Current RSS after garbage collection and detachment was 111.2 MiB. The retained policy remained queryable.

## Reproduction

Runs used Node v24.24.0 on an AMD EPYC 9V74, pinned to one logical CPU. Each solver ran once per fresh process. The run order rotated across the three repetitions. Every phase array stores peak RSS, current RSS, used JavaScript heap and ArrayBuffer storage, all in KiB. A garbage collection followed module import and preceded timing. The next explicit collection occurred only after the root query. Percentages use the median of board-level ratios after taking each board's median over trials.

Run from the source checkout after installing the locked development dependencies. Replace CPU 5 with an allowed CPU on your host.

```bash
set -euo pipefail
tmp=$(mktemp -d)
tar -xzf downloads/riffle-engine-1.8.0.tgz -C "$tmp"
npm run solver:build
versions=(1.8.0 1.9.0 peer)
paths=("$tmp/package" build/river .)
for trial in 1 2 3; do
  for name in deep-flop deep-turn flop rust-a-flop rust-a-turn rust-b-flop rust-b-turn rust-flop rust-turn turn; do
    for slot in 0 1 2; do
      i=$(((trial - 1 + slot) % 3))
      taskset -c 5 node --expose-gc scripts/memory19.mjs "${versions[$i]}" "$name" "${paths[$i]}" 3 "$trial"
    done
  done
done > "$tmp/memory19.ndjson"
```
