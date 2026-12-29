# Predictive turn and flop solves in Riffle 1.5

**Against poker-flopsolve, Riffle earned +0.830 chips per 256-chip pot on average at equal iterations and +0.715 at equal time.** Both comparisons cover the same five turns and five flops. Riffle earned a positive return on all ten fixed-step games and nine timed games. Against GTO Lab Rust, the smaller exploitability belonged to Riffle on five of six fixed-step games and all six timed games. These results describe this panel and these budgets. Several short solves left both players vulnerable to a best response.

[Measurements](wide15.ndjson) · [GTO Lab details and NumPy cross-play](wide15lab.md) · [Lab primary records](wide15lab.ndjson) · [Extra controls](wide15-controls.ndjson) · [Tables script](../../scripts/wide15report.py)

## What changed

The 1.4 river solver kept 95% of negative cumulative regret and used a forecast of the next regret change. When a later street is still learning, a turn action that looks bad early can become profitable once its continuations improve. A large stock of negative regret delays recovery. We measured the effect of changing the memory schedule while keeping the forecast, positive power, opening policy and averaging power fixed.

For a visit numbered t, add the counterfactual regret change d to cumulative regret, then discount that sum by tᵅ/(1+tᵅ) for a positive sum and min(0.95, t/(t+k)) otherwise. Store the discounted sum R. Choose the next policy by normalizing the positive parts of R + λd, falling back to uniform if none are positive. Only R is carried into the next accumulation. Weight the strategy by own reach and t⁵. On multi-action turns the first pass balances aggression across sizes on the starting street. Flops start uniformly.

| Starting street | Positive power α | Memory k | Forecast λ | Negative retention on visit 1 / 32 |
|---|---:|---:|---:|---:|
| Turn | 1.2 | 32 | 0.25 | 3.0% / 50.0% |
| Flop | 1.4 | 16 | 0.20 | 5.9% / 66.7% |

Every street of one solve uses the row for its starting street. Visits are local to the public board. The extra forecast vector increases training-vector storage by 50%. It is released on export. Full multi-size and raise trees select `predictive` automatically. Choose `averaging: 'refined'` for 1.4 behavior. Single-size trees without raises and sampled defaults are unchanged. The [API guide](wide.md) describes the controls and compact storage.

### Development ablation

Each number is exploitability in chips for a 200-chip pot. The river settings column uses uniform openings, positive power 1.5, forecast 0.3, constant 0.95 retention and seventh-power averaging. The next column gives those same settings the usual opening prior. The last three columns vary one part of the new schedule at a time. These boards helped choose the settings and are excluded from the peer panel.

| Board | Steps | 1.4 wide | River settings | With usual opening | 1.5 constant 0.95 | 1.5 no forecast | 1.5 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Jh 8h 5s 7s | 40 | 1.4784 | 2.9552 | 5.1100 | 4.1819 | 1.0838 | 1.0118 |
| Jh 8h 5s 7s | 136 | 0.2572 | 0.2062 | 0.3879 | 0.1878 | 0.1000 | 0.0914 |
| Qh 4c 3s 8c | 48 | 5.2968 | 23.4336 | 16.1342 | 13.4308 | 6.1990 | 5.8466 |
| Ad Th 3h 6s | 48 | 5.0821 | 16.8668 | 17.7687 | 12.7586 | 4.7587 | 3.5038 |
| Js 8s 5s | 36 | 4.7025 | 7.5089 | 7.5089 | 7.5333 | 3.7221 | 3.5777 |

[Development records](wide15-pilot.ndjson) show that ramping retention helped more than the forecast on these boards. The Q♥ 4♣ 3♠ 8♣ turn still favored the old schedule. The six primary fixed-step comparisons below also split 3–3 against the old schedule run through the current kernel. The change can take longer per iteration. A solver targeting one tree should compare both schedules at the intended budget.

## Poker-flopsolve 0.5.0

