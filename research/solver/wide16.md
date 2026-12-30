# Riffle 1.6 preview wide turn and flop comparison

These are archived preview results. See the [stable release tests](stable16.md) for the new defaults.

Riffle completed more updates than poker-flopsolve on **9 of 10** shared 20–45 second budgets, up from [4 of 10 in 1.5](wide15.md). At equal steps, Riffle gained expected chips against the peer on every game. At equal time it gained on nine. **Use compact for a tight memory budget. For a fixed number of flop updates, try predictive.** Predictive had a smaller exploitability gap on all five of these flops.

[Game records](wide16.ndjson) · [Short repeats](wide16speed.ndjson) · [Longer repeats](wide16repeat.ndjson) · [Schedule controls](schedule16.md) · [Table script](../../scripts/wide16report.py)

## Where the improvement comes from

1. The compact schedule stores only cumulative regret and the average policy, both in float32. Discount positive regret at visit t by t^1.4 / (1 + t^1.4), keep min(0.95, t/(t+k)) of negative regret and weight strategies by own reach and t^5. Use k = 32 for turn starts and 16 for flops. The [controlled experiments](schedule16.md) isolate the changes in the 1.5 kernel before testing the new implementation. Dropping forecasts alone hurt all six controls. Restoring the positive power from 1.2 to 1.4 on turns mattered.
2. In a river response, the [WebAssembly kernel](wasm/wide.cpp) combines fold and call work for two to four actions. The player facing a bet sees the same opponent reach for both actions. One pass in ascending hand strength now accumulates the counts for both. On the other player's update two SIMD lanes accumulate different reaches together. A reverse pass counts stronger hands. Blockers, ties and identical private card pairs still matter. Changed floating-point summation order can move a near-zero regret across zero, changing later decisions. Earlier schedules keep their original path.
3. Training uses two vectors in place of three. On Qh 8h 3h this reduces those buffers from 995,035,176 to 663,356,784 bytes. It does not shrink the exported 331,678,392-byte policy. In the short repeats the median per-game reduction in peak process memory versus 1.5 was 17.5%. That includes host overhead and temporary allocations. The 33.3% reduction applies only to the training vectors. Predictive mode still uses the original three vectors.

## Equal iterations

Positive seat-averaged EV on 10/10, averaging +1.084 chips. Lower exploitability on 8/10.

| Board | 1.4 | 1.5 | Compact | poker-flopsolve | Lab Rust | EV edge |
|---|---:|---:|---:|---:|---:|---:|
| Qh 7h 4s 9s | 7.405 | 6.895 | 6.648 | 9.184 | — | +1.2515 |
| Kd 9d 5c | 1.075 | 1.082 | 1.217 | 1.676 | — | +0.2512 |
| Jc 7c 2d Ts | 7.609 | 8.545 | 6.978 | 9.546 | 7.569 | +1.5472 |
| As 9s 6s | 18.749 | 14.977 | 15.080 | 16.128 | 21.683 | +0.9234 |
| Th 9d 4h Qd | 11.034 | 11.898 | 9.421 | 14.648 | — | +1.6954 |
| Qh 8h 3h | 14.166 | 13.182 | 13.783 | 15.407 | — | +1.7777 |
| Ks Td 7s | — | 14.245 | 14.511 | 15.388 | 16.120 | +0.9920 |
| Ah 8d 6h 4s | — | 8.275 | 8.375 | 8.167 | 9.719 | +0.1231 |
| 5d 6d 7d | — | 20.450 | 22.766 | 23.236 | 22.941 | +1.7263 |
| Tc 9h 8s 7d | — | 10.969 | 13.878 | 11.950 | 11.640 | +0.5476 |

A turn gets 56 complete alternating updates and a flop gets 32. All gaps are exploitability in chips per 256-chip pot, lower is better. The last column measures Riffle’s EV against poker-flopsolve after averaging the two seat assignments and subtracting half the pot. This integrates all legal deals and actions. Each game has equal weight. A positive edge only describes play against that frozen policy.

Riffle beat 1.4 on five of six matched controls, up from three with 1.5. Kd 9d 5c got worse. **Against 1.5 itself, compact improved only three of ten fixed-step gaps.** It lost all five flops and the two additional turns. The nine [fresh, smaller turns](schedule16.md) all improved versus 1.5, with a 20.4% reduction in the mean gap. The original controls informed the new settings. The fresh panel measures a different scale of game.

The 1.4, 1.5 and GTO Lab Rust columns reuse the [prior fixed-step runs](wide15.ndjson) and [Rust controls](wide15lab.ndjson) on the same inputs. Dashes indicate missing comparisons. Compact had smaller gaps than Lab on five of six. We did not rerun Lab clocks or play it directly. Its exported root alone cannot score a complete match.

## Equal time budgets

Positive seat-averaged EV on 9/10, averaging +1.958 chips. Lower exploitability on 9/10.

