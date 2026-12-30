# Where the wide solver's memory goes

**Riffle 1.7 reduced peak resident memory by 32.8% against 1.6 at the median.** Peak fell on 10/10 games. The largest was 1,057.0 MiB in 1.6 and 569.1 MiB in 1.7. The median per-game ratio versus poker-flopsolve 0.5.0 went from 1.661 to 1.101. Using `smallSums: true` brought the ratio to 0.903, with lower peak memory than the peer on 8/10 games. This option reduces precision in the river action sums.

The [1.6 throughput study](stable16.md) compared two different stopping points. Riffle had already scored the strategy and copied its policy tables. Poker-flopsolve stopped after training. Here both solvers train, evaluate expected value and exploitability, return an inspectable policy and read the root. Each run uses a fresh Node process. We also measure memory after requesting garbage collection with the policy still live.

[All process measurements](memory17.ndjson) · [Storage breakdown](memory17layout.ndjson) · [Measurement code](../../scripts/memory17.mjs) · [Cell count](../../scripts/memory17layout.mjs)

## Peak memory

All measurements in this table are process high-water marks in MiB. Scoring includes setup, training, EV and best responses. Return also includes access to the policy and a root query. A peak records everything up to that stage. It cannot show how much memory was freed afterward.

| Board | 1.6 scored | 1.6 returned | 1.7 scored | 1.7 returned | 1.7 small | Peer returned |
|---|---:|---:|---:|---:|---:|---:|
| Qh 7h 4s 9s | 161.4 | 210.8 | 141.8 | 142.0 | 121.5 | 135.2 |
| Kd 9d 5c | 231.1 | 274.6 | 217.1 | 217.9 | 199.2 | 168.7 |
| Jc 7c 2d Ts | 363.8 | 513.7 | 363.4 | 363.4 | 289.9 | 361.1 |
| As 9s 6s | 327.7 | 430.5 | 246.3 | 246.3 | 211.7 | 210.3 |
| Th 9d 4h Qd | 345.9 | 478.5 | 287.7 | 287.7 | 234.6 | 269.7 |
| Qh 8h 3h | 752.3 | 1057.0 | 569.1 | 569.1 | 455.0 | 500.9 |
| Ks Td 7s | 464.5 | 636.5 | 427.4 | 427.4 | 349.6 | 375.7 |
| Ah 8d 6h 4s | 171.4 | 226.3 | 171.8 | 171.8 | 142.9 | 168.0 |
| 5d 6d 7d | 457.6 | 618.8 | 344.1 | 344.1 | 283.9 | 302.0 |
| Tc 9h 8s 7d | 224.2 | 304.6 | 222.2 | 222.2 | 181.9 | 221.2 |

## Two separate costs

