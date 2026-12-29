# Heads-up flop replay

Riffle had positive paired expected value on **8 of 10** test cases against `poker-flopsolve@0.5.0` and lower exploitability on **9 of 10**. Both engines ran 40 iterations of discounted CFR with 64-bit arithmetic and one worker. The cases used 100-chip starting pots. These are values in specific small trees. The results cannot establish typical win rates or speed at equal wall time.

The benchmark plays every compatible deal in both seats. Ranges stay attached to each position. Paired edge is Riffle’s mean return across seats minus 50 chips. A positive edge favors Riffle. Gap is exploitability in chips per starting deal, averaged over the two best responses. A smaller gap is safer against an opponent who knows the strategy.

| Case | Board | Stack | Hands per seat | Standard edge | Adaptive edge | Standard gap | Adaptive gap | Peer gap |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| sample | Jh 8h 5s | 250 | 4 | +0.03207 | +0.03207 | 0.58933 | 0.58933 | 0.93774 |
| paired | Ks 7h 7d | 100 | 4 | +0.08307 | +0.08307 | 0.86139 | 0.86139 | 1.42270 |
| monotone | Ah 8h 4h | 150 | 8 | -0.00839 | -0.00839 | 1.04584 | 1.04584 | 2.18351 |
| connected | 9s 8d 7c | 100 | 4 | +0.01512 | +0.01512 | 0.33947 | 0.33947 | 0.58208 |
| dry | Ac 6d 2s | 100 | 4 | +0.13788 | +0.17344 | 0.10829 | 0.07588 | 0.41061 |
| broadway | Kd Qc Js | 250 | 4 | +0.02403 | +0.02403 | 0.72883 | 0.72883 | 1.14056 |
| low | 5s 4s 3d | 150 | 4 | +0.01717 | +0.01717 | 0.06738 | 0.06738 | 0.14243 |
| wider | Jh 8h 5h | 150 | 28 | +0.04310 | +0.09097 | 0.35596 | 0.34535 | 0.53849 |
| shallow | Ah 8h 4h | 50 | 8 | -0.00386 | -0.00175 | 0.01044 | 0.00329 | 0.00093 |
| trips | 7d 7c 7h | 75 | 4 | +0.27678 | +0.36224 | 0.57849 | 0.57230 | 1.21239 |
| Equal-weight mean | | | | +0.06170 | +0.07880 | 0.46854 | 0.46291 | 0.85714 |

The median edge was +0.02805 in either mode. With the largest gain (trips) removed, mean edges fell to +0.03780 and +0.04730. Both losses use the same board and ranges with different stacks. The cases are deliberately selected to test specific behavior, not independent draws from a poker population. Two cases appeared in the previous audit. The adaptive option was developed after seeing the standard panel. Its results here are diagnostics, not held-out validation.

## A loss despite a smaller gap

On A♥ 8♥ 4♥ with 150 behind, OOP holds `KQs,76s:50%` and IP holds `QJs:25%,T9s`. Riffle loses **0.00839** chips per deal against the peer even though its exploitability is less than half the peer's. A particular opponent can punish an action that happens to be weak against it even when that opponent leaves more value available to a perfect response.

Start from the peer playing itself. For each seat in turn, replace the river decisions with Riffle's, then the turns, then the flop. The contributions in chips per starting deal are −0.01002 on the river, −0.06274 on the turn and +0.06438 on the flop. They sum to the direct matchup result. The attribution depends on the order of replacement.

The largest turn loss follows an OOP bet of 50 and an IP call. With 200 in the pot and 100 left, Riffle jams **29.41%** of the time compared with **19.11%** from the peer on the same incoming hands and turn cards. Replacing this decision's whole policy costs 0.07849 chips per starting deal. Gains elsewhere offset most of it. The comparison uses each combo's strategy, so simply lowering every jam frequency need not recover the loss.

