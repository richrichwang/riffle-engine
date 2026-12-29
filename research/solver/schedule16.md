# Which part of the 1.5 update caused the regressions?

The most useful part of the 1.5 schedule on the original large turn controls was **gradually increasing retention for negative regret**. The forecast recovered some of what a separate change to positive regret had cost. Removing the forecast alone worsened every original control. Keeping the negative ramp while restoring the 1.4 positive power beat the old schedule on five of six games in the original kernel.

## Separate the changes

Use the [1.5 panel](wide15.md) and its original WebAssembly arithmetic for all columns here. The [records](schedule16.ndjson) carry forward the published fixed-step baseline measurements and add controlled reruns. Each cell is the exploitability of the averaged strategy in chips per 256-chip pot. Lower is better. Each step covers both players and every runout. All columns weight the average by own reach and the fifth power of the visit number.

| Board | Steps | 1.4 schedule | Add ramp only | Also lower positive power | Full 1.5 with forecast |
|---|---:|---:|---:|---:|---:|
| Qh 7h 4s 9s | 56 | 7.405 | 6.933 | 7.959 | 6.895 |
| Jc 7c 2d Ts | 56 | 7.609 | 6.877 | 22.170 | 8.545 |
| Th 9d 4h Qd | 56 | 11.034 | 9.559 | 12.513 | 11.898 |
| Kd 9d 5c | 32 | 1.075 | 1.219 | — | 1.082 |
| As 9s 6s | 32 | 18.749 | 15.049 | — | 14.977 |
| Qh 8h 3h | 32 | 14.166 | 13.778 | — | 13.182 |

At visit t the ramp replaces a fixed retention of 0.25 by min(0.95, t/(t+k)), with k = 32 on turns and 16 on flops. The positive regret discount is tᵅ/(1+tᵅ). The 1.5 turn schedule reduced α from 1.4 to 1.2. That keeps about 89.6% instead of 92.5% at t = 6, giving new evidence more influence. The gap grew on all three turns. The 1.5 forecast then adds 0.25 of the last regret change when computing the next strategy. Its effect was especially large on Jc 7c 2d Ts. These differences depend on the order in which we changed the parameters. They do not establish a single cause across boards or step counts.

On flops 1.5 retained α = 1.4, so going from the ramp to 1.5 adds only a forecast of 0.20. That improved all three gaps. The small Kd 9d 5c loss against the 1.4 schedule is a **retention regression** on this path. Removing the forecast worsened it. Using two training vectors instead of three trades some fixed-step quality for less storage and potentially more updates on the clock.

## Why the ranges matter

The two additional 1.5 turns also favored the full forecast schedule over the ramp alone. On Ah 8d 6h 4s it was 8.275 versus 8.524 and on Tc 9h 8s 7d it was 10.969 versus 13.214. These diagnostic boards were available when selecting the schedule.

In a smaller pilot on Jc 7c 2d Ts, retaining 50% of negative regret with α = 1.4 and no forecast gave 8.415 chips versus 9.284 for 1.5. Reinstating the actual 344 and 305 holdings put that same candidate at 32.574 versus 8.545. On Kd 9d 5c the ramp alone won on the smaller ranges and lost on the full ranges. The [reproduction script](../../scripts/schedule16.mjs) includes both range pairs and additional fixed-retention checks. Its fixed20 variant also uses fourth-power averaging.

## Nine fresh turn boards

After choosing the ramp we ran a [separate panel](schedule16fresh.ndjson) at 56 steps using seed 160231, three rounds of the [range generator](../../scripts/panel.mjs), and the first four cards of each deal. Both streets and both players use the template’s opening sizes, raise sizes and cap. These trees are smaller than the development stress tests. The pot is 100 chips. The last two columns use the same discount schedule and expose the effect of the new kernel’s arithmetic. Small floating-point differences can change later actions.

| Game | Range template | 1.4 | 1.5 | Ramp on 1.5 kernel | Compact |
|---|---|---:|---:|---:|---:|
| 6h Qc 5c Ks | BB vs BTN | 0.49400 | 0.53866 | 0.50186 | 0.50186 |
| 3s Qc Jd 7d | 3-bet | 0.25755 | 0.44207 | 0.23756 | 0.23897 |
| Js Kh 2c 9h | BB vs CO | 0.90649 | 0.92797 | 0.81782 | 0.81063 |
| 7h Jc Kh Qd | BB vs BTN | 1.35741 | 0.54774 | 0.41669 | 0.41823 |
| 3s 4h 8s 6h | 3-bet | 0.27367 | 0.45090 | 0.37901 | 0.37901 |
| 3h Jc Qc 2s | BB vs CO | 2.41790 | 1.06724 | 0.86559 | 0.86559 |
| Tc 7h Kd 5s | BB vs BTN | 0.51054 | 0.63796 | 0.63707 | 0.63707 |
| Ts 6s 5d 2s | 3-bet | 0.30643 | 0.46534 | 0.26666 | 0.26666 |
| Td 3d 7s 6c | BB vs CO | 1.51614 | 1.26177 | 0.93333 | 0.92749 |
| **Mean** | | **0.89335** | **0.70441** | **0.56173** | **0.56061** |

Compact reduced mean exploitability by 20.4% versus 1.5 and 37.2% versus 1.4. It had a smaller gap on nine of nine versus 1.5 and six of nine versus 1.4. The median gaps were 0.502, 0.548 and 0.511 for compact, 1.5 and 1.4 respectively. Treat the means as sample statistics. Two large 1.4 gaps account for much of that comparison. These are best-response measurements. Direct play against a given opponent can rank strategies differently.

## Reproduce

Run from the repository root under Node 24 after installing the project dependencies. This uses both historical archives in the repository. Redirect the commands to separate files to compare with the archived measurements.

```sh
work=$(mktemp -d)
mkdir "$work/14" "$work/15"
tar -xzf downloads/riffle-engine-1.4.0.tgz -C "$work/14"
tar -xzf downloads/riffle-engine-1.5.0.tgz -C "$work/15"
for name in turn rust-turn deep-turn flop rust-flop deep-flop rust-a-turn rust-b-turn; do
  node --expose-gc scripts/schedule16.mjs "$work/15/package" "$name"
done
for name in flop rust-turn; do
  node --expose-gc scripts/schedule16.mjs "$work/15/package" "$name" small
done
node --expose-gc --import tsx scripts/schedule16fresh.mjs "$work/14/package" "$work/15/package"
node --import tsx --test research/solver/schedule16.test.ts
```
