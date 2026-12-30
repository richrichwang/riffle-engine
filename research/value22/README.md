# A learned continuation value for a turn call

Riffle can evaluate a closing call against folding in heads-up Hold’em without iterating through the betting tree on every river. A small neural network estimates both players' hand values, then Riffle averages over all legal rivers. The optional fallback reruns the whole turn decision with DCFR when the predicted advantage of a call is close to zero.

The trained [weights](weights.npz) occupy 8,093 bytes. This is a Python research API for a narrow tree. It does not affect the package default, the MIT variant player or general betting menus.

## Call it

Build the local native library from the repository root. Inference requires Python 3.10+, NumPy and a C++17 compiler with GNU-style vectors. The measured setup was Linux x86-64, GCC 14.2 and Python 3.12. Set the BLAS thread count before starting Python, especially inside a parallel worker.

```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
mkdir -p build
g++ -std=c++17 -O3 -fPIC -shared -fvisibility=hidden -ffp-contract=off \
  research/value22/river.cpp competition/equity.cpp -o build/continuation.so
```

```python
from research.value22 import Kernel, Net, decide, turn

kernel = Kernel("build/continuation.so")
net = Net()
board = "Kh 8d 2s 4c"
ranges = [
    {"AsAc": 1.0, "TdTh": .7, "TsQc": .5},
    {"KsQc": 1.0, "JsJd": 1.0, "AsAc": .1},
]

answer = decide(kernel, net, board, ranges, seat=0, hand="TdTh",
                pot=95, call=5, river_stack=100)
print(answer)

# Evaluate all hands in the selected seat with the network or DCFR.
estimated = turn(kernel, board, ranges, 0, 95, 5, 100, net=net)
reference = turn(kernel, board, ranges, 0, 95, 5, 100, steps=384)
```

In this deliberately small example, the network estimates a **+2.23 chip** advantage to calling. It falls within the default margin of 3 chips on the 100-chip post-call pot. DCFR revises the estimate to **−0.35 chips**, so `decide` returns `fold`. The example illustrates the fallback and uses much smaller ranges than the main evaluation.

- Supply four public cards, a mapping of positive combo weights for each seat and the caller's exact hand as listed in its range. Seat 0 acts first on the river. The two ranges describe both players **after a hypothetical call**. They are independent weights before removing impossible card pairs. The caller must have positive mass.
- `pot` includes the outstanding opponent bet. `call` is the additional price to match it. `river_stack` is the remaining effective stack after calling, restricted to 0.25–2 times the pot after calling. Folding has value zero. No turn raise is considered. On the river either player may check or shove into a checked pot. Facing a shove the only actions are fold and call. There is no rake.
- `turn` returns chip EV differences and a call/fold recommendation for each reachable hand. `decide` reports the initial estimate, whether DCFR ran and the final recommendation for a specified hand. The DCFR gap is the largest average best-response gain across the individual river games in pot units. It gives no bound for the turn choice or neural error. The default margin is a heuristic.
- `leaf = kernel.river("Kh 8d 2s 4c 6d", ranges, spr=1)` returns features and reach weights for a single river. `net.values(leaf)` gives predicted conditional EVs in post-call pot units including the player's share of the pot and net river betting proceeds. Entries follow input order, all seat 0 hands then seat 1. Ignore entries whose `leaf.mass` is zero. Multiplying a value by compatible opponent reach gives its counterfactual value in that reach convention.

## How it works

Each hold'em deal fixes four hidden cards and four public turn cards. Each compatible pair has 44 equally likely rivers. The evaluator groups those deals by river, filters blocked combinations, then weights the result for each hand by its remaining compatible opponent mass. Simply averaging each hand's 46 individually possible river cards would bias the result.

[The trainer](train.py) generated 4,800 synthetic board and range pairs and 270,655 conditional hand values using [Riffle’s DCFR kernel](../solver/wasm/river.cpp). Within each game it saved the average strategy's values after at most 384 predictive iterations, checking for a gap below 0.000005 pots every 64 steps. The median gap was 0.000009 pots and the largest was 0.000785. These labels are approximate. The [training record](training.json) also checks serialized inference against the fitted estimator.

