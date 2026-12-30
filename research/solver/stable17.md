# Riffle 1.7 against poker-flopsolve 0.5.0

**The expected gain over both seats was positive on 22 of 22 boards at fixed updates and again under matched time budgets.** Mean gain was +1.0085 and +2.1502 chips per 256-chip pot, respectively. The smallest timed gain was +0.0588. Riffle had lower exploitability in 20 fixed and 22 timed games. Only six boards were new. These are results for this set of games and this opponent.

[Original games](stable17.ndjson) · [Additional games](unseen17.ndjson) · [Short speed tests](stable17short.ndjson) · [Compiled packages](compiled17.ndjson) · [Mode controls](stable17modes.ndjson) · [Accuracy checks](precision17.ndjson) · [Memory](memory17.md) · [Fresh rivers](fresh17.md)

## Matched games

Paired cells give Riffle first and poker-flopsolve second. A step updates both seats. Gap is exploitability in chips, so lower is better. Positive edge favors Riffle. Times include setup and training and exclude scoring, export and replay. Both solvers finish the step crossing the budget. The two elapsed times can differ.

### Original games

| Board | Steps | Fixed gap | Fixed edge | Limit (s) | Actual (s) | Timed steps | Timed gap | Timed edge |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Qh 7h 4s 9s | 56 | 6.660 / 9.184 | +1.3138 | 30 | 30.158 / 30.131 | 142 / 142 | 1.246 / 2.061 | +0.3957 |
| Kd 9d 5c | 32 | 1.026 / 1.676 | +0.3212 | 45 | 45.061 / 45.073 | 217 / 127 | 0.022 / 0.095 | +0.0588 |
| Jc 7c 2d Ts | 56 | 6.978 / 9.546 | +1.5472 | 30 | 30.032 / 30.292 | 50 / 43 | 8.502 / 14.968 | +3.2294 |
| As 9s 6s | 32 | 13.409 / 16.128 | +1.5148 | 45 | 45.226 / 45.159 | 114 / 76 | 1.764 / 4.690 | +1.2553 |
| Th 9d 4h Qd | 56 | 9.491 / 14.648 | +1.7266 | 30 | 30.364 / 30.027 | 69 / 55 | 6.410 / 15.100 | +2.9775 |
| Qh 8h 3h | 32 | 12.421 / 15.407 | +1.9089 | 45 | 45.565 / 46.051 | 46 / 37 | 7.128 / 12.563 | +2.6265 |
| Ks Td 7s | 32 | 13.974 / 15.388 | +1.0442 | 20 | 20.031 / 21.876 | 19 / 19 | 30.686 / 32.964 | +1.7590 |
| Ah 8d 6h 4s | 56 | 8.375 / 8.167 | +0.1231 | 20 | 20.230 / 20.027 | 59 / 44 | 7.590 / 12.041 | +2.0200 |
| 5d 6d 7d | 32 | 18.522 / 23.236 | +2.6129 | 20 | 20.724 / 20.290 | 25 / 23 | 27.561 / 38.739 | +4.4602 |
| Tc 9h 8s 7d | 56 | 13.878 / 11.950 | +0.5476 | 20 | 20.111 / 20.066 | 71 / 56 | 7.889 / 11.950 | +1.7906 |

### Additional games from 1.6

| Board | Steps | Fixed gap | Fixed edge | Limit (s) | Actual (s) | Timed steps | Timed gap | Timed edge |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 4s 2c Tc | 20 | 5.732 / 6.731 | +0.1745 | 4 | 4.059 / 4.079 | 22 / 20 | 4.761 / 6.731 | +0.5916 |
| Ah 6d 3d | 20 | 6.471 / 8.313 | +0.8939 | 4 | 4.219 / 4.190 | 10 / 10 | 14.475 / 19.680 | +3.8740 |
| 3s 9c Kh | 20 | 7.324 / 10.290 | +1.2318 | 4 | 4.155 / 4.075 | 14 / 13 | 13.846 / 16.772 | +2.8644 |
| 2s 4s Ks 5h | 56 | 2.628 / 3.222 | +0.4638 | 4 | 4.079 / 4.103 | 35 / 35 | 7.322 / 8.034 | +0.5016 |
| Qc 9s 8d Ac | 56 | 3.551 / 4.211 | +0.5925 | 4 | 4.001 / 4.090 | 119 / 92 | 1.168 / 2.010 | +0.4138 |
| 8h Tc Td 8d | 56 | 5.183 / 6.016 | +0.8606 | 4 | 4.006 / 4.087 | 41 / 36 | 9.553 / 13.257 | +2.1174 |

### New games

