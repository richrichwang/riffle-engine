# Six additional Hold’em games

**Riffle earned more expected chips than poker-flopsolve in all six games under each limit.** Its mean seat-averaged edge was +0.6094 chips at fixed steps and +1.5887 on a four-second training clock. The three flops and three turns were held out of tuning. They provide six additional comparisons against one open-source engine. The results do not establish a wider ranking.

[All twelve pairings](unseen16.ndjson) · [Solver runner](../../scripts/unseen16.mjs) · [Table script](../../scripts/unseen16report.py) · [Physical replay](../../scripts/flop12audit.mjs)

## Expected chips and best responses

R is Riffle’s release default. It uses packed predictive updates on flops and compact updates on turns. On every game the reported training buffers used twice the bytes of the retained policy. P is poker-flopsolve 0.5.0, f32 DCFR. Each edge is the average of Riffle’s two seat returns against a fixed opponent policy, minus half of the starting 256-chip pot. A positive number favors Riffle. Exploitability is the mean gain across both best responses against an engine’s own strategy. Lower is better. A solver can have the smaller gap and still lose to a particular opponent.

| Limit | Positive edge | Mean | Median | Mean with one omitted | Lower R gap |
|---|---:|---:|---:|---:|---:|
| Fixed | 6/6 | +0.6094 | +0.6588 | +0.5591 to +0.6819 | 6/6 |
| 4 seconds | 6/6 | +1.5887 | +1.2390 | +1.1728 to +1.8477 | 5/6 |

Every board gets equal weight. The omission range shows the lowest and highest mean after excluding a single board. It measures sensitivity within this panel. Six games and one clock per game cannot support a general confidence interval for performance in new games. Each complete game already integrates all legal private deals, ordered public cards and strategy mixtures, so treating each hand or runout as an independent match would overstate the size of the experiment.

### Fixed work

Both players update in each step. The flop solves use 20 steps, the turn solves 56. Timings cover setup and training.

| Board | Steps R / P | Clock ms R / P | Gap R | Gap P | EV edge |
|---|---:|---:|---:|---:|---:|
| 4s 2c Tc | 20 / 20 | 3543 / 3637 | 6.4386 | 6.7311 | +0.2465 |
| Ah 6d 3d | 20 / 20 | 6064 / 6507 | 7.0629 | 8.3127 | +0.7678 |
| 3s 9c Kh | 20 / 20 | 4171 / 5660 | 8.4468 | 10.2898 | +0.7250 |
| 2s 4s Ks 5h | 56 / 56 | 4026 / 4267 | 2.6279 | 3.2222 | +0.4638 |
| Qc 9s 8d Ac | 56 / 56 | 1507 / 2039 | 3.5508 | 4.2111 | +0.5925 |
| 8h Tc Td 8d | 56 / 56 | 4760 / 6151 | 5.1835 | 6.0156 | +0.8606 |

### Four-second clock

Each engine completes the first full step reaching or crossing 4,000 ms, measured from the beginning of setup. Scoring, export and the cross-play audit are separate. The largest observed overrun was 228 ms. Equal budgets can produce different elapsed times and results under host contention.

| Board | Steps R / P | Clock ms R / P | Gap R | Gap P | EV edge |
|---|---:|---:|---:|---:|---:|
| 4s 2c Tc | 21 / 21 | 4159 / 4106 | 5.9571 | 6.1496 | +0.2941 |
| Ah 6d 3d | 12 / 11 | 4228 / 4097 | 15.3891 | 15.9955 | +2.4443 |
| 3s 9c Kh | 13 / 14 | 4024 / 4169 | 16.2938 | 14.4060 | +0.9630 |
| 2s 4s Ks 5h | 51 / 42 | 4025 / 4010 | 3.2968 | 5.6143 | +1.5150 |
| Qc 9s 8d Ac | 124 / 80 | 4024 / 4039 | 1.0369 | 2.5586 | +0.6474 |
| 8h Tc Td 8d | 37 / 28 | 4024 / 4057 | 11.8364 | 19.7785 | +3.6686 |