A gap is half the sum of the two players’ best-response gains in chips. Lower is better. The edge is (Riffle EV as OOP + Riffle EV as IP − 256)/2 against the frozen opposing strategy, keeping ranges in position. Positive favors Riffle. We integrated every weighted compatible private deal and all ordered public runouts. Board means weight each game equally.

The tables report **Riffle / peer** for steps, wall seconds and gaps. Hand counts are OOP / IP. Decisions count physical public decision nodes before suit grouping. The final column is the previous wide schedule on six fixed controls. A dash indicates no control run.

### Equal iterations

| Board | Decisions | Hands OOP / IP | Steps | Seconds | Gap | Riffle edge | Refined gap |
|---|---:|---:|---:|---:|---:|---:|---:|
| Qh 7h 4s 9s | 38,080 | 175 / 174 | 56 / 56 | 14.12 / 10.30 | 6.895 / 9.184 | +0.9297 | 7.405 |
| Kd 9d 5c | 57,240 | 176 / 179 | 32 / 32 | 10.43 / 11.31 | 1.082 / 1.676 | +0.2322 | 1.075 |
| Jc 7c 2d Ts | 44,004 | 344 / 305 | 56 / 56 | 37.18 / 38.07 | 8.545 / 9.546 | +0.9256 | 7.609 |
| As 9s 6s | 900,544 | 49 / 52 | 32 / 32 | 19.13 / 15.95 | 14.977 / 16.128 | +0.7547 | 18.749 |
| Th 9d 4h Qd | 106,274 | 168 / 171 | 56 / 56 | 32.29 / 30.65 | 11.898 / 14.648 | +1.0707 | 11.034 |
| Qh 8h 3h | 1,022,556 | 117 / 126 | 32 / 32 | 45.34 / 44.80 | 13.182 / 15.407 | +1.3341 | 14.166 |
| Ks Td 7s | 900,544 | 34 / 44 | 32 / 32 | 23.64 / 25.20 | 14.245 / 15.388 | +0.4421 | — |
| Ah 8d 6h 4s | 44,004 | 114 / 123 | 56 / 56 | 13.45 / 12.65 | 8.275 / 8.167 | +0.3370 | — |
| 5d 6d 7d | 1,145,740 | 58 / 64 | 32 / 32 | 27.58 / 22.92 | 20.450 / 23.236 | +1.7305 | — |
| Tc 9h 8s 7d | 44,004 | 172 / 176 | 56 / 56 | 19.00 / 18.12 | 10.969 / 11.950 | +0.5423 | — |

The turn average edge was +0.7611 chips, the flop average +0.8987. Riffle had lower exploitability on nine games. On A♥ 8♦ 6♥ 4♠ it had a larger gap but earned a positive +0.3370 directly.

### Equal setup and training budgets

| Board | Decisions | Hands OOP / IP | Steps | Seconds | Gap | Riffle edge | Refined gap |
|---|---:|---:|---:|---:|---:|---:|---:|
| Qh 7h 4s 9s | 38,080 | 175 / 174 | 130 / 145 | 30.07 / 30.05 | 1.348 / 1.998 | +0.2601 | — |
| Kd 9d 5c | 57,240 | 176 / 179 | 156 / 144 | 45.15 / 45.49 | 0.045 / 0.076 | +0.0107 | — |
| Jc 7c 2d Ts | 44,004 | 344 / 305 | 51 / 44 | 30.61 / 30.42 | 10.373 / 14.483 | +2.3292 | — |
| As 9s 6s | 900,544 | 49 / 52 | 74 / 83 | 45.08 / 45.62 | 3.948 / 4.147 | +0.0265 | — |
| Th 9d 4h Qd | 106,274 | 168 / 171 | 57 / 62 | 30.28 / 30.02 | 11.341 / 12.212 | +0.3392 | — |
| Qh 8h 3h | 1,022,556 | 117 / 126 | 33 / 34 | 45.53 / 45.50 | 12.626 / 14.182 | +0.9940 | — |
| Ks Td 7s | 900,544 | 34 / 44 | 24 / 23 | 20.37 / 20.61 | 21.625 / 25.377 | +1.1428 | — |
| Ah 8d 6h 4s | 44,004 | 114 / 123 | 90 / 85 | 20.11 / 20.09 | 3.419 / 4.399 | +0.5046 | — |
| 5d 6d 7d | 1,145,740 | 58 / 64 | 28 / 29 | 20.35 / 20.59 | 24.315 / 27.040 | +1.5533 | — |
| Tc 9h 8s 7d | 44,004 | 172 / 176 | 61 / 65 | 20.18 / 20.48 | 10.745 / 10.002 | -0.0080 | — |

