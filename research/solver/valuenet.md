# Depth-limited solving with a value network (research build)

Status: research. Nothing here is used by the shipped solver, the player or
the release. This document says what was built, how it was measured and what
the measurements say.

**Result in one paragraph.** The pipeline works end to end: exact labels, a
network with a zero-sum correction, a depth-limited turn solver, and a scoring
protocol in the shared evaluator. On ten turn trees with boards never used in
training, the depth-limited strategy reaches a median of 1.4% of the pot
(worst tree 4.1%) in about one second, and does not improve with more
updates. Riffle's exact solver, given no more time than that, reaches 0.56%,
and 0.01% in 5 seconds. With exact values in place of the network the same
depth-limited solver reaches 0.73%. **At this scale the value network is
worse than exact solving in accuracy and no faster per update.** The sections below say why
and what would have to change.

## What it is

Riffle's solver is exact: a turn solve walks every river card, a flop solve
every turn and river card. A depth-limited solver stops where the next card
would be dealt and asks a function for the value of every hand there, given
both players' ranges, the pot and the stack behind. DeepStack (Moravčík et
al., Science 2017) trained neural networks to be that function and solved one
street at a time with them; ReBeL and the depth-limited solvers of Brown,
Sandholm and Amos are relatives. This build follows the DeepStack recipe on
Riffle's own trees:

1. a river-deal network: values where the river card is about to be dealt,
   used by a depth-limited turn solver;
2. a start-of-turn network: values at the start of the turn betting, used by
   a depth-limited flop solver that averages the network over the 49 turn
   cards (see "Flop" below for how far this got).

Everything is in four files and one test:

| File | What it does |
| --- | --- |
| `research/solver/valuenet.cpp` | situation generator, exact labels, features, network inference, depth-limited solver |
| `scripts/valuenet-train.py` | training and validation error (numpy only) |
| `scripts/valuenet-trees.py` | test and validation trees on held-out boards |
| `scripts/valuenet-score.mjs` | completes a depth-limited strategy and scores it in the shared evaluator |
| `research/solver/valuenet.test.ts` | the exactly testable pieces |

`valuenet.cpp` includes `native.cpp` whole and changes nothing in it or in any
other frozen solver file: with any other arguments the binary is the native
solver. The exact solver is used as a library to label situations.

## The value function

A situation is four public cards, the two players' hands with their reach
(how much of each hand is still there), the pot, and the stack behind. Its
label is, for every hand of both players, the counterfactual value of that
hand: its expected winnings from here, summed over the opposing hands it can
meet, each weighted by its reach, when both players play an equilibrium of
what follows under one fixed betting menu.

A value in chips is written

    value = pot * (base + scale * output)

- `base` is the hand's value if the rest of the hand were checked down: half
  the difference between the opposing reach it beats and the reach that beats
  it, averaged over the river cards. It is computed exactly, not learned.
- `scale` is the opposing reach the hand can meet (reach of hands that share
  no card with it).
- `output` is what the network predicts: how far the hand's value is from the
  check-down, in pots, per unit of opposing reach it can meet.

So the network only has to learn what betting adds to or takes from a
check-down, which is zero when there is nothing behind and bounded by the
stack otherwise.

**Zero-sum correction.** Chips are conserved, so the two ranges' values,
each weighted by its own reach, must sum to zero. The check-down part does
exactly. The network part is shifted by one constant per situation, the
reach-weighted mean of `scale * output` over both players' hands, so that the
sum is zero after the shift. This is DeepStack's outer correction, applied to
the residual. The test suite checks the property on a random network.

**Inputs (37 per hand).** The network is applied once per hand. It never sees
card identities, only what the hand and the two ranges look like on this
board:

- a 10-bin histogram of the hand's winning chance against the opposing range
  on each river card (how often it will be ahead, behind or in between);
- its mean equity margin, how often it ties, and the share of the opposing
  range it can meet;
- the same 10-bin histogram for the player's whole range and for the
  opposing range, and the range's mean equity margin;
- the stack behind in pots, as `s / (1 + s)` and `log(1 + s) / 2`;
- which seat the hand is in.

Because the inputs are computed from the actual board and ranges, a board
that was never in training looks to the network like any other set of
histograms. That is the design's bet; the held-out error below measures it.

