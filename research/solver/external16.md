# Commercial references and championship evidence

We tested offline Hold’em games against published numbers, including a modern PioSOLVER Edge convergence result. These are checks on a small number of specific games. We did not run a commercial binary, acquire a full commercial policy, play a championship build or measure a same-machine commercial speed ratio.

## Q♠ 8♦ 7♠ against a 60-step benchmark

[OpenSolver’s 60-step results](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/README.md#performance) provide both reference numbers. We reconstructed its [five betting lines](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/tests/pio_compare/bench_flop.txt) with 60 chips in the pot and 940 effective. Lower exploitability is better. We use half the sum of the two best-response gains.

| Solver | Exploitability after 60 steps, chips | Evidence |
| --- | ---: | --- |
| Riffle packed predictive | 0.034598 | [Local run](external16-edge-packed.json) |
| Riffle predictive | 0.034696 | [Local run](external16-edge-predictive.json) |
| OpenSolver | 0.042 | Published by OpenSolver |
| Riffle compact | 0.051989 | [Local run](external16-edge.json) |
| PioSOLVER Edge 3.10.1 | 0.182 | Published by OpenSolver |

Packed prediction had the smallest reported gap here, barely ahead of full prediction. Both packed and compact used 72,180,256 training bytes versus 108,270,384 for predictive. The timing fields record individual runs under varying host loads. They do not support speed rankings. Each solver counts its own steps. We could not replay the other programs’ policies, verify every internal setting or equalize work per iteration. This single comparison cannot establish which program wins a match.

The [test harness](../../scripts/external16edge.mjs) substitutes a [fixture-specific tree builder](../../scripts/external16lines.mjs) only while loading the wide solver. This lets us test asymmetric branches outside the public street menus without changing training or evaluation. The builder reads each [UPI](https://piosolver.com/docs/upi/) wager as a cumulative commitment and adds the implied checks, calls and folds. For example, after a flop bet to 20, raise to 60 and call, the turn commitment of 160 costs 100 more. A river shove then costs 780. The harness checks ten action menus, every requested wager, each new street’s pot and stack, and replays the entire Riffle policy to check the score.

The two ranges contain 498 and 322 live combinations after removing the flop, counting each seat’s own hands before opponent blockers. Padding each player’s table with the other player’s zero-weight hands would change storage. There are 6 flop, 15 turn and 24 river decision nodes before multiplying by board counts, including forced checks. All three runs cover all 2,352 ordered public runouts.

## Q♠ J♥ 2♥ against two published commercial results

The [independent 3betpotFAST comparison](https://github.com/b-inary/wasm-postflop/blob/97360db7644329b1c23a7adf06e9aa59406e4d4b/README.md#results) includes screenshots for [PioSOLVER Free 2.0.8](https://github.com/b-inary/wasm-postflop/blob/97360db7644329b1c23a7adf06e9aa59406e4d4b/comparison_pio.png) and [GTO+ 1.5.0](https://github.com/b-inary/wasm-postflop/blob/97360db7644329b1c23a7adf06e9aa59406e4d4b/comparison_gtoplus.png). We used the [same author’s no-rake reference test](https://github.com/b-inary/postflop-solver/blob/9d1509fe5077d019825f833eed04b16d342dfda1/src/game/tests.rs#L1146-L1197) for both ranges, pot, stack and street sizes.

The [game](external16.json) starts with 180 chips in the pot and 910 behind. Both seats can bet 52% on the flop, 55% on the turn and 70% on the river. Raises add 45% of the pot after calling. On the flop the chip targets are 94, 260, 575 and 910. The four-raise cap never binds before the stack. The 273 and 416 holdings yield 102,833 compatible pairs. The game has 10 flop, 2,254 turn and 324,576 river decisions before suit grouping.

| Solver | OOP EV, chips | Opening bet | OOP showdown equity |
| --- | ---: | ---: | ---: |
| PioSOLVER Free 2.0.8 | 105.11 | 55.19% | 55.347% |
| GTO+ 1.5.0 | 105.115 | 55.2% | 55.35% |
| [Riffle compact, 150 iterations](external16-v16.json) | 105.13018 | 55.0932% | 55.34713% |
| [Riffle compact, 220 iterations](external16-v16-220.json) | 105.11604 | 55.1884% | 55.34713% |

At 150 iterations the EV differences are 0.02018 and 0.01518 chips. Both published values lie inside the best-response interval of 104.92181 to 105.33157 chips for the reconstructed game. Riffle’s exploitability was **0.20488 chips, or 0.11382% of the pot**, above the published 0.1% target. After seeing that miss, we ran a separate solve for 220 iterations. Riffle reached **0.10585 chips, or 0.05880% of the pot**. Its out-of-position EV was within 0.00605 chips of Pio and 0.00105 of GTO+. Both values were inside the narrower interval of 105.01200 to 105.22369. The longer run took 417.53 seconds including setup, training, scoring and export on one CPU. This is a check of agreement at two stopping points. We did not measure when any solver first reached 0.1%. A separate 200-iteration v1.5 attempt was killed during host memory pressure and produced no result.

The [separate calculation](../../scripts/external16report.mjs) iterates over 101,804,670 combinations of compatible private deals and unordered board completions. It ranks each hand, splits ties, and weights both ranges. This recovers the published showdown equity at each source’s display precision and eight individual hand equities visible in the GTO+ screenshot. It uses the same hand evaluator as Riffle but avoids CFR, suit grouping and the solver’s showdown sweep.

The opening bet frequency weights each hand by its starting weight multiplied by the legal opposing range mass after card removal. Weighting only one player’s hands is different. Pio’s frequency against an opponent hand at the upper right and its unadjusted combo percentage in the middle are separate fields. The report computes both. A similar root EV can coexist with different strategy mixes. We cannot verify hidden downstream settings against the closed programs or claim the published results are current product benchmarks.

## GTO Wizard’s four-deuces example

[GTO Wizard’s worked river example](https://blog.gtowizard.com/exploitative-dynamics/) supplies enough information to check an equilibrium. In a 100-chip pot the first player can only check. The second can check or bet the pot. We used a symmetric realization of the article’s hand-class frequencies with a two-thirds bluff probability for each low pair. Both analytical play and Riffle at 5,000 iterations returned **67.704918 chips in position**, with a seat-swapped edge of zero and exploitability below 0.000001 chips. The exact value is 123,900 divided by 1,830 legal private deals. This is a test against a published teaching strategy. A direct comparison to GTO Wizard AI would need a licensed, complete matching policy and computation budget.

## Competition results we could verify

Our source search included both team names, the authors’ linked projects, the public repositories and the published finals. [MIT’s 2025 slides](https://github.com/mitpokerbots/class-resources-2025/blob/630903131793682d03900acfbf44ebfa75d3a105/Slides/finalevent.pdf) identify Pineapple as the champion on page 71. [William Yue’s profile](https://github.com/willwin4sure/willwin4sure/blob/1567f009c08426db920298265f36626b3bd51666/README.md) points to a project named sorrow. The [repository](https://github.com/willwin4sure/sorrow) still returned 404 during the follow-up. This does not distinguish a private project from one that moved or was removed.

[MIT’s 2026 slides](https://github.com/mitpokerbots/class-resources-2026/blob/37278614d7e4de6df5193d3002cdc7ef097aefa0/Final%20Presentation.pdf) identify heyo999 on page 67. The [author’s final scoreboard](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbot-images/finalresults.png) shows 3,800 wins and 150 losses. The [algorithm description](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbots.md) lacks the trained strategy needed to recreate the submitted bot. Riffle’s [public-opponent results](modern15.md) cover a different set of matches. Those win rates cannot be ranked against the championship field. To make a comparative claim we need the corresponding year’s runnable build, model data and variant rules, then a duplicate match series with seats reversed. The two years use different games.

## Replay an authorized policy locally

The [offline reader](external16.ts) accepts deliberately explicit data. Use a converted export you have permission to analyze. It does not sign in to a provider, scrape or parse proprietary saves. It handles chip EV, no rake and ordinary two-player Hold’em. It loads JSON into memory, so use small games when bringing in policy tables. It cannot accept an MIT competition bot.

The game file supplies the board, both ranges, chip amounts and every street’s menu, as in [the example](external16.json). A separate policy object declares the same game and includes all decisions where the player has a choice. Each decision specifies the ordered board, action history from the start, player, legal actions in Riffle order and every unblocked acting hand. The history excludes the card names. Each row starts with two concatenated cards and gives the probability of each action in order. Forced moves are implicit. Zero-reach branches still require a policy. A root screenshot alone fails validation. A complete file’s source label is user-provided and cannot establish its provenance.

The reader rejects mismatched game metadata, missing or extra decisions, wrong seats, altered action labels, duplicate or missing hands, nonfinite values and probabilities outside tolerance. It returns EV and best-response floors for both profiles, Riffle’s EV by seat against the supplied strategy and the seat-averaged edge. Entry point arguments are game file, profile file and iteration count. Run these commands in a checkout with Node 24 and dependencies installed.

```sh
node --import tsx scripts/external16toy.mjs game > /tmp/game.json
node --import tsx scripts/external16toy.mjs profile > /tmp/profile.json
node --import tsx scripts/external16compare.mjs /tmp/game.json /tmp/profile.json 5000
node --import tsx --test research/solver/external16.test.ts
```

## Reproduce the larger games

Use Linux with a spare worker and several GiB of available memory. Replace the CPU number with a permitted one. Only Riffle runs locally. The 3betpotFAST game can take several minutes. For a quick check, run the reporting command against the archived result.

```sh
taskset -c 0 node --import tsx scripts/external16solve.mjs 150 compact > /tmp/riffle-150.json
taskset -c 0 node --import tsx scripts/external16solve.mjs 220 compact > /tmp/riffle-220.json
node --import tsx scripts/external16report.mjs /tmp/riffle-150.json /tmp/riffle-220.json
taskset -c 0 node --import tsx scripts/external16edge.mjs > /tmp/riffle-edge.json
taskset -c 0 node --import tsx scripts/external16edge.mjs packedPredictive > /tmp/riffle-edge-packed.json
taskset -c 0 node --import tsx scripts/external16edge.mjs predictive > /tmp/riffle-edge-predictive.json
```
