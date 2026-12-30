# Native head-to-head replay against poker-flopsolve 0.5.0

December 29, 2026

Riffle had a positive seat-averaged edge in both new games at 32 iterations and at a 500 ms budget. The timed flop result was especially close, **0.001655 chips on a 128-chip pot**, or 0.13 basis points. These are two small games with one observation per condition. They do not establish an advantage on the larger speed panel or against other solvers.

## Direct match results

Each row uses two matches. The first match puts Riffle out of position, and the second puts it in position. Each EV column gives Riffle's expected share in chips for that seat against the other engine. The edge is half the sum of those EVs minus half the starting pot. Positive values favor Riffle. Every compatible private deal and subsequent public card contributes with its probability.

| Start | Limit | Riffle OOP EV | Riffle IP EV | Edge in chips | Edge in pot bp |
|---|---|---:|---:|---:|---:|
| Flop | 32 steps | 96.141485 | 31.887017 | +0.014251 | +1.11 |
| Flop | 500 ms | 96.140995 | 31.862315 | +0.001655 | +0.13 |
| Turn | 32 steps | 50.853258 | 78.834849 | +0.844053 | +65.94 |
| Turn | 500 ms | 50.951289 | 77.247135 | +0.099212 | +7.75 |

## Exploitability and work

The gaps in chips come from independent best responses to each engine's complete strategy. A smaller gap limits losses to a best response. The direct matches above separately measure what the opposing solver actually earned.

| Start | Limit | Riffle steps | Peer steps | Riffle ms | Peer ms | Riffle gap | Peer gap |
|---|---|---:|---:|---:|---:|---:|---:|
| Flop | 32 steps | 32 | 32 | 62.84 | 414.81 | 0.319048 | 0.337122 |
| Flop | 500 ms | 288 | 54 | 501.19 | 505.28 | 0.007287 | 0.165765 |
| Turn | 32 steps | 32 | 32 | 36.13 | 137.75 | 2.630106 | 4.165030 |
| Turn | 500 ms | 398 | 88 | 501.35 | 504.90 | 0.024418 | 0.421537 |

The [raw results](cross19.ndjson) include all four records and the weighted ranges. Neither board appears in the earlier benchmark archives. The flop was Kh 8c 4h with a one-pot stack. Both players could check or shove on the flop and turn, with a half-pot bet on the river. The turn was Jd 6s 3c 9s with a three-pot stack, multiple opening sizes and a half-pot raise allowed once per street.

| Start | Compatible deals | Decisions with a choice | Private-hand rows | Probabilities per engine |
|---|---:|---:|---:|---:|
| Flop | 108 | 9,608 | 97,240 | 194,480 |
| Turn | 1,091 | 2,746 | 91,430 | 217,570 |

## Method

The [runner](../../scripts/cross19.mjs) follows the [matched benchmark](../../scripts/match19.mjs). Each observation started a fresh Node process and used a separate native process, pinned to logical CPU 8 on a shared AMD EPYC 9V74. Each engine used one worker. The peer used WebAssembly, f32 and DCFR with chip scale one, exact suit equivalence and no extra all-in size. Riffle used its native street-menu defaults. Each engine ran first in two observations. Clocks include setup and training through a completed iteration. They exclude process launch, imports, final scoring, policy transfer and replay. The timed limit can therefore be exceeded by the last update.

The [tree audit](../../scripts/flop12audit.mjs) checks peer action order, chip amounts, payouts, private weights and public-card mappings. It converts the measured peer snapshot to physical hand order. To keep export overhead outside the clocks, the runner reruns Riffle for its measured iteration count with an inspection request for every decision that has a choice. The rerun must return exactly the same EVs, floors and gap as the measured solve. Forced actions have probability one.

The [TypeScript evaluator](wide.ts) replays each complete profile and both cross-engine seat assignments over all 2,352 ordered flop runouts or 48 rivers. It verifies every native combination and action order. Replayed EVs, both gaps and native best-response floors agreed with the engine reports to within 0.000004 chips on these runs. Both seat assignments also satisfied their respective best-response bounds.

## Reproduce

Run from the repository root with an available logical CPU. Different machine loads can change the completed iteration counts at 500 ms.

```sh
npm ci
work=$(mktemp -d)
node --import tsx --input-type=module -e 'import {buildNative} from "./research/solver/native.ts"; buildNative(process.argv[1])' "$work/solve"
for street in flop turn; do
  for mode in fixed timed; do
    taskset -c 8 node --import tsx scripts/cross19.mjs "$street" "$mode" "$work/solve"
  done
done > "$work/cross19.ndjson"
```