The turn average was +0.6850 and the flop average +0.7455. Riffle finished more iterations on four of ten clocks. The largest positive edge contributed about a third of the total. Riffle had the smaller gap in nine games.

### Why the timed T♣ 9♥ 8♠ 7♦ result flipped

The [four endpoint replays](wide15-loss.ndjson) recompute EV with separate peer runs at 61 and 65 steps. On the clock Riffle finished 61 updates versus 65. Each cell is Riffle’s edge in chips.

| Riffle steps | Peer 61 | Peer 65 |
|---|---:|---:|
| 61 | +0.34031 | −0.00796 |
| 65 | +0.40211 | +0.08359 |

With Riffle fixed at 61, the extra four peer updates cut Riffle’s return by 0.34827 chips. Both equal-step replays favored Riffle, even though the peer had the smaller gap in both. The loss is sensitive to the stopping point. The 65-step result would require extra work on this machine, so the measured loss stays in the count.

### Tree scale

The prior examples reached [16,838 turn](turn12.md) and [327,232 flop](flop12.md) public decisions. These are counts across the whole game from that starting street. We changed sizes, stacks and ranges, so tree size alone does not predict speed.

- **T♥ 9♦ 4♥ Q♦** reached 106,274 decisions, 6.3 times the earlier turn count. With 2,560 chips behind, each player could choose seven opening sizes from 25% to 300% and up to three raises with three size options on both streets.
- **Q♥ 8♥ 3♥** used 117 and 126 hands, 12,508 legal deals, three bet sizes, two raise sizes and up to two raises on every street. The 1,022,556 physical decisions held 282,518,118 action probabilities. There were non-shove raises on all three streets. Exact suit reduction left 675 representative ordered runouts. The predictive vectors used 995,035,176 bytes and the exported vectors used 331,678,392.
- **5♦ 6♦ 7♦** reached 1,145,740 decisions, 3.5 times the earlier flop count. It uses narrower ranges and a single raise cap, with all-in raises on the flop and turn. The K♦ 9♦ 5♣ control is much smaller to accommodate the full NumPy game. Not every new tree exceeds the earlier maximum.

## GTO Lab Rust WebAssembly

Lab exposes full-game EV and best responses, but exports only starting-street strategies. Compare **exploitability**, without assigning direct-play results. Both tables show **Riffle / Lab**. The [first two games and separate NumPy tests](wide15lab.md) include an analysis of the K♦ 9♦ 5♣ loss. The other four games use the same Riffle run for both peer comparisons and add [one-step uniform controls](wide15-controls.ndjson) for both EVs and best responses. The independent tree audit checks hand combinations, initial actions, compact decision, chance and terminal counts, and storage. Downstream Lab actions are not individually observable.

### Equal iterations

| Board | Steps | Seconds | Gap |
|---|---:|---:|---:|
| Jc 7c 2d Ts | 56 / 56 | 33.47 / 53.75 | 8.545 / 7.569 |
| As 9s 6s | 32 / 32 | 18.87 / 36.86 | 14.977 / 21.683 |
| Ks Td 7s | 32 / 32 | 23.64 / 51.89 | 14.245 / 16.120 |
| Ah 8d 6h 4s | 56 / 56 | 13.45 / 21.88 | 8.275 / 9.719 |
| 5d 6d 7d | 32 / 32 | 27.58 / 46.97 | 20.450 / 22.941 |
| Tc 9h 8s 7d | 56 / 56 | 19.00 / 27.86 | 10.969 / 11.640 |