| Board | Steps | Fixed gap | Fixed edge | Limit (s) | Actual (s) | Timed steps | Timed gap | Timed edge |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 9c Kh 2h | 20 | 6.777 / 9.245 | +1.3999 | 4 | 4.118 / 4.163 | 25 / 18 | 4.247 / 10.509 | +2.5576 |
| As Jd 9c | 20 | 4.154 / 5.596 | +0.8663 | 4 | 4.300 / 4.275 | 10 / 8 | 13.433 / 24.792 | +4.3352 |
| Ac Kh Js | 20 | 6.412 / 9.193 | +1.4881 | 4 | 4.045 / 4.038 | 25 / 14 | 4.596 / 13.991 | +3.7836 |
| 4h Kc 4s 6s | 56 | 3.422 / 4.143 | +0.4484 | 4 | 4.043 / 4.005 | 45 / 30 | 5.232 / 12.886 | +3.3985 |
| Tc Js 8c 8s | 56 | 3.049 / 3.579 | +0.4106 | 4 | 4.014 / 4.004 | 182 / 145 | 0.342 / 0.743 | +0.1441 |
| Tc As 9d 2c | 56 | 3.405 / 4.824 | +0.6972 | 4 | 4.031 / 4.028 | 53 / 43 | 3.882 / 8.176 | +2.1486 |

The first ten games informed development, the next six repeat the 1.6 panel, and the final six use the same generation procedure with a new fixed seed of 17170231 after choosing the schedule. Their mean edges were +0.8851 fixed and +2.7279 timed. The overall averages weight games equally. Riffle completed more steps on 18 clocks and tied on four.

### Why two turns still lose on exploitability

At 56 updates, Ah 8d 6h 4s and Tc 9h 8s 7d repeat the 1.6 gap losses. Both use compact mode. The second turn has a large gap of 13.878 chips even though its two-seat edge is positive. A best response chooses the most damaging action at each decision after averaging hidden hands. A specific opponent can have weaknesses of its own. The [earlier schedule controls](schedule16.md) put the full predictive schedule at 10.969 on the second board and 8.275 on the first. That would reverse only one loss and require a third vector. The default keeps compact on turns. The extra steps Riffle finished in the timed pair were enough to give it a smaller gap in both cases.

### Protocol and limits

Each engine gets one WebAssembly worker, identical weighted ranges and cards, no rake, the same pot, effective stack, sizes and raise caps. The peer uses f32 DCFR. Riffle uses packed prediction on flops and compact on turns with standard river sums. The [replay code](../../scripts/flop12audit.mjs) maps actions and hands between solvers and integrates their mixed play over all compatible private deals and physical public runouts (2,352 ordered turn–river pairs or 48 rivers before removing private cards). Edge equals the sum of Riffle’s two seat returns against the peer, less the pot, divided by two. Gap equals the pot less the sum of both guarantees against best responses, divided by two. The [archive checks](stable17.test.ts) verify the matched configurations, step counts, action trees, fixed peer gaps and replay results.

Tests ran on a shared AMD EPYC 9V74, Node 24.24.0, pinning each pair to a single logical CPU. Several pairs ran concurrently on different CPUs. On the original ten games the largest clock overruns were 724 ms for Riffle and 1,876 ms for the peer. These timings have one complete pair per game. Host load can change which solver completes more updates. The host killed two attempts at the largest fixed flop and one timed Ks Td 7s attempt during concurrent runs. We reduced overlap and reran the entire interrupted pairs, retaining the first complete result for each. The head-to-head process can hold both engines. The [peak measurements](memory17.md) isolate one process per engine.

## What improved the packed flop result?

On the opening pass, giving every legal action the same probability assigns five sixths of the mass to betting when there are five sizes. Adding sizes then changes the initial aggression before training has observed any payoffs. The new packed default gives half to checking and splits the other half among bet sizes. When facing a bet it starts at 35% fold, 45% call and 20% across raises if raising is available, otherwise 35% fold and 65% call. This applies only on the first visit to initial-street decisions. Later visits follow regret matching. The format still stores the regret and its forecast in one 32-bit slot.

The [fixed-step controls](precision17.ndjson) replay the policies on every runout. Uniform packed changes just the opening prior relative to the new default. All columns except the [1.6 reference](stable16.ndjson) use the same 1.7 build. Full prediction and compact use their own defaults. The comparison with each of them changes more than numeric precision.

| Flop at 32 steps | Compact | Full prediction | Uniform packed | 1.6 packed | 1.7 packed |
|---|---:|---:|---:|---:|---:|
| Kd 9d 5c | 1.2197 | 1.0823 | 1.1043 | 1.1042 | 1.0259 |
| As 9s 6s | 15.0275 | 14.9769 | 14.5403 | 14.8313 | 13.4089 |
| Qh 8h 3h | 13.9622 | 13.1823 | 13.2061 | 12.9891 | 12.4209 |
| Ks Td 7s | 14.5298 | 14.2453 | 14.0063 | 13.4879 | 13.9736 |
| 5d 6d 7d | 23.6435 | 20.4504 | 19.7060 | 20.3638 | 18.5223 |

