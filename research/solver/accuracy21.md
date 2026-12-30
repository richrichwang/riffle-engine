# Why the 2.0 gaps grew and when a weaker forecast helps

**Keep the standard forecast for short solves. For longer native solves, try the optional damped schedule and compare the best-response guarantees.** We replayed 18 trees and 30 historical stopping points. Damping improved 22 stopping points, left six unchanged and worsened two. One regression was substantial. The original three fixed-step losses remain because damping starts after all three fixed limits.

[229 observations](accuracy21.ndjson) · [Validation](../../scripts/accuracy21-check.py) · [Runner](../../scripts/accuracy21-run.mjs) · [Research builds](../../scripts/accuracy21-build.py)

The [standard OpenSolver](blind20.md), [longer wait OpenSolver](dedicated20.md) and [poker-flopsolve](menu20.md) games were unseen in 2.0. We subsequently used them for this investigation. They are retrospective controls now. The peer results come from the original release. Every Riffle replay here ran on a single logical CPU to the exact count recorded in the old comparison. The labels 1 and 4 in the data identify which historical endpoint was used. **These are not new matched-time races.** Timing and peak RSS use the same shared AMD EPYC host and are noisy, particularly on small turn games.

## Three losses at fixed work

The gap is half the initial pot less half the sum of the two guaranteed EVs. A guarantee evaluates one complete seat strategy against its best response. A positive difference favors Riffle. The columns for out of position (OOP) and in position (IP) subtract the peer's corresponding guarantee. All figures are chips per deal.

| Board | Steps | Riffle gap | Peer gap | OOP difference | IP difference | Float32 gap |
|---|---:|---:|---:|---:|---:|---:|
| Jc 3h 7s | 32 | 0.82994 | 0.81445 | +0.02591 | −0.05689 | 0.81526 |
| 3s 2s 4h 3h | 48 | 0.70931 | 0.69942 | −0.01844 | −0.00134 | 0.70941 |
| 5d 4d Jc | 20 | 6.71121 | 6.60138 | +0.99780 | −1.21746 | 6.78793 |

The first and third hands lose through the IP strategy. The paired turn loses mostly through OOP. Preserving all action vectors in float32 nearly closes the Jc gap and worsens the other two. It adds 50.3% to median paired peak RSS across all 18 controls. Changing the forecast, even by a small amount, can send later iterations down different regret trajectories.

| Change to 2.0 for all 18 games | Lower gap than 2.0 | Lower gap than original peer | Median paired gap change vs 2.0 |
|---|---:|---:|---:|
| Original compact | — | 15 | — |
| Float32 storage | 6 | 15 | +0.56% |
| Prediction off | 4 | 16 | +11.46% |
| Cubic average | 3 | 15 | +4.62% |
| Eighth-power average | 1 | 15 | +7.94% |
| Horizon taper | 4 | 16 | +1.42% |

The taper weights step u by u^(2γ+1) × (N+1−u), where N is the known horizon and γ is the default power. It reduces emphasis on the last few steps while preserving the continuous approximation to the mean age. Both this taper and prediction off flip Jc 3h 7s, to 0.80838 and 0.79149 respectively. Neither improves the other two losses. A separate cost control doubled the iteration count with the original algorithm and reduced the median paired gap by 75.9%. Median elapsed time rose 97.2%. Those extra iterations invalidate an equal-work comparison to the original peers.

## The two losses on the clock

At the single-thread 3h 7s Qh Ks endpoint, Riffle was already below OpenSolver's final gap at 177 updates, 0.04498 versus 0.05114. The 192-step gap was 0.03879. At 258 steps it grew to 0.30184 and then recovered to 0.16525 at the measured stop of 290. Both seats' guarantees deteriorated between 177 and 290. Merely finishing more steps did not prevent that reversal.

The four-worker Tc Ah 2d 3s miss was different. At 442 updates, the peer's count, Riffle was still behind. Its gap kept falling through the neighborhood of 447 steps. Even at 479 it was 0.01350 against the peer's 0.01230 at 442.

| Change at Riffle's recorded stop | 3h 7s Qh Ks, 290 | Tc Ah 2d 3s, 447 |
|---|---:|---:|
| 2.0 compact | 0.16525 | 0.01614 |
| Full float32 | 0.24356 | 0.06527 |
| Prediction off throughout | 0.02482 | 0.01374 |
| Cubic averaging | 0.15102 | 0.01695 |
| Fade prediction to zero | 0.02985 | 0.01358 |
| Fade prediction to half | 0.01699 | 0.00937 |
| OpenSolver at original stop | 0.05114 | 0.01230 |

