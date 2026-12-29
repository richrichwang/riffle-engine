# Turn head-to-head and convergence study

On eight fresh turn boards at 100 iterations, the optional warm schedule reduced average exploitability by 15% versus classic. It beat poker-flopsolve 0.5.0 on six boards both in direct play and in exploitability. At 500 iterations classic had the lower mean exploitability of the two Riffle schedules, and both had a small negative mean edge against the peer. Classic remains the default.

## What was measured

Each panel reuses four turn and river betting templates, with the same range strings, stacks and pots for corresponding positions. The development panel includes positions used to explore several discount schedules. Eight additional boards were drawn with Python Random(70281), sampling four cards per board from a rank-major deck in suit order shdc. The warm schedule was chosen on the development panel before running these additional boards. Only the board cards are held out. The ranges are narrow, with 8 to 17 legal combos per seat.

The table gives means over boards, with every figure expressed as **a percentage of the starting pot**. A lower gap means the strategy is less exploitable. A positive edge means Riffle earns more than half the pot after swapping seats. Negative means the peer earns more. The edge is a head-to-head EV, separate from a perfect opponent's best response.

| Panel       | Updates | Classic gap | Warm gap | Peer gap | Classic edge | Warm edge |
| ----------- | ------: | ----------: | -------: | -------: | -----------: | --------: |
| Development |     100 |    0.172916 | 0.117187 | 0.126574 |    −0.006074 | −0.001116 |
| Development |     500 |    0.006923 | 0.006080 | 0.009377 |    −0.000182 | −0.000105 |
| Validation  |     100 |    0.109458 | 0.092940 | 0.120865 |    +0.002333 | +0.003224 |
| Validation  |     500 |    0.004504 | 0.004973 | 0.005898 |    −0.000019 | −0.000025 |

At 500 updates on validation, classic had the smaller gap on six of eight boards against the peer. Its paired edge was positive on five. The losses outweighed those wins by just 0.000019% of the pot on average. These margins are tiny and specific to these games. The study uses equal iteration counts, with no wall-clock claim.

## Why some spots are weaker

The evaluator measures gain from changing only river decisions, holding both players' turn policies fixed. Subtracting this gain from the full best-response gap isolates the extra value of allowing the responder to change turn decisions too. These are conditional contributions. A different turn policy changes the frequency of each river situation.

On **7d Kh As Th** at 100 updates, Riffle originally gave up 0.699892% versus 0.258814% for the peer. An opponent playing OOP could gain 1.209559% against Riffle's IP policy, compared with 0.190224% for an IP opponent against Riffle OOP. Most of the excess vulnerability came from allowing the opponent to adjust on the turn.

| 100 updates | River-only gap | Added gain from turn freedom | Total gap |
| ----------- | -------------: | ---------------------------: | --------: |
| Classic     |       0.271397 |                     0.428495 |  0.699892 |
| Warm        |       0.149194 |                     0.172500 |  0.321694 |
| Peer        |       0.152634 |                     0.106180 |  0.258814 |

The warm schedule changes one parameter. During the first 15 updates on both streets it uses a positive-regret exponent of 1.25, then returns to 1.5. A smaller exponent discounts earlier positive regrets more strongly, so actions that appeared promising against the initial strategies carry less weight. Both variants preserve one fifth of negative regrets and use the same cubic, reach-weighted averaging. The change cut the gap by 54% in this example. The paired shortfall also fell from 0.051589% to 0.014878%. The peer still won. This controlled comparison identifies sensitivity to early memory, without claiming it explains every difference between the implementations.

The problem varies by board. On **Qc Js Td 6h** the classic gap was 0.089782% and 0.087683% came from river deviations alone. On **Kc 2c Kh 8c** in validation, the warm river-only gap was already slightly lower than the peer's (0.121428% vs 0.124554%), yet the total was higher (0.265204% vs 0.177279%). The 100-update validation misses on that board and **Ah 2d Qs 4s** both left more room for deviations on the turn. With larger budgets the warm schedule sometimes hurt. On **5h 9s As Kd** at 500 updates the gap rose to 0.007266% from 0.003510%.

## Use the engine

```js
import { solveTurn, solveTurnConfig } from '@riffle/engine';
import config from '@riffle/engine/turn-example.json' with { type: 'json' };

const classic = solveTurnConfig({ ...config, iterations: 100, targetExploitability: undefined });
const warm = solveTurn(classic.spot, 100, { schedule: 'warm' });
for (const result of [classic, warm]) {
  console.log(result.ev, result.floorEV, result.exploitability);
}
```

Each floor is that seat's expected chips against a perfect response in this tree. Calling the engine twice costs two solves. The benchmark runs and reports each variant separately.

## Reproduce

With the development dependencies and poker-flopsolve 0.5.0 installed, run these commands from the repository root.

```sh
node --import tsx scripts/compare-turn.mjs 100 --study
node --import tsx scripts/compare-turn.mjs 500 --study
node --import tsx scripts/compare-turn.mjs 100 --study --validation
node --import tsx scripts/compare-turn.mjs 500 --study --validation
node --import tsx --test research/solver/turn-study.test.ts
```

The [64 raw rows](turn-study.ndjson) give chip values. Each row includes both solvers' EV, best response bounds, per-seat deviation gains, river-only gap, and Riffle's two crossed payoffs. Multiply each chip metric by 100 and divide by that row's pot to report percentages. The evaluator verifies decision labels, sizes, card ranks, weights and blockers. It enumerates all 44 legal river cards for each compatible private deal. Each policy plays both seats on identical weighted deals. The independent EV, floor and exploitability checks pass to within 1e−8 chips for Riffle. The evaluator also reproduces the peer's EV and exploitability within 1e−8 chips.