Balancing the first pass reduces the gap on every board versus uniform packed, by 0.033 to 1.184 chips. It also closes the previous loss to full prediction on Kd 9d 5c. The change from 1.6 to 1.7 includes row sharing and a different floating-point traversal. On Ks Td 7s, the same uniform opening gives 14.0063 instead of 13.4879. The new prior recovers only 0.0326 chips there. Rounding can change later decisions near zero regret. We have not isolated the responsible arithmetic on that board.

At 256 steps on Kd 9d 5c, the gap was 0.016799 packed, 0.017004 full prediction and [0.019972 in 1.6 packed](stable16precision.ndjson). This longer check covers a single board. Optional `smallSums` gave 0.018960. Its largest absolute change versus standard packed at 32 steps was under 0.0004 chips across the five boards. The extra error on the longer solve is why 32-bit strategy sums remain the default.

## How fast is packed prediction?

The packed implementation has to round, interleave and recover two bfloat16 values, where compact reads a single float32 regret. The new [C++ kernel](wasm/wide.cpp) specializes training by mode, interleaves regret and forecast lanes before rounding and packs both with a vector shuffle. Sharing equivalent rows cuts table traffic on symmetric runouts. Every physical hand still contributes to card removal. Small workloads also pay to identify equivalent hands and build maps. Their setup costs depend on the board.

The [short comparison](stable17short.ndjson) ran each engine in a fresh Node process, four repeats per game with first position balanced. Each comparison uses matching step counts. We divide each game's median wall times and take the median of those ratios. Riffle took 10.6% less time through training and was faster on all ten games. Setup alone took 43.7% less time at the median. Training alone took 9.8% less time, with losses on Th 9d 4h Qd and Tc 9h 8s 7d.

For a direct comparison against the shipped 1.6 package we used [four compiled builds and modes](compiled17.ndjson), with four orders per board in a balanced Latin square and fresh processes. The five jobs each run 3–8 steps, using the short panel’s exact step counts. Columns show the change in median time for 1.7 packed versus the indicated control, then how often 1.7 packed took less time.

| Control | Setup + training | Faster | Through scoring and return | Faster |
|---|---:|---:|---:|---:|
| 1.6 compact | −18.4% | 5/5 | −27.7% | 5/5 |
| 1.6 packed | −9.4% | 5/5 | −20.2% | 5/5 |
| 1.7 compact | +2.3% | 2/5 | −2.9% | 4/5 |

The 1.7 compact comparison is close. On Qh 8h 3h the full time difference was under 0.1%. On 5d 6d 7d packed took 5.2% longer end to end. A separate [three-repeat source test](stable17modes.ndjson) with rotating order under concurrent load put packed 11.1% behind current compact through training, faster on just one flop, and 11.8% ahead of full prediction, faster on five. The spread across runs makes a general speed claim against compact premature. Use compact when training throughput matters more than 32-step accuracy. For a very short job, compare the actual gaps as well. At 3–8 steps packed had the smaller gap on only two of five flops.

## Reproduce

Use Linux, Node 24, Python 3 and a permitted CPU in place of 0. Run each line from the repository root. The report script reads the saved measurements. The following commands generate separate runs. Leave several GiB for the two-engine replay. [Peak memory](memory17.md) and [fresh latency](fresh17.md) have separate harnesses.

```sh
npm ci
npm run build
python3 scripts/stable17report.py
games="turn flop rust-turn rust-flop deep-turn deep-flop rust-a-flop rust-a-turn rust-b-flop rust-b-turn"
flops="flop rust-flop deep-flop rust-a-flop rust-b-flop"
work=$(mktemp -d)
taskset -c 0 sh scripts/stable17.sh "$work/main" $games
taskset -c 0 node --import tsx scripts/unseen16.mjs
RIFFLE_PANEL=17 taskset -c 0 node --import tsx scripts/unseen16.mjs
taskset -c 0 sh scripts/stable16speed.sh 1 $games
taskset -c 0 sh scripts/stable16modes.sh $flops
tar -xzf downloads/riffle-engine-1.6.0.tgz -C "$work"
for game in $flops; do
  taskset -c 0 node scripts/compiled17.mjs "$work/package" build/river "$game"
  for mode in compact predictive uniform small; do
    taskset -c 0 node --import tsx scripts/precision17.mjs "$game" "$mode" 32
  done
done
for mode in packedPredictive predictive small; do
  taskset -c 0 node --import tsx scripts/precision17.mjs flop "$mode" 256
done
```