The data implicate late prediction on these two trajectories. The forecast adds a fraction of the latest action advantage when choosing the next policy. This can speed early adjustment but also amplify fluctuations. Full prediction removal harmed most short runs. Fading to zero over updates 65–128 hurt five of the first 19 stopping points and introduced two new peer losses. We tried a gentler version that reduces the initial coefficient linearly to half over the same interval and holds it there.

The initial 19 checks used every single-worker stopping point and the prior four-worker loss. Damping improved 12 of 19, left six unchanged and worsened one. On the remaining 11 four-worker endpoints it improved ten but failed badly on 3h 7s Qh Ks at 647 steps. That gap rose from 0.00814 to 0.07214 versus OpenSolver's 0.02077. The other regression, 2c 7h Jc 6c at 140, was 1.24313 to 1.26584. This is why the new schedule is opt-in. A solver's latest average can become temporarily vulnerable even when the general trend is favorable.

On this host the integrated native API with `predictionSchedule: 'damped'` exactly reproduced the v2.0 forecast experiment’s two reported EVs and both guarantees across all 30 stopping points. This verifies the update path at those counts. It does not measure the speed of the integrated build.

## A research safeguard

The [checkpoint experiment](../../scripts/accuracy21-guard.hpp) scores each seat every 64 steps and at the final step. It retains the entire average strategy with the best guarantee for each seat. Compact storage normally reuses a regret column to reconstruct the last action. This version temporarily saves that column so training can resume. At the end it installs each selected seat, then evaluates the combined profile and both best responses again. No peer information enters the selection.

With the original forecast the guard chose both 192-step policies on the 290-step failure, recovering a 0.03879 gap. The other 18 initial endpoints kept their final policies. Among the 14 runs that reached a checkpoint, median paired peak RSS rose 58.5% versus the damped run without checkpoints. Extra best-response traversals also consume time. We tested the combination of guard and damping on all five longer endpoints with at least 512 updates. On the 647-step regression it returned both 448-step policies and scored 0.00817. On 3s 2s 4h 3h it combined OOP from step 961 with IP from 960. The reported floors of every replacement were checked against fresh solves stopped at the selected iterations. This more expensive safeguard stays in the research harness.

## Reproduce

Use Linux GCC 14, Node 24, Python 3 and a checkout with the v2.0.0 tag and development dependencies installed. Commands below use a temporary copy of the exact old C++ source. The runner always sets a fixed step count and no time budget. The experimental binaries are for this harness only.

```sh
w=$(mktemp -d)
git archive v2.0.0 research/solver | tar -x -C "$w"
g++ -std=c++17 -O3 -ffp-contract=off -march=native -pthread -fopenmp "$w/research/solver/native.cpp" -o "$w/base"
for mode in decay half guard taper guardHalf; do
  case "$mode" in
    decay) set -- ;;
    guardHalf) set -- --guard --half ;;
    *) set -- "--$mode" ;;
  esac
  python3 scripts/accuracy21-build.py "$w" "$w/$mode" "$@"
done
run_accuracy() {
  taskset -c 2 node --import tsx scripts/accuracy21-run.mjs "$w/$1" "$2" "${3:-}"
}
for mode in fixed schedule time; do run_accuracy base "$mode" > "$w/$mode.rows"; done
for mode in decay half guard taper; do run_accuracy "$mode" "$mode" > "$w/$mode.rows"; done
run_accuracy half long > "$w/long.rows"
run_accuracy guardHalf guardLate > "$w/late.rows"
run_accuracy base confirm "$w/guard.rows" > "$w/check.rows"
run_accuracy half confirm "$w/late.rows" > "$w/check2.rows"
cat "$w"/*.rows > "$w/replay.ndjson"
python3 scripts/accuracy21-check.py "$w/replay.ndjson"
```

Use an available logical CPU in place of 2. Running `python3 scripts/accuracy21-check.py` by itself checks the published data. For a current local executable built with the damped API, `node --import tsx scripts/accuracy21-run.mjs "$binary" verify` checks its 30 recorded endpoints against the ablation. Small floating-point changes can compound across many iterations.