**Network.** A fully connected network with ReLU hidden layers and one linear
output, stored as text. The reference size is two hidden layers of 64
(6,657 parameters). DeepStack's networks are far larger (as published: seven
layers of 500 units over 1,000 hand buckets, trained on millions of
situations with GPUs). This build had four CPU cores, numpy and minutes.

## Training data

`valuenet gen` draws situations and labels them with the exact solver:

- **Board.** Four distinct cards. Boards that differ only in suit labels
  share a class from 0 to 19 (a hash of the suit-canonical board, computed
  identically in C++ and Python). Training uses the 18 classes other than 0
  and 10; validation uses class 0; the test trees use class 10. So no
  validation or test board, in any suit relabelling, is ever trained on.
- **Hands.** Each player gets a set of starting-hand classes, from "the
  strongest few" to "almost any", by a noisy strength score, with class
  weights 1, 0.75, 0.5 or 0.25, as hand-written ranges have.
- **Reach.** What earlier betting would have left of each hand. One quarter
  of the ranges keep the class weights. Two fifths use DeepStack's generator:
  hands are sorted by strength and the mass is split at random down a binary
  tree of that order (softened by a random power, so that not every range is
  a few spikes). The rest follow a smooth shape over strength: strong,
  capped, polar or middling, with a random floor.
- **Pot and stack.** The pot is 1,000 chips; the stack behind is
  log-uniform between 0.05 and 6.5 pots. The runs here drew 60 to 260 hands
  per player.
- **Label.** The exact solver solves the rest of the hand for these ranges
  under the fixed menu, and each hand's best-response value against the
  opponent's solved strategy is the label. (At an exact equilibrium this is
  the hand's counterfactual value. The solve's exploitability is stored with
  every situation, and situations above 0.3% of the pot are not trained on.)

A river-deal label is a turn solve whose turn menu has no bets, so both
players check and the river is dealt: the unmodified solver enumerates the 48
rivers. A start-of-turn label is an ordinary turn solve.

The fixed menu after the leaf, for every tree in this document: bets of half
pot and pot for both seats, one raise of 0.75 pot. The network is only valid
for the menu it was trained on, and `valuenet solve` refuses a network
trained for another one.

## The depth-limited solver

`valuenet solve` runs discounted regret minimisation on one street of
betting. Fold and all-in nodes are exact. Where the next card would be dealt
it takes each hand's value from one of three sources:

- `net FILE`: the network, as above;
- `equity`: the check-down value alone (what the solver would do with no
  network: it plays the street as if no more bets could follow);
- `exact N best`: an exact solve of the rest of the hand for the ranges that
  arrive, N updates, at every visit. Far too slow to use; it is the reference
  for what a perfect value function would give.

It prints the first-street strategy. It has no strategy for the later
streets: those would be solved when play gets there, with the ranges the
first-street strategy produces. That is how a depth-limited solver is used,
and it is how it is scored here.

## Test protocol

The shared evaluator (the TypeScript replay of the full physical tree used by
`scripts/panel60-run.mjs`) scores a complete strategy profile: both players,
every street, every card. To score a depth-limited strategy,
`scripts/valuenet-score.mjs` completes it: for every first-street line that
deals a card, it takes the two ranges the first-street strategy brings there
and solves the rest exactly with the native solver. The completed profile's
exploitability is then measured in the full tree, in percent of the pot.

Arms, per tree:

| Arm | First street | Later streets |
| --- | --- | --- |
| exact | native solver, whole tree, at each update count | the same solve |
| resolved | the exact solve's first-street strategy | solved again for the induced ranges |
| net | depth-limited, network leaves | solved for the induced ranges |
| equity | depth-limited, check-down leaves | solved for the induced ranges |
| oracle | depth-limited, exact leaves | solved for the induced ranges |

`resolved` is a control: it shows what the completion step itself costs or
gives when the first-street strategy is the exact one. `equity` shows what
the network adds over no value function at all. Times are the solver
processes' own clocks (setup plus training), one thread; the completion is
not counted for either side, since the exact solver's river strategies are
part of its own clock and the depth-limited solver's are deferred to play.
That favours the depth-limited solver; it is stated with the results.