The model uses 34 features per hand, including relative hand strength, tie frequency, position, stack-to-pot ratio, distribution of each range's equity and the opposing mass blocked by the hand in each equity bin. Two hidden ReLU layers of 32 and 16 units predict the adjustment to raw showdown equity. Training weights each game equally and each hand by the probability of holding it after collision removal. At inference the two seats' predicted values are shifted and clipped to feasible bounds so their weighted expectations sum to one pot. This enforces accounting consistency without guaranteeing strategic consistency.

## Independent evaluation

The [validation oracle](oracle.py) solves the same river game by sequence-form linear programming using SciPy HiGHS dual simplex. For every first-player hand it chooses a lead frequency and a check-call realization weight, with the remainder assigned to check-fold. For each second-player hand it enforces the lower of the first player's two payoffs after a lead and the lower of the two after a check. It reconstructs both players' best responses from primal and dual solutions and checks them against the optimum within 0.000001 pots. It shares the hand evaluator with the trainer. The LP is a numerical reference and multiple optimal strategies can have different conditional values.

The [river archive](river.ndjson) contains 240 fresh boards. The [turn archive](turn.ndjson) contains 60 fresh turn roots with 48 potential public river cards each. Training excludes all suit-equivalent boards from both sets. One third of each test set has 40–84 combinations per seat, compared with 12–44 during training. Ranges are synthetic, weighted toward high cards, pairs and suited hands with a randomly varied bias. No real-player history was used.

All errors below weight each board equally and hands by their marginal reach. The LP benchmark measures local action loss as the absolute LP call advantage whenever the recommended action differs, zero otherwise. These are fixed-range decisions, so acting on the advice for the entire range without updating the posterior can invalidate the estimate. The tests establish neither full-game exploitability nor tournament win rate.

| Method | Mean absolute river error | Mean absolute turn error | Disagrees on turn | Mean turn action loss | Median turn ms |
|---|---:|---:|---:|---:|---:|
| Always check down | 13.401% | 9.384% | 9.691% | 0.54865% | 4.79 |
| Neural | 2.196% | 1.111% | 0.769% | 0.00835% | 6.12 |
| Neural with 3% fallback | — | 1.032% | 0.020% | 0.00041% | — |
| DCFR, up to 384 steps | 0.044% | 0.017% | 0% | 0% | 74.28 |

Error and loss percentages use the post-call pot as denominator. Disagreement percentages use hand probability. Neural turn inference was **12.54× faster** than DCFR by the median within-board ratio. Speedups compare the same Python API on one logical CPU of a shared AMD EPYC 9V74 host. Each board uses three calls per method in rotating order and the median time including range parsing, native feature construction, evaluation and averaging. Inference starts after loading the library and model. The neural 95th percentile of per-board medians was 11.62 ms. Precomputing all per-hand predictions then substituting DCFR on 7.77% of hand mass produced the fallback row. Its latency depends on which hand is requested and includes a full re-solve whenever triggered.

Neural play lost more than checking down on one of 60 turn boards. Its largest average local loss on a board was 0.165% of the pot. Predictions may degrade on concentrated ranges, unusual boards or different wagering options. Input sizes outside the training distribution are allowed, except unsupported stack sizes. Use the reference solver when the approximation could change an important analysis.

## Reproduce

Use the repository root and environment above. Training used NumPy 2.3.5 and scikit-learn 1.8.0 with sample weighting. Tests and independent validation also use SciPy 1.17.0. No downloaded model or running service is necessary.

```sh
dir=research/value22
python3 "$dir/bench.py"  # summarize archived measurements
python3 "$dir/test_value.py" build/continuation.so
work=$(mktemp -d)
python3 "$dir/train.py" build/continuation.so "$work"
python3 "$dir/bench.py" --lib build/continuation.so --model "$work/weights.npz" --output "$work"
```

The trainer and test generators use separate fixed random streams. Reproduction can vary with library version and floating-point reductions. The network was frozen before running the full benchmark. Repeating the benchmark after adding native argument checks changed timings but reproduced the error metrics.
