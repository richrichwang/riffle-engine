# Published solver checks and an all-street control

We reran two **known, reconstructed** commercial reference trees on the native heads-up solver. We also checked three new published river games on the standard WebAssembly backend and a fourth teaching game on the [multiway training module](../table23/README.md) with two players. These checks cannot rank the current PioSOLVER, GTO+, GTO Wizard or MonkerSolver products. We did not run, time or obtain complete policies from their commercial binaries.

## Fresh native solves

| Flop | Starting pot | Steps | Riffle out-of-position value | Riffle gap, chips | Published reference |
|---|---:|---:|---:|---:|---|
| Q♠ 8♦ 7♠ | 60 | 60 | 31.60998 | 0.034475 | OpenSolver 0.042 gap, Pio Edge 3.10.1 0.182 gap |
| Q♠ J♥ 2♥ | 180 | 220 | 105.12068 | 0.103562 | Pio Free 2.0.8 value 105.11, GTO+ 1.5.0 value 105.115 |

The gap is half the sum of unilateral best-response improvements within the modeled game. The Q♠ 8♦ 7♠ test uses the first tree in [open19-games.json](../solver/open19-games.json), five explicit lines, 940 behind and 498 × 322 live hands before pairwise blocking. The other values are [Weston's measurements](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/README.md#performance) on the [published tree](https://github.com/weston/OpenSolver/blob/91580f6b6b0b536d4e92b95d886576ac9a35b680/tests/pio_compare/bench_flop.txt). Equal step counts can entail different computational work.

The [Q♠ J♥ 2♥ test](../solver/external16.json) reconstructs 3betpotFAST with 910 behind and 273 × 416 hands. Riffle bet 94 chips in 55.294% of weighted opening situations after card removal. [Pio's screenshot](https://github.com/b-inary/wasm-postflop/blob/97360db7644329b1c23a7adf06e9aa59406e4d4b/comparison_pio.png) displays 55.19% across runouts and [GTO+](https://github.com/b-inary/wasm-postflop/blob/97360db7644329b1c23a7adf06e9aa59406e4d4b/comparison_gtoplus.png) displays 55.2%. Both published values lie between Riffle's best-response bounds of 105.0124 and 105.2195 chips. Individual strategies can differ even when their expected values agree.

[New observations](flops.ndjson) include setup, training through `clock`, scoring through `elapsed` and peak KiB. We also recorded the [273 opening rows](root.json). Both solves used nine logical workers on a shared host while training experiments were running. The public v2.0.0 family and the previous training branch already had this solver. The new runs agree with the previous branch's numerical results at report precision. Neither the times nor the scores establish a commercial speed improvement or a gain from the competition policy update.

## Direct PioSOLVER examples

[PioSOLVER’s documentation](https://piosolver.com/docs/viewer/numbers_in_piosolver/) gives weighted matchup counts for two flops using its default 3BetPot ranges. [We used the archived ranges](../solver/external16.json), changed the board, and checked all four suit choices per flop. Each legal pair of hands leaves 45 turn choices and 44 rivers. The [driver](pio.ts) compares Riffle's blocker calculation in both seat orders to a separate exact integer sum of the products of the two private-hand weights.

| Flop | Unblocked hands, OOP × IP | Compatible weighted mass | Riffle, including ordered runouts | Published |
|---|---:|---:|---:|---:|
| AAA | 242 × 389 | 62,604.35 | 123,956,613 | 123,956,613 |
| 222 | 302 × 455 | 96,091.70 | 190,261,566 | 190,261,566 |

The same page gives a fixed betting sequence from a 100-chip pot. OOP bets 50, IP raises to 150, OOP folds. Riffle's arena [returns −50 and +150](pio.json), respectively. We chose an arbitrary legal river and private hands because this line never reaches showdown. These tests isolate card removal, weights, and the treatment of sunk chips.

## A separate pot-odds and bet-sizing check

[GTO Wizard's river lesson](https://blog.gtowizard.com/how-to-solve-toy-games/) gives two polar betting problems and a version with traps. We used 2♠ 2♥ 2♦ 3♣ 3♠ throughout. [The driver](wizard.ts) solves from scratch, constructs a mathematical policy from the published relationships, scores it against both best responses, then swaps seats against Riffle. We supply the suits, integer bet grid and actions at unreachable nodes. [The record](wizard.json) includes both seat values and each bet frequency. All three analytical profiles have gaps smaller than 10⁻¹⁰ chips.

In the first two tests the starting pot is 10 and both players can check or shove. OOP holds AA for value or QQ as a possible bluff. IP has KK. The second test removes A♠A♥. This changes the correct bluff frequency among QQ even when the break-even equity follows the same formula. The table shows Riffle's frequencies at 25,000 iterations, which match the analytical results at the displayed precision.

| Value and bluff combos | Bet | Break-even equity for KK | QQ bet frequency | KK call frequency | OOP EV | Gap, chips |
|---|---:|---:|---:|---:|---:|---:|
| 6 and 6 | 10 | 33.3333% | 50.0000% | 50.0000% | 7.500000 | <10⁻¹⁰ |
| 5 and 6 | 7 | 29.1667% | 34.3137% | 58.8235% | 6.417112 | 0.000000018 |

A call of 7 to win a pot that reaches 24 requires 7/24 equity. That is also the target **fraction of bets** coming from QQ. Once five AA combinations always bet, QQ must contribute 35/17 bluff combinations out of six. This is a useful regression case for confusing the fraction of bluff hands that bet with the fraction of bets that are bluffs.

In the third test OOP must check. Its weighted range is 90% QQ and 10% AA. IP has equally weighted KK and JJ. The initial pot is 100, stacks are 200 and IP can check or bet any whole chip amount from 1 through 200. OOP can only fold or call. For a bet of size `s` times pot, the total call frequency is `1/(1+s)` on this grid. AA always calls. The value of betting KK in pots is `0.9 + s*(1/(1+s) - 0.2)`. Checking KK wins 0.9 pots on average, while a JJ bluff earns zero against the reference defense. The continuous maximum is at `sqrt(5)-1`, or 123.6068% pot. Among the 200 discrete options, 124 maximizes the formula.

| Profile | Mean KK wager | KK betting 124 | IP EV | Gap, chips | IP floor |
|---|---:|---:|---:|---:|---:|
| Analytical on the grid | 124.0000 | 100% | 60.278571 | <10⁻¹⁰ | 60.278571 |
| Riffle, 25k iterations | 123.6978 | 14.85% | 60.276360 | 0.001699 | 60.276334 |
| Riffle, 100k iterations | 123.6184 | 23.60% | 60.277751 | 0.000622 | 60.277748 |

**The value converged more closely than the action mix.** At 100k steps the cost against the mathematical policy averaged 0.000410 chips across seats, but the solver still distributed most KK bets across neighboring sizes. Against a 124-chip bet, it called 38.4911% of QQ versus the 38.4921% target. The [Python check](verify.py) independently evaluates the archived bet distribution against the analytical defense and, for the trap game, a best response that can choose separately at each wager. This tests pot accounting, combo weights and price sensitivity in small standard Hold'em games. The MIT competition player uses a separate game and policy.

## New module against a known river equilibrium

[GTO Wizard’s Exploitative Dynamics demonstration](https://blog.gtowizard.com/exploitative-dynamics/) gives a river containing all four deuces and a three. A 100-chip pot has a single optional pot-sized bet by the player in position, followed by fold or call. The in-position hand is a pair of fours through aces. The out-of-position hand is a pair of sevens through jacks. We use 3♠ and make the out-of-position player check. The hand ranks here depend only on pair ranks. Each of the 1,830 compatible private deals has the same probability.

| Policy | In-position EV | Guaranteed IP value | Best response by IP | Gap, chips | Low pairs bet | Middle pairs check |
|---|---:|---:|---:|---:|---:|---:|
| Teaching equilibrium | 67.70492 | 67.70492 | 67.70492 | 0 | 66.67% | 100% |
| [2M training deals](deuces2m.json) | 67.61740 | 67.32264 | 67.87233 | 0.27485 | 65.66% | 95.37% |
| [20M training deals](deuces20m.json) | 67.68035 | 67.59074 | 67.75237 | 0.08081 | 66.19% | 98.66% |

[deuces.ts](deuces.ts) uses the new external-sampling trainer from scratch with exact private hands, then separately computes EV and both best responses by enumeration. For the analytical reference we assign the same two-thirds bluff frequency to each low pair and apply the published rank-based calling frequencies. A check gives the in-position player 100, 50 or 0 chips for a win, tie or loss. A called bet yields 200, 50 or −100, while a fold always yields 100. The scorer maximizes across actions only after summing all compatible opposing hands for each private holding. Low pairs are 44–66, middle pairs 77–TT. The two training runs share their initial deals and seed. The exact enumeration here takes precedence over the separate `stats.seats` Monte Carlo estimate in the records.

The earlier [specialized two-player river test](../solver/external16.md) already reached the analytical value much more closely. For a small heads-up river, use the dedicated solver. This additional experiment tests the general module's ability to learn a known equilibrium from sampled deals. It leaves performance on multiway games open and does not measure GTO Wizard AI's deployed strategy.

## Reproduce

Use Node 24 with the repository dependencies, Python 3 and GCC with OpenMP. Run the following from the repository root. The rerun of the native trees expects nine available logical workers and about 1.1 GiB free RAM for the larger tree. Pass the native driver via standard input so that relative imports resolve at the root.

```sh
work=$(mktemp -d)
RIFFLE_TEST_DIR="$work" node --import tsx --input-type=module < research/reference23/solve.mjs > "$work/flops.ndjson" 2> "$work/root.log"
g++ -O3 -std=c++17 -ffp-contract=off research/table23/solve.cpp competition/equity.cpp -o "$work/table23"
node --import tsx research/reference23/deuces.ts "$work/table23" 2000000
node --import tsx research/reference23/deuces.ts "$work/table23" 20000000
node --import tsx research/reference23/pio.ts > "$work/pio.json"
node --import tsx research/reference23/wizard.ts > "$work/wizard.json"
python3 research/reference23/verify.py --pio "$work/pio.json" --wizard "$work/wizard.json"
```

Running `python3 research/reference23/verify.py` without flags checks the archived records. The two optional flags substitute freshly generated Pio and Wizard checks. The larger flop and sampled river checks always read their archived files. Timing depends on host contention, compilation flags and hardware. The last line of the native log carries the Q♠ J♥ 2♥ opening policy.
