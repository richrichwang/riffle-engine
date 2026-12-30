# Riffle 1.8 against GTO Lab and OpenSolver

**Riffle had a lower gap on five of six games at equal steps and all six under the same time limits against GTO Lab Rust.** It also gained chips in both fixed-step pairings against Lab’s separate NumPy implementation. Native OpenSolver did better on a different wide-range flop in both repeated trials and at both budgets. Only the NumPy comparison measures direct head-to-head EV.

[Lab sessions](external18.ndjson) · [Riffle sessions](stable18.ndjson) · [Full policy comparisons](external18numpy.ndjson) · [Native comparison](external18open.ndjson) · [Summary script](../../scripts/external18report.py)

## GTO Lab, Rust WebAssembly

The [pinned GTO Lab build](https://github.com/alfredzimmer/gto-lab/tree/1a5b8bc75efbc004779bc3af0e44186a972b4d79) and Riffle both used one WebAssembly worker on the same shared AMD EPYC 9V74 host with Node 24.24.0. Each row starts with 256 chips in the pot. The first value is Riffle and the second is Lab. Gap is exploitable chips per hand averaged over both seats. Lower is better. Flops use 32 fixed steps and turns use 56. Each step includes both players.

| Board | Fixed gap | Fixed seconds | Budget (s) | Timed steps | Timed gap | Timed seconds |
|---|---:|---:|---:|---:|---:|---:|
| Ks Td 7s | 13.2998 / 16.1202 | 20.70 / 53.08 | 20 | 30 / 12 | 14.8485 / 60.6897 | 20.54 / 21.34 |
| Ah 8d 6h 4s | 8.0797 / 9.7190 | 13.42 / 24.68 | 20 | 96 / 55 | 3.0066 / 10.0513 | 20.12 / 20.34 |
| 5d 6d 7d | 18.1636 / 22.9408 | 17.59 / 47.68 | 20 | 35 / 13 | 15.7517 / 68.1777 | 20.26 / 20.73 |
| Tc 9h 8s 7d | 11.6347 / 11.6401 | 15.94 / 34.39 | 20 | 75 / 24 | 6.5260 / 55.7277 | 20.00 / 20.13 |
| As 9s 6s | 13.4103 / 21.6826 | 15.70 / 33.81 | 45 | 120 / 38 | 1.6142 / 14.5696 | 45.34 / 45.54 |
| Jc 7c 2d Ts | 7.7249 / 7.5691 | 30.38 / 61.96 | 30 | 49 / 27 | 9.7437 / 29.8498 | 30.29 / 30.34 |

Riffle uses the same observations as the main poker-flopsolve comparison. The Lab sessions ran separately and share their exact ranges, stacks, sizes, raise caps and budgets. Both clocks include setup and training up to the first complete step crossing the target. They exclude imports, final scoring, export and independent validation. Each job occupied one logical CPU. Concurrent jobs and a single timed observation per board limit the precision of speed comparisons. These six boards have appeared in previous reports. The host killed the first fixed-step Lab attempt on Ks Td 7s during overlapping jobs. We kept the first complete attempt after reducing overlap.

Our [audit](../../scripts/external18.mjs) checks the acting hands, menus on the starting street, the size of the tree with suit symmetry, and Lab’s strategy storage implied by an independent traversal. We also made one-step uniform-policy solves on all six trees. Their self-play EVs and both best responses agree within 0.00002 chips. [The Rust app](https://github.com/alfredzimmer/gto-lab/blob/1a5b8bc75efbc004779bc3af0e44186a972b4d79/solver/postflop-rs/src/api.rs) reports full-game scores but exports only the starting street’s strategy through this interface. The table therefore measures convergence and timing. We used the separate NumPy implementation for actual cross-play.

On Jc 7c 2d Ts, Riffle’s guarantee out of position is 100.8311 chips against 101.1818 for Lab. Its in-position guarantee is 0.0392 chips higher, recovering only a fraction of the 0.3507-chip deficit out of position. The gap difference is half the remaining deficit, 0.1558 chips. On Tc 9h 8s 7d the fixed gap favors Riffle by just 0.0053 chips. Small differences on these particular trees give little evidence of an advantage on unseen games.

## GTO Lab, complete NumPy policies

We replayed both seats against two frozen [NumPy strategies from the 1.5 study](wide15lab.md#numpy-reference). The original solver snapshot includes all actions and chance continuations. Each live combination, range weight, terminal payout and action path passed the [mapping checks](../../scripts/wide15lab-audit.mjs). Independent replay reproduced both NumPy EVs and both guarantees to within 0.0000001 chips. This reuses the earlier fixed-step opponent files. We made fresh Riffle solves, with no new timing claim for NumPy.

| Board | Steps | Gap, Riffle / NumPy | Riffle EV as OOP / IP | Edge |
|---|---:|---:|---:|---:|
| Kd 9d 5c | 32 | 0.9668 / 1.3318 | 141.8175 / 114.2271 | +0.022297 |
| Qh 7h 4s 9s | 56 | 6.6606 / 8.6319 | 115.2521 / 141.6306 | +0.441362 |

On Kd 9d 5c, [1.5 lost 0.042361 chips](wide15lab.md#why-the-lower-gap-flop-strategy-lost-head-to-head) at 32 steps. The 1.8 rematch earned +0.022297. To locate the remaining vulnerability, we swapped the opponent’s three street policies one at a time and averaged the marginal effects across all six swap orders. Substituting Lab’s flop strategy cost Riffle 0.023805 chips, while the turn and river substitutions returned 0.014882 and 0.031220. The opening deficit shrank from 0.065415 in 1.5. Later streets still account for the positive overall result. This decomposition measures interactions between two specific policies.

## Native OpenSolver and the PioSOLVER reference

The [original comparison](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/README.md#performance) reported gaps of 0.042 chips for OpenSolver and 0.182 chips for PioSOLVER Edge 3.10.1 at 60 steps. We built OpenSolver 0.1.0 locally with g++ 14.2.0, C++20, `-O3 -march=native` and its default CPU settings, and restricted both engines to one logical core. Pio’s number remains a published reference. We had no running Pio instance or complete Pio strategy.

The [fixture](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/tests/pio_compare/bench_flop.txt) is Qs 8d 7s, 60 chips in the pot, 940 behind, 498 and 322 starting holdings. Its five cumulative wager lines include asymmetric replies outside the ordinary Riffle menus. We used the same [test-only tree builder](../../scripts/external16lines.mjs) as the [published check in 1.6](external16.md). The runner checks the source commands, constructs the Riffle tree, checks all 2,352 runouts and recomputes the gap using the returned policy. Independent UPI output gives OpenSolver’s own scores to three decimals. We did not evaluate its full policy in Riffle or verify every hidden implementation detail.

| Run | Engine | Limit | Steps | Seconds | Gap |
|---|---|---|---:|---:|---:|
| 1 | OpenSolver | 60 steps | 60 | 7.830 | 0.042 |
| 1 | Riffle | 60 steps | 60 | 14.120 | 0.057251 |
| 1 | Riffle | 12 s | 44 | 12.121 | 0.111406 |
| 1 | OpenSolver | 12 s | 117 | 12.007 | 0.011 |
| 2 | Riffle | 60 steps | 60 | 18.368 | 0.057251 |
| 2 | OpenSolver | 60 steps | 60 | 8.526 | 0.042 |
| 2 | OpenSolver | 12 s | 91 | 12.014 | 0.018 |
| 2 | Riffle | 12 s | 42 | 12.186 | 0.122970 |
| Full prediction | Riffle | 60 steps | 60 | 16.765 | 0.034696 |
| Packed with float32 sums | Riffle | 60 steps | 60 | 16.038 | 0.057258 |

Each pair uses fresh processes. The second trial reverses which engine ran first for each limit. The OpenSolver runner waits for readiness, starts the clock before sending the range and tree commands, deducts measured setup from the 12-second budget, and adds that setup back to the reported training time. OpenSolver rounds training time to the nearest millisecond. Riffle uses its internal setup and training timestamps. Both finish the step crossing the clock. Scoring time is separate.

OpenSolver reproduced the published 0.042 gap in both fixed runs. It completed 91 and 117 steps on the clock while Riffle completed 42 and 44. Riffle’s setup alone costs about 0.4–1.0 seconds here, versus 0.010–0.015 for native OpenSolver. Most of the fixed-work time difference remains after setup. A single custom tree cannot isolate language, vectorization, memory layout or update cost.

We added two 60-step accuracy controls after observing the default loss. With only `smallSums: false`, the packed gap moved from 0.057251 to 0.057258. Reducing storage for the average therefore explains almost none of the gap. Choosing `averaging: 'predictive'`, `openingPrior: 'uniform'` and `smallSums: false` together reached 0.034696. That combination changes the initial strategy, regret precision and positive discount power. It used 108,270,384 bytes of training vectors against 48,120,256 for the default. This improves on the local OpenSolver gap for the same step count. It was a follow-up check, and there was no 12-second trial of that setting.

## What we could access

We searched the public champion team names and their linked projects again. [William Yue’s profile](https://github.com/willwin4sure/willwin4sure/blob/1567f009c08426db920298265f36626b3bd51666/README.md) links Pineapple to [sorrow](https://github.com/willwin4sure/sorrow). The repository still returned 404 in our check, which cannot distinguish a private project from one that moved or was removed. [David Zhang’s heyo999 report](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbots.md) describes a quantized strategy and lookup tables. We found no runnable submission and trained policy to verify for either team. The two MIT contests use [different variants](modern15.md) and would require separate match series.

[GTO Wizard’s final leaderboard](https://benchmark.gtowizard.com/readme.md) says its AI benchmark closed on December 18, 2026. The service used less compute per hand than the app. We have no submitted Riffle result or matching commercial policy. The [PioSOLVER free edition](https://piosolver.com/docs/product_comparison/) restricts the choice of flops. The [GTO+ download](https://www.gtoplus.com/download/) lists Windows. These results cannot establish an overall ranking against those products or the MIT champions.

## Reproduce

Run `python3 scripts/external18report.py` from the source checkout to read the recorded results. The [tests](external18.test.ts) verify coverage, scoring identities, matching games and budgets. For new runs review third-party code first and use an isolated checkout, Node 24, Linux, g++ and zlib development headers. Change 4 to a permitted logical CPU. Reproduce the main Riffle panel separately using [the 1.8 instructions](stable18.md). The Rust runner verifies both upstream file hashes before loading them. Reserve at least 1.2 GiB per Rust process.

```sh
npm ci
work=$(mktemp -d)
git clone https://github.com/alfredzimmer/gto-lab.git "$work/lab"
git -C "$work/lab" checkout 1a5b8bc75efbc004779bc3af0e44186a972b4d79
cp "$work/lab/src/lib/gto/wasm/postflop_rs.js" "$work/postflop_rs.mjs"
cp "$work/lab/public/wasm/postflop_rs_bg.wasm" "$work/"
games="rust-a-turn rust-turn rust-flop rust-b-turn rust-b-flop rust-a-flop"
for name in $games; do
  for mode in timed fixed uniform; do
    taskset -c 4 node scripts/wide15labrust.mjs "$work" "$name" "$mode" > "$work/$name-$mode.json"
  done
  taskset -c 4 node --import tsx scripts/external18.mjs "$work" "$name"
done
```

For full-policy comparisons, first recreate the NumPy files in the same directory as in the [1.5 instructions](wide15lab.md#reproduce). Use Python 3.12 with NumPy 2.3.5, set `PYTHONPATH="$work/lab/solver"`, set all BLAS thread counts to one and use `cache="$work"`. The 1.8 runner needs both `-fixed.json` and `-fixed.bin` for each board. The binaries remain outside the repository.

```sh
for name in turn flop; do
  taskset -c 4 node --import tsx scripts/external18.mjs "$work" "$name"
done
git clone https://github.com/weston/OpenSolver.git "$work/OpenSolver"
git -C "$work/OpenSolver" checkout 91580f6b6b0b536d4e92b95d886576ac9a35b680
make -C "$work/OpenSolver" -j1 CXX=g++ solver
for job in "OpenSolver fixed" "Riffle fixed" "Riffle timed" "OpenSolver timed" \
           "Riffle fixed" "OpenSolver fixed" "OpenSolver timed" "Riffle timed" \
           "Riffle full" "Riffle standardSums"; do
  taskset -c 4 node --import tsx scripts/external18open.mjs $job "$work/OpenSolver"
done
```
