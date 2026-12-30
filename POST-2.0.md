# Riffle after v2.0 · Solver strength and match play

December 29, 2026 · Experimental changes against [v2.0.0](https://github.com/richrichwang/riffle-engine/releases/tag/v2.0.0)

**Riffle's largest competitive gap is the decision between training and live play.** The heads-up Hold’em engine computes betting strategies from explicit ranges. The MIT competition player estimates equity and applies betting rules. Improving a Hold’em solve has no automatic effect on the MIT player. The new code makes an opponent’s public discard affect both the first player's choice and its later estimate of the opponent’s cards.

## What the comparison gets right and where it breaks down

| Question | Commercial study tools | MIT 2026 | Implication for Riffle |
|---|---|---|---|
| Which game is solved? | Users can configure supported games. [Pio](https://piosolver.com/docs/viewer/node_locking/) supports locked ranges and actions. [Monker](https://monkerware.com/solver.html) covers Hold’em and Omaha from any street with multiple players. | [Toss or Hold’em](https://github.com/mitpokerbots/class-resources-2026/blob/main/variant.pdf) starts with three cards each. Two random flop cards are followed by sequential public discards, big blind first. Both discards join the board. | A custom betting menu cannot encode changing who observes what. The new policy models the order of play, but our full postflop solver still assumes standard Hold’em. |
| How much time is available? | [Pio Edge preflop](https://piosolver.com/docs/product_comparison/) has demanding hardware requirements. [GTO Wizard](https://blog.gtowizard.com/gto-wizard-ai-custom-multiway-solving/) also offers short lookahead and learned continuation values for speed. | The [engine](https://github.com/mitpokerbots/engine-2026/blob/master/config.py#L13-L23) shares 60 seconds over 1,000 hands including all actions. [Rules](https://github.com/mitpokerbots/class-resources-2026/blob/main/Logistics/rules.pdf) require under 100 MB compressed, under 1 GB unpacked, at most 1 GB memory, no network and no computation between requests. | Measure the whole agent on the clock. The 60 ms average per hand is not a deadline for each decision. |
| What is the objective? | Exploitability measures how much a perfect response can gain within a specified game. A locked model can also target a specific opponent. | Stacks reset each hand. The sign of the accumulated balance after 1,000 hands determines the match result. | Record three separate quantities. Best-response guarantees, expected chips and probability of winning a match can move in different directions. |
| How does a strategy reach the user? | The study tool can inspect ranges, actions and alternatives. | A deployed policy must answer every legal action, including wagers absent from its training tree. | Measure actual table coverage, fallback errors and clock charge by street. The [Camello audit](research/solver/modern15.md) found that a loaded table could miss every post-discard lookup. |

An equilibrium policy can already earn chips against poor decisions. Fitting an opponent model adds risk when the revealed hands are selective or the opponent changes strategy. A two-player zero-sum best-response guarantee applies to the modeled game. A guarantee obtained after dropping actions or grouping cards needs to be checked again in the larger game. Multiway play changes the guarantees as well.

### What the winning team actually did

The [official final presentation, page 67](https://github.com/mitpokerbots/class-resources-2026/blob/37278614d7e4de6df5193d3002cdc7ef097aefa0/Final%20Presentation.pdf) names **heyo999**. [David Zhang’s account](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbots.md#L98-L208) describes variance-reduced Monte Carlo CFR+, matching the three discard choices across permutations, grouping distributions of future outcomes and pruning and quantizing a policy to eight bits. His team reports roughly three trillion self-play hands. That scale is self-reported. A live river solver looked stronger internally but performed worse in competition. They attributed this to poor incoming hand distributions and also encountered timeouts.

The useful lesson is to check what a live policy knows and what training assumed it knew. In Toss or Hold’em the second player sees which card the first exposed. Riffle's previous first-player model assumed the same probabilities for the opponent's response regardless of the card shown. Even a perfect river solve could then start from the wrong range.

## Experiments in this branch

- [Discard responses](competition/price21/reply.md) cover offline training, all nine first and second discard combinations, updating hidden hand weights after observing a response, and duplicate matches.
- [River calls and the final hand](competition/price21/README.md) cover how selective showdown evidence limits adaptation, the timed opponent confound and an optional last-hand rule for avoiding certain defeat. With a deficit of 70 and 20 chips invested each, the last river check can never save the match. A 51-chip bet that gets called can.
- [Native comparisons](research/solver/parallel21.md) include release, candidate and [weston/OpenSolver](https://github.com/weston/OpenSolver/tree/91580f6b6b0b536d4e92b95d886576ac9a35b680) on six new trees with both clock and iteration limits. All 12 fixed controls with unchanged prediction matched both v2.0 seat values and best-response floors.
- [Convergence](research/solver/accuracy21.md) explains the three old fixed-step losses and two timed misses. Halving late prediction improved 22 of 30 archived endpoints, tied six and worsened two. The three fixed losses remain. The optional schedule and the bot experiments stay off by default.

## Release decision

Keep v2.0 as the public baseline. The 352 match logs comprise 48 distinct 1,000-hand deal sequences. The discard model scored 30–2 versus 28–4 for the original bot in the small lead-protected panel. With lead protection disabled against an independent CFR+ player, a gain of 56.5 bb/100 on eight seeds reversed to a loss of 19.5 on 16 fresh seeds. Across all 24, the estimated gain was 5.9 bb/100 with a descriptive paired 95% interval of −20.0 to +32.9. The new model belongs behind an option.

In the separate Hold’em benchmark, the candidate reached a lower gap than OpenSolver on all six four-worker games at equal iterations, as did v2.0. It used less peak native memory on all six and obtained a lower timed gap on five. Four-worker median setup time dropped 24.1% against v2.0 across paired trees, with a 2.3% reduction in total fixed-work time and a 2.1% single-worker regression. Timed trials were single observations.

## What would justify a stronger claim

1. Train betting and discard decisions jointly in the variant. Start with a reduced game whose best responses can be enumerated. Check that equivalent card relabelings produce equivalent decisions and audit public information at each stage.
2. Evaluate compression by measuring the full deployed policy after quantization, pruning and wager mapping. Report memory, fallback frequency and the worst loss against a fresh response by street. Preserving 99% of EV against one opponent can still leave a large exploitable hole, and percentage scores are unstable when the reference EV is near zero.
3. Measure the chance of finishing ahead conditional on the current lead and hands remaining. Reserve guaranteed wins and test the alternatives on unseen opponents. Keep a control that maximizes chips, and use paired deal seeds for estimates of uncertainty.
4. For commercial comparisons obtain matching inputs, fee assumptions, action trees, hardware and exportable strategies. Cross-score both with one independent best response. The present benchmark establishes no rank against Pio, Monker, GTO Wizard or the MIT champion.

## Use the experiments

Apply the patch in a clean v2.0 checkout. Rebuild local native binaries before using the new options. See the linked reports for reproduction and dependencies. To verify the archived measurements without running external opponents, run the following from the repository root.

```sh
python3 scripts/parallel21-summary.py
python3 scripts/accuracy21-check.py
python3 competition/price21/verify.py
python3 competition/price21/verify_modern.py
python3 competition/price21/verify_reply.py
python3 competition/price21/verify_reply.py competition/price21/repeat.ndjson --repeat
```
