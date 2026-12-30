# Multi-size continuation values and branch re-solving

Riffle can now train a small value model for many different river betting trees, use it while optimizing a complete two-player turn tree and audit the resulting strategy with fresh best responses. It can also insert a previously absent wager and re-solve a rare flop, turn or river branch. The flop adapter uses the full native game and the turn path supports learned river values. This experimental Python API uses integer chips, weighted private combinations, heads-up Hold’em and zero rake. It leaves the production native solver and competition player unchanged.

**Use the native solver for full trees that fit in memory.** A learned river evaluation took much less time than a long iterative river evaluation in this Python interface. The complete Python turn search still lost to native code on runtime. These measurements establish no advantage over a commercial product.

## Quick start

From the repository root on Linux, use Python 3.12, NumPy, and GCC with C++17. Tests also use SciPy. A single shared library bundles the [river trainer](../solver/wasm/river.cpp), [earlier blocker and rank features](../value22/river.cpp), and the new [tree adapter](tree.cpp).

```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
mkdir -p build
g++ -std=c++17 -O3 -fPIC -shared -fvisibility=hidden -ffp-contract=off \
  research/continuation23/tree.cpp competition/equity.cpp -o build/tree23.so
```

```python
from research.continuation23 import (
    Tree, Solver, Predictor, WARM, continuation, turn_search, resolve, resolve_turn
)

solver = Solver("build/tree23.so")
model = Predictor()
board = "Kh 8d 2s 4c"
ranges = [
    {"AsAc": 1., "TdTh": .7, "TsQc": .5},
    {"KsQc": 1., "JsJd": 1., "AsAc": .1},
]

# Total commitments from the river start. First player may bet 50 or 200.
# After a check, second player may bet 30 or 200. The first branch permits
# a raise to 80, then a short or full all-in to 200 as allowed by the rules.
tree = Tree(100, 200, [(50, 150, 200), (200,), (0, 30, 80, 200), (0, 200)])
probe = solver.solve(board + " 6d", ranges, tree, steps=WARM)
print(model.estimate(probe))       # conditional values in pots
profile = solver.solve(board + " 6d", ranges, tree, steps=640)
print(profile.ev, profile.gap, profile.floors)
print(tree.actions[(0, 30)], profile.block((0, 30)))

# At a completed turn betting round, evaluate all legal river cards.
leaf = continuation(solver, board, ranges, tree, net=model)
print(leaf["value"])             # conditional values in chips
print(leaf["mass"])              # marginal probability within each seat

# A new price at the exact node. Supply any additional raise paths explicitly.
audit = resolve(solver, board + " 6d", ranges, tree, (0, 73),
                extensions=[(200,)], tolerance=.001)
print(audit.reason, audit.reach, audit.accepted, audit.floor_loss)
print(audit.result.block((0, 73)))

# Alternatively optimize a complete turn. Give each closing history its
# own legal river menu. The pot and remaining stack are derived for you.
def river(path, pot, stack):
    small = min(stack, max(1, pot // 2))
    return Tree(pot, stack, [(stack,), (0, stack), (small,), (0, small)])

turn = Tree(100, 200, [(30, 90), (0, 50, 200)])
game = turn_search(solver, board, ranges, turn, river,
                   updates=16, net=model, refine=384)
print(game.actions[()], game.policy[()], game.floor, game.gap)
branch = resolve_turn(solver, board, ranges, turn, (0, 73), river,
                      extensions=[(200,)], net=model)
print(branch["accepted"], branch["result"].floor)
```

## Contracts

- `Tree(pot, stack, lines)` takes explicit ordered paths on one street. Zero starts a checked line. Positive numbers are the acting player's total street investment. All prefixes, check/check termination, fold and call are supplied automatically. A raise must increase the wager by at least the preceding increment unless all-in. Returned action codes are −1 for folding, −2 for calling and 0 for checking. Positive actions are total commitments. Equal-sized bets at different histories remain independent. Limits are 24 specified actions per path, 8,192 nodes and two million nodes times private combinations per native leaf.
- `Solver.solve` returns the average policy, expected values, both best responses, both security floors and their gap in units of the starting pot. Hand rows follow input order for the acting seat. Concatenated value vectors use seat 0, then seat 1. Ignore zero-mass hands. To re-score a strategy pass `policy=profile.sigma` with identical game and hand order. A low aggregate gap alone says little about an individual rare decision.
- `continuation` consumes ranges **after** a hypothetical closing turn action. A hand's probability of each river depends on the remaining legal weight of the other player's hands. Each compatible pair has 44 legal rivers. A caller's EV relative to folding equals its expected continuation chips less the additional call price. Set `net=None` to compute a full DCFR policy at each river. A neural prediction alone has no policy or exploitability guarantee.
- `turn_search` starts **before** turn betting. Each iteration updates the two players' cumulative positive regrets simultaneously. The ranges entering a river use the ordered turn strategy and both players' action reach, including a small exploration probability. A soft action does not reveal either player's private cards. The outer policy uses linearly weighted realization frequencies. At its final average, the evaluator solves all downstream rivers again, without the network. It measures best responses over the whole turn and river game against that completed profile. Returns chip units. A different continuation menu or change in posterior requires another solve. `fixed=game.policy` replays a positive-support turn policy with freshly trained river continuations.
- `resolve` and `resolve_turn` first add any observed wager and requested descendants. They then compute a baseline from the expanded root. They intervene when the tree changed or when raw blocker-adjusted reach is at most `rare` (default 0.2%). They build a fresh branch using posterior ranges derived from the original action sequence, mixing in 1% uniform action noise to avoid zero support. Only these conditional estimates use smoothing. The final floor test uses the expanded game's original ranges.
- River interventions are accepted independently for each seat. A unilateral floor depends on that seat's strategy alone. Turn interventions change the two downstream posteriors, so acceptance is joint after recomputing the river policies. The maximum accepted reduction of either floor defaults to 0.001 chip per root hand. This is a numerical test against the finite expanded baseline. Adding an action can itself change the value of the game. The test cannot guarantee improvement over a strategy in the old, smaller game or against hidden actions outside the expansion.