| Board | Budget (s) | Updates R / P | Clock (s) R / P | Gap R | Gap P | EV edge |
|---|---:|---:|---:|---:|---:|---:|
| Qh 7h 4s 9s | 30 | 170 / 145 | 30.03 / 30.07 | 0.847 | 1.998 | +0.4654 |
| Kd 9d 5c | 45 | 206 / 153 | 45.18 / 45.01 | 0.030 | 0.068 | +0.0111 |
| Jc 7c 2d Ts | 30 | 65 / 52 | 30.32 / 30.04 | 5.640 | 10.886 | +2.6689 |
| As 9s 6s | 45 | 108 / 91 | 45.15 / 45.24 | 3.807 | 3.654 | -0.0364 |
| Th 9d 4h Qd | 30 | 66 / 60 | 30.30 / 30.64 | 7.015 | 12.944 | +2.0528 |
| Qh 8h 3h | 45 | 36 / 37 | 45.28 / 45.92 | 11.625 | 12.563 | +1.2437 |
| Ks Td 7s | 20 | 27 / 21 | 20.36 / 20.16 | 19.003 | 28.577 | +3.9203 |
| Ah 8d 6h 4s | 20 | 95 / 88 | 20.08 / 20.09 | 3.466 | 4.221 | +0.3435 |
| 5d 6d 7d | 20 | 29 / 21 | 20.37 / 20.58 | 26.564 | 45.276 | +7.0881 |
| Tc 9h 8s 7d | 20 | 83 / 63 | 20.28 / 20.11 | 5.892 | 10.260 | +1.8212 |

R denotes compact and P denotes poker-flopsolve. Riffle lost 0.0364 chips on As 9s 6s even with 17 more steps. It won on Qh 8h 3h despite completing one fewer. The former losing turn, Tc 9h 8s 7d, now gained 1.8212 chips. A larger solve budget can amplify speed advantages in these early, high-gap games. The 5d 6d 7d result alone contributes 0.709 chips to the 1.958-chip mean. Both strategies there remained very exploitable.

The two engines run sequentially on one pinned CPU per game. Each budget includes setup and training through the first full update that reaches the limit. Scoring, export and independent cross-play are outside that clock. The clock can overrun by a complete step. There is one timed pair per game. Five games start with each engine. Fixed runs reverse that order. Multiple games ran concurrently on a shared AMD EPYC 9V74 under Node 24.24.0. Host contention and compiler warmup can move the counts. Treat the two release panels as separate measurements.

### Why did the extra 17 steps fail on As 9s 6s?

We [reran both endpoints](wide16loss.ndjson) with fixed work. Each row in the table holds a complete opposing policy fixed while changing Riffle’s step count or averaging mode.

| Peer steps | Compact 91 | Compact 108 | Predictive 91 | Predictive 108 |
|---:|---:|---:|---:|---:|
| 91 | −0.6265 | −0.0364 | +0.1990 | +0.4292 |
| 108 | −0.8474 | −0.2828 | — | — |

Against the 91-step opponent, 17 extra compact steps recovered 0.5901 chips. They closed most of the deficit. Compact lost at both equal work counts. The predictor reduced Riffle’s own gap at 91 updates from 6.3622 to 3.0266 and flipped the sign of the matchup at that same count. This points to a convergence problem in the compact mode on this board. The two modes also differ in the summation order of river payoffs. The predictive checks were added after observing the loss and used fixed work. We kept the original timed result in the summary. The replay cannot tell us whether predictive could complete 91 updates under that same clock.

## How much of the speedup survives repeated tests?

Every cell below is a median in milliseconds, computed separately for the total clock, setup and training. The component medians need not sum to the clock median. R and P again denote compact and poker-flopsolve. Every measurement starts in a fresh process. Process startup and imports precede the timer. Totals include engine setup and training only. Riffle also scores after training, so we compare process memory only between Riffle versions. To aggregate, divide the two medians on each board and take the median of those ten ratios.

### Short runs

| Board | Steps | 1.5 | R | P | Setup R | Setup P | Train R | Train P |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Qh 7h 4s 9s | 10 | 2367 | 2114 | 1840 | 118 | 198 | 1996 | 1642 |
| Kd 9d 5c | 8 | 3268 | 3519 | 3218 | 1195 | 297 | 2323 | 2922 |
| Jc 7c 2d Ts | 4 | 2694 | 2235 | 2614 | 168 | 206 | 2067 | 2408 |
| As 9s 6s | 4 | 2610 | 2479 | 2405 | 395 | 365 | 2096 | 2198 |
| Th 9d 4h Qd | 4 | 3045 | 2504 | 2367 | 132 | 200 | 2352 | 2004 |
| Qh 8h 3h | 3 | 6333 | 4262 | 4214 | 528 | 527 | 3791 | 3709 |
| Ks Td 7s | 3 | 3058 | 2774 | 2747 | 464 | 247 | 2310 | 2452 |
| Ah 8d 6h 4s | 10 | 2996 | 2098 | 2454 | 127 | 145 | 1972 | 2309 |
| 5d 6d 7d | 3 | 2836 | 2337 | 2290 | 306 | 212 | 2037 | 2083 |
| Tc 9h 8s 7d | 7 | 2985 | 1940 | 2387 | 147 | 184 | 1794 | 2203 |