Trees: `scripts/valuenet-trees.py` draws ranges, pot, stack and first-street
menu the way the panel's generator does, on boards of the held-out class, and
gives every tree the fixed menu after the leaf. Validation trees (class 0)
were used while building. Test trees (class 10) were generated once and run
once after the networks and settings were fixed.

## Results

Every timing below is a development timing on a machine that was not quiet
(other jobs were running); one thread. Exploitability is in percent of the
starting pot, measured in the shared evaluator on the completed profile.
Commands and files for every number are in the campaign notes
(`work/value-net/NOTES.md`, outside this repository).

### Held-out value error (milestone 1)

Training data: 15,500 random situations on training boards (one hand in ten
kept, 509 thousand rows) and 6,021 situations met by depth-limited solves of
400 panel-style trees on training boards (one hand in four kept, 428 thousand
rows; see "What was tried"). Labels: 200 updates of the exact solver, mean
exploitability about 0.01% of the pot. Validation: 800 random situations on
boards of class 0, every hand, 262,944 hands.

Error of the reference network (two hidden layers of 64, trained on both
sets), in pots per unit of opposing reach:

| | mean absolute | root mean square | 95th percentile |
| --- | --- | --- | --- |
| check-down alone (no network) | 0.0703 | | |
| network | 0.0124 | | |
| network after the zero-sum shift | 0.0126 | 0.0199 | 0.0415 |

By stack behind, mean absolute error after the shift: 0.0078 under half a
pot, 0.0160 from half a pot to two pots, 0.0177 above two pots. On the 49
situations that depth-limited solves of the six validation trees actually
asked about, it is 0.0187: the solver's own questions are harder than random
ones.

The zero-sum shift does not reduce the per-hand error (it is there to keep
the depth-limited game zero-sum, which the solver needs).

### Depth-limited turn solving against exact solving (milestones 2 and 3)

Ten test trees (`scripts/valuenet-trees.py --split test --seed 2026123171`):
102 to 163 hands per player, pot 128 to 768, stack 1 to 6 pots, first-street
menus of one to three bet sizes with a raise. Generated once, run once, after
the reference network (chosen on the six validation trees) and all settings
were fixed. Medians over the ten trees; worst tree in brackets.

| Arm | Updates | Exploitability, % of pot | Solver clock, ms | Peak memory, KiB |
| --- | --- | --- | --- | --- |
| exact | 16 | 6.26 (13.43) | 174 | 10,484 |
| exact | 32 | 1.80 (4.59) | 349 | 10,484 |
| exact | 64 | 0.467 (0.877) | 628 | 10,480 |
| exact | 128 | 0.142 (0.261) | 1,443 | 10,470 |
| exact | 256 | 0.034 (0.062) | 2,533 | 10,512 |
| exact | 512 | 0.010 (0.018) | 5,431 | 10,750 |
| resolved (control) | 512 | 0.129 (2.097) | | |
| net | 50 | 2.19 (5.94) | 479 | 4,506 |
| net | 100 | 1.43 (4.06) | 983 | 4,478 |
| net | 200 | 1.61 (3.67) | 1,995 | 4,478 |
| equity (no network) | 100 | 10.2 (19.9) | 323 | 4,268 |
| oracle (exact leaves) | 100 | 0.73 (1.86) | 75,048 | |

Equal time, tree by tree: the exact run with the most updates whose clock is
not above the depth-limited run's clock.

| Net updates | Net, median | Exact at no more time, median | Trees where the net is lower |
| --- | --- | --- | --- |
| 50 | 2.19 | 2.03 | 5 of 10 |
| 100 | 1.43 | 0.56 | 0 of 10 |
| 200 | 1.61 | 0.14 | 0 of 10 |

Reading:

- **Accuracy.** The depth-limited strategy stalls between 1% and 2% of the
  pot (4% on the worst tree) and more updates do not help: it is an accurate
  solution of a game whose leaf values are off by about 1.3% of the leaf pot
  per hand, and leaf pots after a bet and a raise are several starting pots.
  The exact solver passes that level after about 32 updates and keeps going.
