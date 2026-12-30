# A C++ comparison with kfg021’s Postflop-Poker-Solver

[Riffle 2.0 and kfg021 results](kfg20.ndjson) · [Upstream source](https://github.com/kfg021/Postflop-Poker-Solver/tree/2319e0d5f1bd6f5976faf4d1041ff0b49605e192) · [Fixture](https://github.com/kfg021/Postflop-Poker-Solver/blob/2319e0d5f1bd6f5976faf4d1041ff0b49605e192/examples/flop-4bet-pot-1spr.yml)

Riffle had lower exploitability at 50 iterations on both games and at the shared time limits in all four trials. The two games share a board and ranges. They are exploratory single-thread comparisons, separate from the unseen panel. They tell us little about deeper stacks, many raise sizes or multicore scaling.

The first game uses the author's 9♠ 8♥ 3♠ example, with 100 chips in the pot, 100 behind and no rake. We added a turn game with 2♦ dealt. Both seats can check, bet half pot or shove. Facing a half-pot bet they can fold, call or shove. A called 50-chip bet leaves 50 behind in a 200-chip pot, so the next street allows only a check or shove. Both engines use suit isomorphism. The [Riffle driver](../../scripts/kfg20.mjs) uses 64 times pot to encode a shove.

## Matching the games

We found an order sensitivity in this upstream revision. In [tree.cpp](https://github.com/kfg021/Postflop-Poker-Solver/blob/2319e0d5f1bd6f5976faf4d1041ff0b49605e192/src/solver/tree.cpp#L18-L40), the lookup for the same hand in the other range starts its inner search at the first range's index. Distinct ranges can list a shared combo earlier in the second array. This misses seven identical-hand entries with the supplied class order. The [fold evaluation](https://github.com/kfg021/Postflop-Poker-Solver/blob/2319e0d5f1bd6f5976faf4d1041ff0b49605e192/src/solver/cfr.cpp#L736-L747) uses that lookup to correct for subtracting both blocked cards.

The [C++ adapter](../../scripts/kfg20.cpp) preserved the upstream core and moved the overlapping IP classes QQ, AKo and AQ to the end of the input. This leaves all private deals and weights unchanged. Both arrays now agree on the shared-hand lookup. We checked each entry explicitly. The raw uniform records preserve both orderings. The paired solves use only the verified ordering.

| Uniform control | Riffle gap | Original IP order | Reordered IP | Decision nodes in each engine |
| --- | ---: | ---: | ---: | ---: |
| Flop | 32.299346 | 32.239143 | 32.299353 | 34,880 |
| Turn | 33.026421 | 32.965080 | 33.026406 | 776 |

Each game has 42 OOP and 80 IP combos. With the reordered range, uniform EVs and both best-response guarantees agreed within 0.00005 chips. The control uses the peer's untrained uniform fallback and Riffle's first saved uniform strategy. A useful regression check is to permute one seat’s range, verify identical-hand lookups against direct enumeration, and repeat the uniform checks. Counting hands and nodes alone would have missed the discrepancy.

## Measurements

Each pair lists Riffle first. Exploitability is the average of the two best-response gains in chips per deal. Each solver scored its own average strategy. We did not cross-play these strategies.

| Game | Trial | Gap at 50 | Time at 50 (ms) | Budget (ms) | Actual (ms) | Timed steps | Timed gap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Flop | 1 | 0.087113 / 0.128341 | 1350.27 / 4222.51 | 3000 | 3011.13 / 3047.27 | 111 / 39 | 0.022093 / 0.277850 |
| Flop | 2 | 0.087113 / 0.128341 | 1513.18 / 4031.20 | 3000 | 3019.39 / 3006.53 | 103 / 38 | 0.029110 / 0.264072 |
| Turn | 1 | 0.235620 / 0.252683 | 26.44 / 87.10 | 250 | 250.02 / 250.67 | 544 / 156 | 0.002198 / 0.031475 |
| Turn | 2 | 0.235620 / 0.252683 | 21.82 / 68.62 | 250 | 250.28 / 250.65 | 595 / 152 | 0.001749 / 0.032600 |

Both solvers started fresh and ran sequentially on logical CPU 2 of a shared AMD EPYC 9V74 host. Engine order reversed on the second trial. We used GCC 14.2, Riffle's compact defaults and the upstream DCFR schedule with parameters 1.5, 0 and 2. One step visits both players. Both clocks include setup and training through the first complete iteration that reaches the limit. Process launch, reconstruction and scoring are excluded. We did not run the upstream interactive shell or its periodic scoring. The raw maximum RSS fields include a process launch floor that masks small turn allocations. We draw no comparative memory conclusion here.

## Reproduction

Set `KFG` to a local checkout of the upstream commit linked above and run these commands from the Riffle source root after `npm ci`. The direct core build needs neither the YAML nor terminal libraries.

```sh
g++ -std=c++20 -O3 -DNDEBUG -march=native -ffp-contract=off -fopenmp -pthread \
  -I"$KFG/include" scripts/kfg20.cpp "$KFG/src/game/game_utils.cpp" \
  "$KFG"/src/game/holdem/*.cpp "$KFG"/src/solver/*.cpp "$KFG"/src/util/*.cpp \
  -o /tmp/kfg-solve
g++ -std=c++17 -O3 -march=native -ffp-contract=off -pthread -fopenmp \
  research/solver/native.cpp -o /tmp/riffle20
taskset -c 2 node --import tsx scripts/kfg20.mjs /tmp/riffle20 /tmp/kfg-solve
```
