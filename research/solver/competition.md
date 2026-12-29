# Riffle 0.4 compared with postflop solvers and poker bots

**The strongest reason to use Riffle is to measure the cost of a shortcut.** Choose a chip budget, see which river bets you can drop, and test a bet you left out. Then ask how a compressed strategy fares if the opponent learns to counter it. The analysis runs offline and the policies are available to your own code.

There are two kinds of evidence here. The first table compares public designs. Only the benchmark below compares measured solver performance on the same game. An autonomous tournament bot also has to play an entire match, manage a clock and handle variant rules. A postflop study engine cannot claim a tournament win from a few river solves.

## What transferred

| Project and public evidence | What works well | What changed in Riffle or still differs |
| --- | --- | --- |
| [Anubhav Parida’s LinkedIn release](https://www.linkedin.com/feed/update/urn:li:activity:7416664544271323136/) and [Shark 2.0](https://github.com/24parida/shark-2.0) | A simple local setup with a deliberately small set of bet sizes per street. | **Bet menu** shows how to get to fewer options from a larger candidate set. The user chooses how much the simplification may cost. Shark offers position-based range import. Riffle still needs supplied ranges. |
| [Jeffrey Chang’s bot write-up](https://www.linkedin.com/posts/jeffrey-chang-cst0313_ranked-38500-for-my-poker-bot-in-the-activity-7468708352613851136-6uNU) and [Eric Steinberger’s PokerRL announcement](https://www.linkedin.com/posts/ericsteinb_tinkeringcodepokerrl-activity-6505533600836919296-TbDI) with [evaluation code](https://github.com/EricSteinberger/PokerRL) | Replay the same deals with seats swapped. Separate match results from best-response strength. | **Arena** integrates over all legal deals on a river board in both directions. An opponent who knows your policy can earn much more than an opponent who sticks to its original strategy. |
| [Sameer Siddiqui’s tournament notes](https://www.linkedin.com/posts/ksbsameersiddiqui_never-having-played-poker-before-i-was-on-activity-7469067065367326721-hJNu) and [Pranav Kumar Kaliaperumal’s RiverForge](https://www.linkedin.com/posts/pranav-kumar-kaliaperumal_i-just-shipped-riverforge-a-distributed-activity-7492968444829532160-s6Ym) | Require evidence before departing from a baseline. Recheck results using independent calculations. RiverForge describes its CFR checks on Kuhn and Leduc. | The existing river model shrinks uncertain reads toward the solve. The new tests check each seat’s guaranteed EV against exhaustive responses on a small game. No real-player win rate is inferred. |
| [Noam Brown on winning MIT in 2014 and 2015](https://sequoiacap.com/podcast/openai%E2%80%99s-noam-brown-why-game-theory-didn%E2%80%99t-lead-to-general-intelligence-%28live-at-no-limit-finals%29) and [the 2017 winning bot](https://github.com/Fro116/Pokerbots) | Learn through self-play, then plan for events the abstract game did not include. The 2017 author specifically discusses bets outside the tree. | **Off-tree** inserts a legal wager at the exact public decision and solves the river again. It compares both immediate responses at the same price. This is offline analysis. |
| [MIT Pokerbots](https://pokerbots.org/), [GTO Wizard AI’s 2024 Auction Hold’em entry](https://github.com/gtowizard-ai/mitpoker-2024) and [Spongebot’s weekly result](https://www.linkedin.com/posts/bianca-rosini-891351343_excited-to-share-that-the-submission-by-me-activity-7416620870313500672-qbvI) | The 2024 bot used a depth limit and an equity estimate to fit the match clock. Spongebot reports first place in a weekly event. | Riffle solves configured postflop trees through showdown. It does not play Auction Hold’em or implement a match clock. A weekly win and an annual title are distinct results. |
| [GTO Wizard custom solving](https://help.gtowizard.com/how-to-build-custom-solutions/) and [nodelocking](https://help.gtowizard.com/how-to-use-nodelocking/) | Optimize bet and raise sizes by decision. Set a player's actions to study deviations. | Riffle searches one seat’s opening bets on the river. It reports an interval on EV loss and flags inconclusive menus. Its historical opponent model is narrower than manual strategy locks throughout a tree. |
| [PioSOLVER](https://piosolver.com/docs/feature_overview/) | Browse action-specific ranges, lock strategies, script the engine and store large trees selectively. | The headless package exposes strategies and EV floors. Arena accepts user-written policies. Pio has broader interactive tree editing and storage controls. |
| [b-inary/postflop-solver](https://github.com/b-inary/postflop-solver), [TexasSolver](https://github.com/bupticybee/TexasSolver) and [UnderTheGun](https://github.com/quwin/UnderTheGun) | Reuse suit-equivalent branches, publish comparable benchmark settings and accelerate training on specialized hardware. | Riffle now reuses interchangeable suits on the flop when the public cards and both weighted ranges permit it. It retains the C++ SIMD WebAssembly river engine. It has no GPU backend. |
| [Brown and Sandholm on nested subgames](https://arxiv.org/abs/1705.02955) and [DeepStack](https://arxiv.org/abs/1701.01724) | Reconsider decisions at the actual action and restrict how much of a large game needs to be solved online. | Riffle trains from the river root again. It does not implement safe nested solving or a learned continuation value. |

These are independently implemented methods. Public write-ups are evidence of the authors’ designs. Commercial internals and self-reported leaderboards were not used as performance baselines.

## Three experiments you can run

1. **Drop two opening bets.** The [menu example](menu.md) checks all 16 subsets of 25, 50, 100 and 200. With 100 in the pot and a 0.10-chip budget, betting 25 or 100 plus checking gives up at most 0.0383 chips per starting deal. Even the best single size costs at least 0.4396. This minimum applies only to these candidates with the other seat’s menu intact.
2. **Price a missing wager.** In a separate [illustrative spot](offTree.md), a player bets 73 after a check. Using the response to 33 instead costs about 1.49 chips per comparable visit under the expanded game. With Q♠ Q♣, the original mix calls about 54% of the time. At 73, calling costs about 20 chips relative to folding. This line was selected to show the effect.
3. **Test the shortcut.** [Arena](arena.md) compares three policies over 5,926 compatible deals in a 100-chip river pot. The shortest pure plan gives up 0.2106 chips per deal against the solved opponent. Its exploitability is 22.9244 chips against a best response. The protected mix has exploitability of 0.2117 chips. That is a difference in vulnerability under one game model.

## Matched river benchmark

The direct opponent here is the MIT-licensed npm package [poker-flopsolve 0.5.0](https://www.npmjs.com/package/poker-flopsolve/v/0.5.0), configured for one worker in each precision mode. Both use discounted CFR. Each board was drawn before the timed runs using seed 417. The ranges, stack depths and betting rules reuse four existing templates. This tests new boards within familiar game shapes.

The first run fixes the iteration count at 500. Each cell below shows the median solve time in milliseconds over eight timed repetitions after two warm-ups. The last two columns report exploitability as a percentage of the starting pot. Smaller values are better.

| Board | Riffle WASM | Peer f32 | Peer f64 | Riffle gap % | Peer f32 gap % |
| --- | ---: | ---: | ---: | ---: | ---: |
| Jd Ac Kd 3h 2d | 11.01 | 15.14 | 37.88 | 0.00421 | 0.00437 |
| Kc 8s 6d Qd 2d | 13.09 | 17.18 | 46.95 | 0.00115 | 0.00268 |
| 7d 2s Qh 9h Ah | 51.55 | 64.93 | 191.87 | 0.02015 | 0.02208 |
| 8s 3h 2h 7s 2s | 78.18 | 100.25 | 294.88 | 0.01445 | 0.01409 |
| 6s 3h 7d 2s 7h | 12.17 | 17.41 | 47.05 | 0.00367 | 0.00508 |
| 8d 3d 9d 9c 2h | 16.28 | 21.56 | 58.56 | 0.00071 | 0.00115 |
| Jd Jh 8d Ks 3c | 45.45 | 59.33 | 174.69 | 0.01542 | 0.03167 |
| Ts 8c 6s Kh 7c | 68.96 | 86.74 | 249.35 | 0.01325 | 0.01505 |

Riffle WASM was faster on all eight boards. Across boards the geometric mean of time ratios was 1.32× over f32, 3.68× over f64 and 2.99× over Riffle’s TypeScript backend. Riffle’s exploitability was lower than both peer modes on seven boards. The peer had a smaller gap on 8s 3h 2h 7s 2s.

### Common target of 0.01% of the pot

Each engine was given the same sequence of iteration limits, starting at 125 and continuing through 250, 500, 750, 1,000, 1,500, 2,000, 3,000 and 4,000. Stop at the first solve meeting the target. This test times the entire sequence of fresh solves including failed attempts. Four timed repetitions follow two warm-ups. The stop rule is intentionally coarse. An engine that supports incremental continuation might reach the threshold sooner.

| Board | Riffle iterations | Peer f32 iterations | Riffle ms | Peer f32 ms | Peer f64 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Jd Ac Kd 3h 2d | 500 | 500 | 20.17 | 38.56 | 75.19 |
| Kc 8s 6d Qd 2d | 250 | 250 | 12.05 | 15.63 | 40.75 |
| 7d 2s Qh 9h Ah | 1000 | 1000 | 254.18 | 352.14 | 1014.54 |
| 8s 3h 2h 7s 2s | 750 | 750 | 258.34 | 323.35 | 946.47 |
| 6s 3h 7d 2s 7h | 500 | 500 | 23.61 | 32.70 | 82.85 |
| 8d 3d 9d 9c 2h | 250 | 250 | 15.54 | 19.51 | 45.23 |
| Jd Jh 8d Ks 3c | 750 | 1000 | 158.95 | 330.98 | 961.01 |
| Ts 8c 6s Kh 7c | 750 | 750 | 228.90 | 287.41 | 851.58 |

All engines reached the target on all eight boards. The WebAssembly path was faster on eight of eight. The geometric mean speedup was 1.45× against f32 and 3.79× against f64. Both peer modes stopped at the same checkpoint on each board. These numbers apply to the complete restart protocol on this machine.

### Verification and limits

The harness rotates execution order. It checks action names, sizes, ranges, legal combinations, terminal payouts and decision counts. A separate evaluator replays each returned policy and computes its EV and best-response gains from compatible private pairs. The largest absolute discrepancy across both runs was below 8 × 10⁻¹⁴ chips. Riffle’s TypeScript and WebAssembly action rows matched exactly.

The environment used Node 24.24.0 on a shared Linux AMD EPYC 9V74 host. Warm measurements exclude first module compilation. Timing noise, different hardware, other bet trees and full-range games can change the ranking. See the [fixed-budget records](validation.ndjson) and [common-target records](targets.ndjson) for every timed repetition.

From the repository root with Node 24 and project dependencies installed, run these commands.

```sh
npm install --no-save --package-lock=false --ignore-scripts poker-flopsolve@0.5.0
node --import tsx scripts/compare-river.mjs 500 8 --wasm --validation
node --import tsx scripts/compare-river.mjs 4000 4 --wasm --validation --target
node --import tsx scripts/compare-flop.mjs 40
node --import tsx scripts/compare-symmetry.mjs 8 5
```

On the flop the [symmetry test](symmetry.md) compares two versions of Riffle’s own traversal. A monotone board ran 3.55× faster and a two-suit board 1.86× faster. On the rainbow board the ratio was 0.97×. The [two flop audits](flop.md) and [prior turn panel](benchmark.md#joint-turn-and-river-benchmarks) provide narrower accuracy checks. None of these tests establishes speed or playing strength against a commercial solver or a competition bot.