| Riffle iterations | Peer iterations | Riffle gap | Peer gap | Riffle edge |
| ---: | ---: | ---: | ---: | ---: |
| 40 | 40 | 1.04584 | 2.18351 | −0.00839 |
| 160 | 40 | 0.13096 | 2.18351 | +0.20754 |
| 40 | 160 | 1.04584 | 0.20215 | −0.26671 |
| 160 | 160 | 0.13096 | 0.20215 | −0.00482 |

Disabling Riffle’s suit reuse at 40 iterations preserved the loss to five decimal places. Giving only Riffle more iterations dropped its jam rate at the same incoming distribution to 15.51% and changed that decision’s contribution to +0.05372. Both solvers still have substantial residual error at 40. When both train longer the peer retains a small direct advantage. The unequal-budget runs diagnose sensitivity to training time.

## A loss from slower convergence

Reducing the stack to 50 makes the first bet an all-in. At 40 iterations the standard gap is 0.01044 chips, roughly 11 times the peer gap of 0.00093. Replacing just the flop strategy after the later streets have been replaced accounts for −0.00334 of the total −0.00386 matchup result. The default strategy retains some early, less accurate decisions.

To isolate averaging, keep the regret updates unchanged and collect a second strategy average that favors later iterations. The average discount is `(t / (t + 1)) ** gamma`. Both averages weight each hand by the player's own reach. The default exponent is 3. The second uses 8.

| Iterations each | Standard gap | Adaptive gap | Peer gap |
| ---: | ---: | ---: | ---: |
| 40 | 0.0104442 | 0.0032920 | 0.000931 |
| 80 | 0.0006455 | 0.0000559 | 0.0000567 |
| 160 | 0.00004084 | 0.00000011 | 0.00000359 |

At 40 iterations the second average cuts the gap by 68% but the peer still leads. At 80 and 160 the adaptive gap is lower. These differences are tiny relative to the pot.

Use `solveFlopConfig({ ...config, averaging: 'adaptive' })` to opt in. At each checkpoint the engine measures the best response to each complete seat strategy and keeps the stronger guarantee for that seat. `averageExponents` shows the two choices in OOP, IP order. The selector can never worsen the measured best-response floor at the same iteration. It may still change a direct matchup in either direction. It adds two best-response traversals per checkpoint and a fourth strategy table. The action-by-hand limit falls from eight million to six million in adaptive mode to preserve the 192 MB allowance for those tables.

## Audit and reproduction

[Raw records](flop-study.ndjson) include all 20 panel solves and 10 diagnostic runs. From the source checkout, install project dependencies and the optional peer. Run with Node 24.

```sh
npm install --ignore-scripts --no-save --package-lock=false poker-flopsolve@0.5.0
flop_audit() { node --import tsx scripts/compare-flop.mjs "$@" --study; }
flop_audit 40
flop_audit 40 --adaptive
flop_audit 40 --only=monotone --no-sharing
flop_audit 160 --only=monotone --peer=40
flop_audit 160 --only=monotone
flop_audit 40 --only=monotone --peer=160
flop_audit 40 --only=monotone --trace-turn
flop_audit 160 --only=monotone --peer=40 --trace-turn
flop_audit 80 --only=shallow --adaptive
flop_audit 160 --only=shallow --adaptive
flop_audit 80 --only=shallow
flop_audit 160 --only=shallow
```

- The script checks the cards, weights, matching legal actions and terminal amounts. It evaluates every legal pair across 45 × 44 ordered completions. It checks both hand evaluators and replays expected values and best responses to within 10⁻⁸ chips of the corresponding solver outputs. It verifies that swapped-seat results sum to the starting pot.
- `vsOther` holds the two returns in OOP, IP order. `edges` holds flop, turn and river contributions when replacing strategies from the river backwards. `losses` similarly decomposes exploitability by allowing a perfect response from progressively earlier streets. Each response conditions on public information and its own hand.
- `turnTrace` prices one turn decision at a time under the peer's incoming reach for both players and Riffle's continuation for the seat being changed. Each contribution integrates the full policy difference over legal hands and cards. Their sum must equal the turn entry of `edges`. The trace frequencies describe these controlled reaches, which can differ from the actual cross-play frequencies.