Riffle completed fixed work sooner on all six games. On the clock it completed more steps on four games, the same number on one and fewer on one. On 3s 9c Kh, Riffle completed 13 steps to its opponent’s 14. Riffle gained 0.9630 chips in direct play, even though a best response could extract more from Riffle. On 8h Tc Td 8d, both strategies had large gaps. Its +3.6686-chip edge accounts for 38% of the six-game timed total. Removing that board leaves a mean of +1.1728.

## What was held out?

We chose the six boards and budgets before measuring either solver on these games. The [generator](../../scripts/panel.mjs) uses seed 16160231 and two rounds of three deals. All five draws advance the random state. The first round supplies the first three cards of each deal and the second round supplies the first four. No unordered starting flop appears in the [ten-game development panel](wide16.md). A different seed, 16202501, was used for pilot runs to check the harness, tree sizes and resource cost. The holdout covers boards and menu combinations. The turn range templates were used in earlier research.

| Board | Range | Hands OOP / IP | Legal pairs | Decisions | Probabilities | Riffle mode |
|---|---:|---:|---:|---:|---:|---:|
| 4s 2c Tc | tight | 71 / 73 | 4,038 | 121,136 | 17,142,622 | packedPredictive |
| Ah 6d 3d | medium | 127 / 129 | 13,945 | 121,136 | 30,477,454 | packedPredictive |
| 3s 9c Kh | tight | 66 / 65 | 3,336 | 121,136 | 15,598,072 | packedPredictive |
| 2s 4s Ks 5h | BB vs BTN | 538 / 477 | 230,201 | 6,365 | 7,699,252 | compact |
| Qc 9s 8d Ac | 3-bet | 150 / 157 | 20,398 | 6,365 | 2,328,752 | compact |
| 8h Tc Td 8d | BB vs CO | 333 / 293 | 86,803 | 8,193 | 6,219,015 | compact |

The flop starts use two synthetic, mixed-frequency ranges for low stack-to-pot ratios. Each side has 320 chips behind. On the flop the out-of-position player can open for half pot. The in-position player can bet a quarter or three quarters of the pot. On the turn both can bet half pot. On the river both can bet half pot and the in-position player can also bet full pot. Each street allows one raise.

The independent turn starts use the big blind versus button, three-bet and big blind versus cutoff templates with 768, 768 and 1,024 chips behind. Each seat has three opening sizes per street. Two raise sizes are available, with at most two raises on the turn and one on the river. All games include non-all-in raises on every street. The records store exact ranges, frequencies, legal menus and measured work. These are illustrative strategic problems, without rake or a model for how a player arrived at the board.

## Controls and scope

Each pair runs in a fresh process, with one engine at a time on a single pinned logical CPU on a shared AMD EPYC 9V74 under Node 24.24.0. First position alternates by game and reverses under the clock. Three games in each comparison start with each engine. Both use WebAssembly and suit symmetry. The comparison maps the peer’s raise cap to include the opening bet and disables extra shoves. Replay checks the legal actions, pot sizes, payoffs, private combinations and weights. It visits every strategic decision on each ordered physical board including zero-reach paths. The TypeScript traversal checks Riffle’s self-play and both best-response floors on all twelve pairs. Scoring shares Riffle’s hand evaluator.

A general solver ranking needs broader randomized cases, multiple budgets, repeated timings on controlled hardware and additional opponents providing full strategies. The [commercial reference checks](external16.md) measure different games. The [MIT bot trials](coverage16.md) use another game and a separate competition policy.

## Reproduce

From the repository root with Node 24 and Python 3 on Linux, choose one available CPU. Use the final two commands to review the archived data without rerunning the benchmark.

```sh
npm ci
taskset -c 7 node --import tsx scripts/unseen16.mjs > /tmp/unseen16.ndjson
python3 scripts/unseen16report.py /tmp/unseen16.ndjson
python3 scripts/unseen16report.py
node --import tsx --test research/solver/unseen16.test.ts
```