**Policy copy.** In [1.6](https://github.com/richrichwang/riffle-engine/blob/v1.6.0/research/solver/wideKernel.ts), each river decision copied its policy out of WebAssembly. Both the old and the new buffers were resident during the copy. For each board we measured how much the peak rose after scoring, then divided by the difference between the two engines’ return peaks. The median fraction was 64.4%. On Jc 7c 2d Ts, where no suit symmetry is available, the 1.6 kernel had 149.6 MiB of river action sums. Its peak rose from 363.8 MiB to 513.7 MiB during return. Poker-flopsolve uses two float32 arrays backed by the same WebAssembly memory. The benchmark checks this directly and verifies that a snapshot stays queryable after closing the run. Version 1.7 [exports views](wideKernel.ts) of a private workspace and lets callers choose when to release it.

**Duplicate private hands.** Both engines already group interchangeable public runouts. On Qh 8h 3h both evaluate 675 representative rivers out of 2,352 ordered public runouts. However, some suit changes preserve the entire ordered public state and both weighted ranges. In those cases poker-flopsolve stores one strategy row per set of interchangeable private hands. The 1.6 kernel still stored each of those hands separately. The new WebAssembly path for compact and packed schedules shares river training rows, while the [showdown and fold sweeps](wasm/wide.cpp) retain every physical combination for card removal. The grouping depends on the actual weights. Changing one explicit hand can eliminate a symmetry.

To verify this explanation, a [separate enumeration](../../scripts/memory17layout.mjs) takes only the tree and ranges from the peer. It constructs all 24 suit permutations, rejects changes to starting cards or range weights and fixes each subsequent public card in order. For each public representative, it counts legal private hands, unique hands under the remaining permutations and any padding needed to fill two-lane vectors. The predicted training byte counts agree exactly with all 40 runs.

| Training component, summed across all ten games | Peer bytes | 1.6 bytes | 1.7 bytes |
|---|---:|---:|---:|
| One row per private hand group | 2,163,157,104 | 2,163,157,104 | 2,163,157,104 |
| Additional private hands on representative boards | 0 | 512,797,568 | 8,847,376 |
| Additional public turn copies on flop starts | 0 | 19,080,824 | 19,080,824 |
| Padding on the river | 0 | 13,955,392 | 15,572,176 |
| Total vector bytes | 2,163,157,104 | 2,708,990,888 | 2,206,657,480 |

The table uses the default Riffle schedules and the peer’s float32 DCFR configuration. Each cell has two four-byte training words. Private hand duplication explains 93.9% of the excess 1.6 training bytes on this panel. Version 1.7 reduced the sum of training bytes by 18.5% and finished 2.0% above the peer. These totals add ten separate games for accounting. They exclude all other allocations. The memory impact varies by game. In particular, the three four-suit turns have no interchangeable private hands here.

**Smaller sums.** Set `smallSums: true` on a supported solve to use two bytes per river action sum. The counterfactual regret storage and earlier streets keep the default size. This is a WebAssembly option for full runs. Enumerating the padded river cell count predicts another 541,261,896 bytes saved across ten games, leaving 1,665,395,584 training bytes in total, 23.0% below the peer. The archive uses the label `small` for this 1.7 option. This format retains the eight exponent bits and eight fraction bits of a nonnegative sum, rounding at each update. The default stores sums in float32.

The table shows the change in chips from using small sums at three steps on a 256-chip pot. Each row subtracts the 1.7 default from the smaller variant. EV is the out-of-position return when a strategy plays against itself. A negative gap change means lower exploitability. Neither change establishes a head-to-head advantage, and three steps give little evidence about long-run convergence.

| Board | Change in OOP EV | Change in gap |
|---|---:|---:|
| Qh 7h 4s 9s | +0.000244 | +0.000259 |
| Kd 9d 5c | -0.000003 | +0.000001 |
| Jc 7c 2d Ts | -0.000450 | +0.000351 |
| As 9s 6s | +0.000224 | -0.000708 |
| Th 9d 4h Qd | +0.001028 | -0.001144 |
| Qh 8h 3h | -0.000027 | -0.000023 |
| Ks Td 7s | -0.000170 | -0.000082 |
| Ah 8d 6h 4s | -0.000075 | +0.000435 |
| 5d 6d 7d | -0.000038 | +0.000007 |
| Tc 9h 8s 7d | -0.000473 | +0.000035 |

**What remains.** The median ratio of 1.7 default peak to peer peak is 1.022 on turns and 1.139 on flops. Among flops the median peak difference is 49.2 MiB. The corresponding median difference in WebAssembly linear memory is just 1.7 MiB. Used JavaScript heap at return is 14.1 MiB higher. Riffle also builds [JavaScript frames](wide.ts) and hand mappings for physical boards to support inspection and replay. Allocation overhead and unused heap capacity also contribute to resident size. The separate readings cannot attribute every remaining byte. The smaller sums option still used more peak memory on Kd 9d 5c and As 9s 6s. The difference on As 9s 6s was only 1.4 MiB and may vary between runs.

## Keeping many results

A view keeps its workspace alive. Check `result.workspaceBytes` for its linear memory size. For long-lived policies, `result.releaseWorkspace()` copies the remaining river action sums so that the workspace can be collected. The policy already lives in the workspace before this call, so adding `policyBytes` to `workspaceBytes` would double-count some memory.

The held and detached columns show current process RSS after requesting collection twice. Release peak is the process high-water mark through the optional copy. All values are in MiB. The benchmark checks a river decision reached by checking through earlier streets before and after detaching and verifies that the root still works.

| Board | Peer held | 1.6 held | 1.7 held | 1.7 release peak | 1.7 detached | Small held | Small detached |
|---|---:|---:|---:|---:|---:|---:|---:|
| Qh 7h 4s 9s | 133.8 | 112.6 | 141.4 | 179.4 | 102.6 | 121.3 | 82.4 |
| Kd 9d 5c | 168.7 | 168.2 | 216.7 | 257.4 | 164.3 | 195.5 | 143.1 |
| Jc 7c 2d Ts | 361.1 | 213.6 | 363.2 | 512.7 | 212.9 | 289.9 | 139.2 |
| As 9s 6s | 210.6 | 215.7 | 241.7 | 314.9 | 166.1 | 207.0 | 131.4 |
| Th 9d 4h Qd | 268.6 | 208.8 | 285.0 | 389.3 | 180.0 | 233.1 | 128.0 |
| Qh 8h 3h | 499.4 | 435.3 | 561.6 | 778.5 | 341.4 | 449.6 | 228.5 |
| Ks Td 7s | 375.7 | 285.6 | 422.3 | 576.3 | 266.1 | 345.2 | 188.8 |
| Ah 8d 6h 4s | 168.0 | 116.2 | 171.6 | 226.1 | 116.3 | 142.5 | 87.2 |
| 5d 6d 7d | 301.8 | 280.8 | 337.5 | 457.2 | 215.5 | 277.3 | 155.2 |
| Tc 9h 8s 7d | 219.8 | 143.2 | 222.1 | 302.4 | 141.3 | 181.2 | 100.1 |

Before detaching, the default 1.7 result used 32.8% more resident memory than 1.6 at the median. After `releaseWorkspace()`, retained RSS was below the peer on all ten games. The median ratio to the peer was 0.700 with default sums and 0.508 with small sums. The temporary copy raised the median peak ratio to 1.470 for default sums and 1.085 for small sums. Prefer views for one solve at a time. When retaining many results, allow space for the copy before detaching.

## Reproduce

Run in the source checkout on Node 24, Linux. Select a permitted CPU and allow at least 1.5 GiB per process. Training uses the ten fixed games in the [1.6 panel](stable16.ndjson), three complete steps, full runouts, one WebAssembly worker, the default Riffle schedules plus the smaller 1.7 sums variant and poker-flopsolve 0.5.0 f32 DCFR. These short runs exercise allocation and touch the strategy tables. See the [benchmark report](../../BENCHMARKS.md) for playing strength at longer budgets.

```sh
npm ci
npm run build
work=$(mktemp -d)
tar -xzf downloads/riffle-engine-1.6.0.tgz -C "$work"
taskset -c 7 sh scripts/memory17.sh peer . > "$work/run.ndjson"
taskset -c 7 sh scripts/memory17.sh 1.6.0 "$work/package" >> "$work/run.ndjson"
taskset -c 7 sh scripts/memory17.sh 1.7.0 build/river >> "$work/run.ndjson"
taskset -c 6 sh scripts/memory17.sh small build/river >> "$work/run.ndjson"
taskset -c 7 node scripts/memory17layout.mjs > "$work/layout.ndjson"
python3 scripts/memory17report.py "$work/run.ndjson" "$work/layout.ndjson"
node --import tsx --test research/solver/memory17.test.ts
```

The test reads committed archives. Run `python3 scripts/memory17report.py` without arguments to summarize those same archives. Each [phase record](memory17.ndjson) lists cumulative peak RSS, current RSS, used JS heap and tracked array buffers in KiB, in that order. The `bytes` field is WebAssembly linear memory size in bytes. These categories can overlap or omit native allocations. The harness inserts observations at Riffle's compiled setup, training and scoring timestamps, verifies exactly one marker per phase and samples the peer around the matching API calls. It requests garbage collection before each solve and after policy return. The timed benchmark uses separate, uninstrumented runs.

Each variant ran sequentially on one logical CPU. The two 1.7 variants ran concurrently on separate CPUs. The machine was a shared AMD EPYC 9V74 running Node 24.24.0. Each of the 40 entries is a single observation. This panel uses the first full run per build and variant. Runtime heap management, allocator behavior and other host activity can shift RSS, especially on small games. The cell counts are deterministic for these trees and ranges. The peer implementation can be inspected in the installed `poker-flopsolve/dist/index.js` functions `liveRows`, `buildLayout`, `createEngine` and `snapshot`.