## Measurements

The [training run](training.json) used 195,831 conditional values in 4,800 new weighted games. Synthetic ranges vary in prior hand strength and affinity for the board. The [trainer](train.py) excludes all suit-isomorphic test boards, including river completions of the 24 held-out turns. Training stacks range from 0.8 to 4 pots. Inputs include asymmetric wager sequences, reraises and all-ins. The label generator used at most 320 predictive DCFR iterations. Its median gap was 0.00565% pot and the maximum was 0.363%.

The model corrects the value after a short 12-step solve. Each row uses 34 blocker, range and equity features, a 36-value summary of opening sizes and ordered responses, and five features from the probe including the actual best response. The complete game enters the probe. The explicit size summary describes up to the first three opening sizes for each actor. The 48- and 24-unit hidden layers produce a residual, then feasible clipping and projection preserve the combined pot. The [weights](weights.npz) occupy 20,218 bytes. Very deep lines, larger menus, small post-raise stacks and concentrated ranges can lie outside the training distribution.

### River value prediction

[120 held-out trees](rivers.ndjson) use an independent [sequence-form linear program](oracle.py) with HiGHS dual simplex. It shares hand ranks and legal paths with the trainer. It builds independent realization constraints and terminal matrices, checks primal and dual feasibility, and verifies that each LP value lies in the DCFR response interval. Multiple equilibrium profiles can yield different private values. Each game counts equally. Each hand is weighted by joint compatible deal mass.

| River evaluator | Mean absolute hand error, pot | Mean absolute root error, pot | Median ms |
|---|---:|---:|---:|
| Check down | 11.731% | 6.242% | — |
| 12-step probe | 3.905% | 1.262% | 0.42 |
| Probe plus network | 3.096% | 0.864% | 0.56 |
| Up to 640 DCFR steps | 0.0395% | 0.00053% | 7.47 |

The model reduced the raw probe's error on 88 of 120 games. Median within-game speedup versus long DCFR was 12.94×. The [branch tests](resolve.ndjson) expanded 60 off-menu lines, re-solved 56 low-reach lines and left four common lines alone. Of 232 possible seat substitutions, 139 passed the floor test. An unguarded proposal could have lost 32.84 chips of guarantee on a 100-chip pot. The largest accepted drop was 0.000663 chip. Some accepted substitutions left that seat unchanged.

### Turn calls and full turn play

In [24 closing-call tests](turns.ndjson), each evaluation enumerated all 48 potential river cards. The teacher was long DCFR, with mean river response gap 0.00246% pot. The network and probe achieved 98.97% and 96.25% weighted call/fold agreement respectively. Mean network action loss was 0.0271% of the post-call pot. Median paired speedup was 15.20×, with per-case median times of 31.19 and 504.09 ms. Replacing estimates within 3 chips of indifference with teacher values would re-solve 6.53% of the hand mass and reach 99.81% agreement with that same teacher. This calculation reuses teacher results and excludes their extra latency.

The [complete search](search.ndjson) includes all turn bets, raises and river continuations. [Longer controls](refine.ndjson) repeated those same trees after seeing the 16-update results. The [uncut native engine](native.ndjson) received the same wager lines translated to cumulative commitments and the same ranges. Values below are exploitability in chips on a 100-chip turn pot.

| Board | Neural 16 | Neural 48 | Native 48 | Native 384 |
|---|---:|---:|---:|---:|
| Tc 9s Kc Qd | 5.35 | 2.15 | 3.31 | 0.074 |
| 7d 9d 9s 2d | 8.53 | 3.80 | 0.64 | 0.033 |
| 4c 9c 9h 6s | 6.46 | 2.01 | 1.99 | 0.034 |

The neural search's 48 outer updates used 7.6–8.8 seconds. Native 48-step solves took 31–77 ms. A neural turn update includes a probe at each possible river beneath each continuing history, followed at the end by up to 384 DCFR steps for every final river. These budgets cost different amounts. With the same 16 outer updates the learned values beat an uncorrected 12-step leaf on only one of the three trees. Optional optimistic regret updates improved 16-step performance but worsened 48-step results on all three. All timings used one CPU thread on a shared host with varying load. River and closing-call cases rotated evaluation order for three and two passes respectively. Whole-turn timings are single runs.