### Equal setup and training budgets

| Board | Steps | Seconds | Gap |
|---|---:|---:|---:|
| Jc 7c 2d Ts | 51 / 31 | 30.08 / 30.95 | 10.373 / 21.823 |
| As 9s 6s | 89 / 40 | 45.18 / 46.08 | 3.089 / 12.845 |
| Ks Td 7s | 24 / 12 | 20.37 / 20.40 | 21.625 / 60.690 |
| Ah 8d 6h 4s | 90 / 49 | 20.11 / 20.25 | 3.419 / 11.903 |
| 5d 6d 7d | 28 / 15 | 20.35 / 20.89 | 24.315 / 58.470 |
| Tc 9h 8s 7d | 61 / 39 | 20.18 / 20.48 | 10.745 / 21.410 |

The main exception was J♣ 7♣ 2♦ T♠ at 56 steps. The old wide schedule also did better than the new one there. Riffle’s throughput advantage over Lab reversed the ranking at 30 seconds. The two additional turns and two additional flops used the locked settings and a 20-second budget per engine.

## Methods and reproduction

The first six rows against poker-flopsolve are primary pairs. GTO Lab was run separately on four of those trees, so its corresponding Riffle clock can finish a different number of iterations. Step-for-step results must agree. The first six used 30-second turn and 45-second flop targets. The last four used 20 seconds. These are soft clocks that include setup and stop at the first completed alternating iteration crossing the target. Imports, process startup, final scoring, export and replay are excluded. Actual times appear above. We used Node 24.24.0 on a shared Linux AMD EPYC 9V74 with one pinned core per job. Each game and budget has one trial. The archive records run order, CPU time including scoring and process peak RSS, which can include previous engines and retained policies. Scheduling, JIT and last-step overshoot limit performance inferences.

The [peer adapter](../../scripts/wide15bench.mjs) uses single-worker f32 WebAssembly DCFR and exact suit grouping. Riffle uses its full WebAssembly backend. The [audit](../../scripts/flop12audit.mjs) checks hand order, weights, betting actions, raise caps, terminal values, private blockers and all expanded policy rows before accepting an edge. On fixed runs it also replays Riffle’s exported EV and both floors through TypeScript to 0.0001 chips. The production kernel keeps per-hand strategies. These experiments use synthetic weighted ranges with explicit chip menus. There is no rake, observed opponent model or unrestricted bet sizing.

Run from the checkout on Linux with Node 24, Python 3 and an available CPU in place of 0. For the Rust comparisons first prepare the pinned `cache` from the [GTO Lab instructions](wide15lab.md#reproduce). The measurements contain the exact engine order for each run. Reserve several GiB of free memory. The reporting and test commands read the checked-in archive.

```sh
npm ci
node --expose-gc --import tsx scripts/wide15pilot.mjs
for name in turn flop rust-turn rust-flop deep-turn deep-flop; do
  for mode in fixed timed; do
    order=$(node -e 'const fs=require("fs"),[n,m]=process.argv.slice(1); console.log(fs.readFileSync("research/solver/wide15.ndjson","utf8").trim().split("\n").map(s=>JSON.parse(s)).find(x=>x.name===n&&x.mode===m).order.join(","))' "$name" "$mode")
    taskset -c 0 node --expose-gc --import tsx scripts/wide15bench.mjs "$name" "$mode" "$order"
  done
done
for name in rust-a-flop rust-a-turn rust-b-flop rust-b-turn; do
  taskset -c 0 sh scripts/wide15-extra.sh "$cache" "$name"
done
for steps in 61 65; do node --import tsx scripts/wide15loss.mjs "$steps"; done
python3 scripts/wide15report.py
python3 scripts/wide15chart.py > research/solver/wide15.svg
node --import tsx --test research/solver/{wide15,wide15lab,widePredictive}.test.ts
```