We chose the short step count from the archived 1.5 throughput on each board, targeting 2.5 seconds with a minimum of three steps. Three rotations put each engine first once, including the published 1.5 package. Compact cut median setup-plus-training time by 17.3% against 1.5 and reduced training time on all ten games. Against poker-flopsolve, compact trained faster on seven but finished faster on only three. The median clock ratio was 1.016, with a training ratio of 0.948. On Kd 9d 5c Riffle saved about 599 ms training and spent an extra 898 ms in setup. On Th 9d 4h Qd training itself lagged. The remaining bottleneck varies by game.

### Longer runs

| Board | Steps | R | P | Setup R | Setup P | Train R | Train P |
|---|---:|---:|---:|---:|---:|---:|---:|
| Qh 7h 4s 9s | 40 | 6643 | 7147 | 110 | 127 | 6534 | 7036 |
| Kd 9d 5c | 32 | 8466 | 8430 | 1047 | 365 | 7418 | 8134 |
| Jc 7c 2d Ts | 16 | 7842 | 9762 | 201 | 218 | 7633 | 9549 |
| As 9s 6s | 16 | 7066 | 6871 | 322 | 196 | 6729 | 6486 |
| Th 9d 4h Qd | 16 | 7734 | 8168 | 133 | 172 | 7585 | 7711 |
| Qh 8h 3h | 12 | 15793 | 15663 | 459 | 379 | 15296 | 15284 |
| Ks Td 7s | 12 | 8638 | 10173 | 390 | 261 | 8260 | 9899 |
| Ah 8d 6h 4s | 40 | 7882 | 8350 | 134 | 125 | 7758 | 8226 |
| 5d 6d 7d | 12 | 8437 | 8487 | 396 | 208 | 8009 | 8264 |
| Tc 9h 8s 7d | 28 | 7251 | 8929 | 161 | 265 | 7112 | 8543 |

Four paired repeats per game used four times the short step count. The order was peer first, Riffle first, Riffle first, peer first. Riffle finished faster on seven games, including all five turns. Its median per-game time ratio was 0.945, a 5.5% reduction. Training alone was faster on eight, with a 0.936 ratio. The three losses were flops. Two total times differed by less than 1%. These repeats reduce order bias but leave substantial host noise. The 9/10 update count on longer clocks should not be read as a general speed ranking.

## Reproduce

The [runner](../../scripts/wide15bench.mjs) uses poker-flopsolve 0.5.0, one worker, f32 DCFR, suit grouping, identical chip sizes and all public cards. Riffle uses SIMD WebAssembly with float32 training buffers and double-precision payoff arithmetic. Both players see the same ranges and legal bets. A raise count in the peer includes the opening bet. Automatic extra shoves are disabled. The largest games have 1,145,740 and 106,274 physical decisions. Each fixed run replays self-play as well as both seats against the peer. A flop covers 2,352 ordered public runouts and a turn covers 48 rivers before private blockers. Menus and synthetic ranges are in the records.

Use Node 24 on Linux and a permitted CPU. The following runs games sequentially. The archive used different pinned CPUs for concurrent games. The table script reads the checked-in records.

```sh
npm ci
old=$(mktemp -d)
tar -xzf downloads/riffle-engine-1.5.0.tgz -C "$old"
games="turn flop rust-turn rust-flop deep-turn deep-flop rust-a-flop rust-a-turn rust-b-flop rust-b-turn"
for g in $games; do
  case "$g" in
    turn|flop|rust-flop|deep-turn|rust-b-turn) timed=compact,peer; fixed=peer,compact ;;
    *) timed=peer,compact; fixed=compact,peer ;;
  esac
  taskset -c 0 node --expose-gc --import tsx scripts/wide15bench.mjs "$g" timed "$timed"
  taskset -c 0 node --expose-gc --import tsx scripts/wide15bench.mjs "$g" fixed "$fixed"
done
taskset -c 0 sh scripts/wide16speed.sh "$old/package" $games
taskset -c 0 sh scripts/wide16repeat.sh "$old/package" $games
for r in 91 108; do
  for p in 91 108; do
    node --import tsx scripts/wide16loss.mjs "$p" "$r" compact
  done
  node --import tsx scripts/wide16loss.mjs 91 "$r" predictive
done
python3 scripts/wide16report.py
node --import tsx --test research/solver/wide16.test.ts
```