- **Time.** Below about half a second the two are level (the exact solver is
  not converged yet). After that the exact solver is ahead on every tree.
  The depth-limited solver is not faster per update: about 10 ms per update
  against about 10 ms (5,431 ms for 512 updates) for the whole exact tree.
  With this river menu, enumerating a river and walking its ten decisions
  costs the exact solver about what one network pass over the two ranges
  costs.
- **Memory.** About 4.4 MiB against 10.2 MiB. Both are small; a turn tree is not
  where memory matters.
- **The network does help** over no value function: 1.4% against 10%.
- **The protocol has a cost of its own.** The `resolved` control (the exact
  turn strategy, rivers solved again for the induced ranges) scores 0.13% at
  the median but 2.1% on the worst tree, far above the 0.010% of the profile
  it came from. Solving a later street again from the induced ranges alone is
  not safe against a first-street deviation (DeepStack re-solves with the
  opponent's values as constraints for this reason; that is not built here).
  The `oracle` arm (an exact solve of 80 updates at every leaf visit) shows
  what this depth-limited solver reaches under this protocol with leaf values
  that are nearly exact: 0.73% at the median, against 1.43% with the network.
  It was lower than the network on all ten trees. So about half of the
  network arm's exploitability is the network's error; the rest is the
  depth-limited scheme as built (100 updates, leaf values that are themselves
  approximate, the unsafe completion).

### Training-set size and network size

Same ten test trees, 100 updates, median exploitability in % of pot (worst
tree in brackets), with the validation error of each network. These ran in
parallel with other jobs, so their clocks are not comparable with the table
above; the per-update cost grows with the layer width.

| Network | Training situations | Hidden layers | Validation error | Test trees, 100 updates | Clock, ms |
| --- | --- | --- | --- | --- | --- |
| s1000-64 | 1,000 random | 64, 64 | 0.0204 | 2.44 (12.36) | 1,091 |
| s4000-64 | 4,000 random | 64, 64 | 0.0150 | 1.90 (4.77) | 974 |
| all-64 | 15,171 random | 64, 64 | 0.0124 | 1.81 (3.14) | 1,131 |
| all-16 | 15,171 random | 16, 16 | 0.0151 | 2.48 (4.77) | 732 |
| all-32 | 15,171 random | 32, 32 | 0.0133 | 1.82 (3.52) | 684 |
| all-128 | 15,171 random | 128, 128 | 0.0121 | 2.18 (4.41) | 1,792 |
| leaf-64 | 6,021 visited | 64, 64 | 0.0157 | 1.65 (2.48) | 816 |
| mix-64 (reference) | 15,500 random + 6,021 visited | 64, 64 | 0.0126 | 1.43 (4.06) | 983 |
| mix-128 | 15,500 random + 6,021 visited | 128, 128 | 0.0122 | 1.60 (2.72) | 1,549 |

- Fifteen times more random data (1,000 to 15,171) cut the validation error
  by 40% and the exploitability by a quarter. The curve is flattening: the
  last fourfold step gave 17% less error and almost nothing on the trees.
- Width beyond 32 units bought nothing measurable; 128 units cost twice the
  time. The limit is not network capacity; it is what the 37 inputs can say
  and how much data there is.
- The situations a solve really visits are worth more than random ones:
  6,021 of them alone did as well on the trees as 15,171 random ones, although
  their error on random validation situations is higher.
- Differences of a few tenths of a percent between rows are inside the noise
  of ten trees and a solver that does not settle (see the 50, 100 and 200
  update rows above). The first and last points are the robust ones.

### What was tried on the way (validation trees only)

- A pilot network from 2,000 situations scored 2.5% to 3.2% (median of six
  validation trees); check-down leaves 10% to 16%.
- The six validation trees with the final candidates, 100 updates: mix-64
  1.64%, mix-128 1.67%, all-64 2.04%; exact at 256 updates 0.063%; resolved
  control 0.13% (worst 2.1%); exact leaves 0.21% to 0.84% (median 0.52%) at
  37 to 181 seconds per tree. mix-64 was taken as the reference: as good as
  the wider network and faster.
- Placing the network's turn strategy over the exact solve's own river
  strategies (`--graft`) instead of solving the rivers again was much worse
  (4.4% to 5.2% median), so the completion by fresh solves stayed.
- Training target: each hand's best-response value against the solved
  opponent. The self-play value and the mean of the two are in the trainer
  (`--target`) and were not compared on trees.

### Flop: what was measured (milestone 4 not trained)

The depth-limited solver also runs from a flop: at each leaf it asks a
start-of-turn network once per turn card and averages the 49 answers. Two
tests cover it (check-down leaves reproduce the exact game value when no
later street has bets; network leaves stay zero-sum). Start-of-turn labels
are cheap: 24 situations took 21.9 CPU-seconds with a mean label
exploitability of 0.0085% of the pot. No turn network was trained, because
the cost side already decides the question at this tree size. Three
panel-style flop trees (about 80 hands per player, the fixed turn and river
menus), with a random 64-unit network standing in for timing:

| Tree | Exact: ms per update | Exact: peak memory | Depth-limited: ms per update | Depth-limited: peak memory | Leaves |
| --- | --- | --- | --- | --- | --- |
| 1 | 40 | 31 MiB | 26 | 7 MiB | 1 |
| 2 | 78 | 47 MiB | 89 | 7 MiB | 3 |
| 3 | 106 | 66 MiB | 51 | 7 MiB | 2 |

The exact solver reached 0.06% to 0.2% of the pot (its own report) in 64
updates. The depth-limited update costs about as much as an exact update, so
even a perfect network would not make the flop solve faster here; it would
use five to ten times less memory. Its accuracy is unmeasured; the turn
result above says to expect a floor around one percent of the pot.

## Limits

- One river menu (two bet sizes, one raise). The comparison gets better for
  a network as the menu below the leaf grows, because the exact solver's cost
  grows with it and the network's does not. That regime was not measured.
- Ten test trees and six validation trees, one network seed, one training
  run per configuration. No confidence intervals.
- Ranges from the panel generator (about 100 to 170 hands per player). The
  random training situations cover 60 to 260 hands.
- The completion is not a safe re-solve, so every depth-limited number
  includes a protocol cost that a production search would handle differently.
- Times are from a shared machine. The equal-time table compares runs made
  in the same process, one after the other.
- Nothing here has been compared with any other solver or product.

## What would have to change for this to pay

1. **A cheaper leaf.** One network call per hand costs about 6,600
   multiply-adds plus a sweep over the 48 rivers to build its inputs. Riffle's
   exact river pass is about as cheap. A value function must replace
   something expensive: a large menu below the leaf, or two streets at once
   (a network for the point before the turn card is dealt, with inputs that
   need no per-card sweep), and it needs batched single-precision inference
   written like the solver's own kernels.
2. **Much more data and inputs that carry more.** Error fell slowly with
   data and not at all with width. DeepStack used millions of situations and
   GPU training; this build had four CPU cores and numpy. Training on the
   situations solves actually visit helped most per situation and is the
   first thing to scale.
3. **Safe re-solving** of the next street (the opponent's leaf values as
   constraints), so that a depth-limited strategy can be continued without
   the loss the `resolved` control shows.
4. A target accuracy. To match an exact solve at 0.1% of the pot, leaf values
   would have to be roughly ten times more accurate than they are here.

## Reproducing

    c++ -std=c++17 -O3 -ffp-contract=off -pthread -fopenmp -o valuenet research/solver/valuenet.cpp
    ./valuenet gen out=train.raw kind=river split=train seed=1 count=500 threads=4 iterations=200 hands=60-260
    ./valuenet features train.raw train.f32 0.1
    ./valuenet gen out=val.raw kind=river split=validation seed=2 first=1000000 count=800 threads=4 iterations=200 hands=60-260
    ./valuenet features val.raw val.f32
    python3 scripts/valuenet-train.py --train train.f32 --validation val.f32 --out net.txt --hidden 64,64 --epochs 60
    python3 scripts/valuenet-trees.py --split test --seed 2026123171 --count 10 > trees.json
    node --experimental-transform-types --import ./scripts/ts-plain.mjs scripts/valuenet-score.mjs trees.json \
         --out scores --native NATIVE --valuenet ./valuenet --net net.txt

`NATIVE` is the native solver from `buildNative` in `research/solver/native.ts`.
Set `OPENBLAS_NUM_THREADS=1` for the trainer when CPUs are capped. Training
data and the trained networks are not in the repository (they are regenerated
by the commands above from the stated seeds).
