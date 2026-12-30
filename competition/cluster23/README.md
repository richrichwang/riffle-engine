# Distribution-aware hand and discard clusters

The [2026 winner's account](https://github.com/heyo392/heyo392.github.io/blob/4c2a423ca00bd1154f2afe87227e4dde43bfc9fe/assets/blog/pokerbots.md#L98-L208) describes matching three distributions under six possible assignments, using distances between future equity percentiles and separate river features. This is an independent implementation using Riffle's own hand evaluator, sampled showdown equity, training deals, thresholds and learned parameters. It does not contain a champion policy.

[Cluster fitting](learn.cpp) · [Features](features.hpp) · [Embedded centers](book.hpp) · [Calibration](calibrate.cpp) · [Initial audit](audit.ndjson) · [Confirmation](confirm.ndjson) · [Complete first-discard table](first_lut.md)

## Using the engine

The [competition trainer](../engine23/tree.hpp) selects legacy features with `--cluster 0`, learned clusters with `--cluster 1` or learned clusters with calibrated discard ordering with `--cluster 2`. Every mode requires its own training run. The last two modes share cluster IDs but can assign different cards to the same action index. For a standalone C++17 call, use the shared evaluator first.

```cpp
#include "competition/train22/game.hpp"
#include "competition/cluster23/ranked.hpp"
int triple[3]={51,49,8}, publicCards[2]={43,25}, order[3];
int cluster=cluster23::lookupRanked(triple, publicCards, 2, order);
int physicalCard=triple[order[0]];
```

Pass validated rank-major card IDs, 4 × rank + suit with deuce at zero and suits c,d,h,s. Supply the original three private cards in any order. A first discarder sees two public cards. A second discarder sees three including the first public discard. After both discards, include the player's exposed card once in the original triple and once at its correct position in the public board. At board lengths 2 and 3 the result is a cluster in [0,255], with an optional three-index action map. At lengths 4 through 6 the result is in [0,127]. There are no runtime model files to load. The [optional 3.12 MiB table](first_lut.md) precomputes the exact output of both functions at board length 2. Its generator and exhaustive tests are included.

## What the clusters retain

- The visible cards are canonicalized by suit signatures, tracking discard roles. Hidden cards and future dealer cards are excluded. For equivalent suits the features pool symmetric actions. The order of physically interchangeable cards can break ties.
- Both discard roles and the four-card flop use 24 shared sampled continuations, with eight legal opponent pairs per continuation. A first discarder integrates a uniformly chosen opponent exposure. The turn visits all 45 possible river cards, with eight legal pairs each. This estimates a distribution over uniform-range showdown equities. The winner describes an additional equity-percentile transformation. The present approximation uses equity directly and has sampling error. A learned reply model is available separately in [Riffle’s opponent model](../price21/reply.md).
- A 16-threshold cumulative distribution stores each option in 16 bytes. The L1 distance between such vectors approximates the one-dimensional Wasserstein distance. For a discard, all six alignments are tested to minimize the sum of three squared distances. Corresponding choices reuse identical hidden cards, improving comparisons between them.
- On a six-card board, the evaluator enumerates all 946 legal opposing pairs. Its eight features are equities against high and low pairs, then suited and offsuit versions of high cards, connected lower cards and disconnected lower cards. A high card here is ten or higher. Clustering uses ordinary squared Euclidean distance.
- Each of the five independent models used 32,768 training observations, distance-weighted seeding and up to 12 assignment passes. For each aligned action, the updater retains the previous center or its coordinatewise mean or median according to the training objective. All 896 centers received observations in the 4,096-state-per-stage [fitting holdout](fit.ndjson).
- After the first discard regression below, we added a supervised option. Two ridge regressions fit within-triple equity differences on another 16,384 observations per role, each with 128 runouts and eight opposing holdings per runout. The predictors combine card rank, pairing, connectedness, suit and histogram information. The [fixed-point weights](correction.hpp) order actions by estimated showdown share, breaking ties by the six-way alignment. The CFR player remains free to choose any action.

## Held-out results

The [audit](audit.cpp) fits a mean distribution per row and action on 16,384 new observations per stage for each method. A row with no observations uses its method's overall mean. It estimates the target on 4,096 further states per stage, using separate draws, 96 public continuations (135 on the turn to cover three complete sweeps) and 64 opponent pairs each, or exact enumeration on the river. Neither observation stream trains the centers. The legacy model has 192 possible discard and 96 post-discard buckets per role. The learned models have 256 and 128. This comparison includes both representation and capacity changes.

| Stage | Legacy mean error | Distribution clusters | Calibrated order |
|---|---:|---:|---:|
| First discard | 8.27% | 6.22% | 6.11% |
| Second discard | 10.82% | 6.35% | 6.30% |
| Four-card flop | 8.12% | 6.23% | Same |
| Turn | 9.55% | 4.13% | Same |
| River | 14.84% | 4.72% | Same |

Errors average absolute differences across the 16 CDF thresholds and choices. River errors average absolute differences across the eight opponent categories instead. The initial test showed a weakness. Choosing the highest average option in each cluster lost 0.889 percentage points of showdown share on the first discard, versus 0.560 for the old heuristic. A lower reconstruction error can still put the wrong action first. The calibrated order was developed after that observation. We repeated the two discard tests with independent training and evaluation streams.

| Fresh confirmation, estimated loss in showdown share | Legacy | Distribution clusters | Calibrated order | Paired SE of legacy minus calibrated |
|---|---:|---:|---:|---:|
| First discard | 0.563 pp | 0.913 pp | 0.316 pp | 0.025 pp |
| Second discard | 0.840 pp | 0.606 pp | 0.301 pp | 0.039 pp |

Loss here compares a row's greedy checkdown choice with the best of the three sampled actions in that state. Maximizing a noisy reference can overstate loss. The simulation assumes a uniform opponent and no further wagers. These figures do not measure betting EV, exploitability or match wins.

## Reproduce from the project root

```sh
make -C competition/cluster23 check
make -C competition/cluster23 reproduce JOBS=2
```

The tests cover card permutations, suit relabelings, unavailable cards, exact river enumeration, independent scalar action assignment and the training tree. The second command rebuilds all fitted parameters and archived audit records separately under build/cluster23 and checks byte identity. Floating-point differences across architectures may affect the last digits. Changing any embedded centers or action ordering requires retraining the corresponding CFR policy.