## Off-tree flop decisions

```sh
g++ -std=c++17 -O3 -march=native -ffp-contract=off -pthread \
  research/continuation23/flop.cpp -o build/flop23
```

```python
from research.continuation23 import Tree, resolve_flop

def future(*args):
    pot, stack = args[-2:]
    return Tree(pot, stack, [(stack,), (0, stack)])

spot = resolve_flop(
    "build/flop23", "As 2h Th",
    [{"KdKs": .9, "AhAd": 1., "8c9d": .3}, {"KdKs": .1, "9c9h": 1., "QcQd": .7}],
    Tree(100, 150, [(40, 120), (0, 40)]), (0, 62), future, future,
    extensions=[(150,)], steps=16, refine=48, tolerance=0.,
    queries=[("check", "bet 62", "call", "5c")],
)
print(spot["reason"], spot["reach"], spot["posterior"])
print(spot["accepted"], spot["base"], spot["candidate"], spot["result"])
print(spot["policies"][1])  # fold, call or raise to 150 facing the exact 62
```

The callbacks are `turn(flop_end, pot, stack)` and `river(flop_end, turn_end, pot, stack)`. They receive street-local paths including the final call or check. Per-street wagers are translated into cumulative native commitments. A hand with both players holding KdKs has zero joint mass. The two posterior dictionaries describe independent action reaches, with collisions removed when evaluating or solving. Each decision adds uniform noise of 1% by default to condition very unlikely hands. The reported reach uses the unsmoothed policy.

The [native adapter](flop.cpp) evaluates all public runouts, including both orders of each turn and river. The initial solve already includes the observed path and any extensions. A previously unseen action always triggers a new branch solve. For an existing action this happens only when its estimated probability is at most `rare`. The adapter saves average strategy columns inside that branch, clears its training state and re-solves against the new posterior ranges. It recomputes best responses from the original flop root against each proposed seat. Seats violating the tolerance revert to their original averages. An additional root audit checks the combined result. These comparisons are against the expanded finite solve. Prices and future menus still have to be supplied. A result can pass with no material policy change.

`policies[0]` and `policies[1]` are the final root and observed decisions. Up to 254 additional requests use the native action and public card labels shown above. Each policy includes the acting seat, actions and rows of a hand label followed by action probabilities. Returned hand labels may reorder the two cards. The command computes a fresh solve per request and exports just the requested policies. This one-thread float32 mode disables suit folding and uses the solver's 2 GiB accounting limit including the branch snapshot. Python and allocator overhead are additional. At most 10,000 explicit cumulative wager lines fit the adapter.

### Flop measurements

[Eight new weighted cases](flops.ndjson) used 11–31 combinations per seat, a 100-chip pot and a 210-chip stack. Each case added one exact flop line including any supplied raises. The native control and adapter used identical 16-step menus and matched both baseline floors within 0.0001 chip. Each tree included 49 possible turn cards and 2,352 ordered public runouts before private card removal.

| Treatment | Mean root exploitability in chips | Median elapsed, seconds |
|---|---:|---:|
| Whole tree, 16 steps | 6.825 | 1.59 |
| Add 48 fresh branch steps, accept all | 7.250 | — |
| Same proposal with zero-tolerance guard | 6.718 | 3.05 |
| Whole tree, 32 steps | 1.588 | 3.09 |

The guard retained 12 of 16 seat proposals and prevented a worst individual loss of 7.48 chips in the root guarantee. The 32-step control won all eight root comparisons. A local solve keeps earlier decisions fixed, so it cannot repair a poor upstream policy. For global convergence prefer more full-tree iterations. These are single runs on a shared CPU, without matched deadlines. The adapter times exclude Python startup and policy serialization. This experiment tests complete native branch re-solving, with no learned flop value approximation.

## Reproduce

```sh
python3 -m research.continuation23.test_continuation build/tree23.so
python3 -m research.continuation23.test_flop build/flop23
python3 -m research.continuation23.verify
work=$(mktemp -d)
python3 -m research.continuation23.train build/tree23.so --out "$work"
python3 -m research.continuation23.rivers --lib build/tree23.so --out "$work"
python3 -m research.continuation23.turns --lib build/tree23.so --out "$work"
python3 -m research.continuation23.refine build/tree23.so "$work"
node --import tsx --input-type=module -e "import { buildNative } from './research/solver/native.ts';buildNative('$work/solver')"
python3 -m research.continuation23.native "$work/solver" > "$work/native.ndjson"
python3 -m research.continuation23.flops build/flop23 "$work/solver" > "$work/flops.ndjson"
```

Training also requires scikit-learn 1.8 with weighted regression. Compilers, library versions and host load affect reproducibility. These small integrated tests do not establish out-of-sample superiority. The API supports explicit heads-up trees from any postflop street. Learned flop and preflop continuation, multiplayer equilibria and automatic insertion into a tournament agent are outside its current scope.
