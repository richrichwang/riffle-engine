# Flop suit symmetry

Riffle automatically shares work between mathematically interchangeable suits in a flop solve. To audit a spot, pass `suitIsomorphism: false` to `solveFlopConfig` or in the third argument to `solveFlop`. The returned `decisionCount` counts the full public tree. `storedDecisionCount` counts the decisions represented internally after reuse. Both include forced checks.

## When reuse is safe

The approach draws on the suit-isomorphism optimization described in [postflop-solver](https://github.com/b-inary/postflop-solver). This implementation uses the six possible pairwise suit swaps. Each accepted swap preserves the public flop as a set and maps every private combo to an existing combo of exactly the same weight for the same seat. A swap at river chance must also keep the previously dealt turn card fixed. Riffle leaves other similarities alone.

For each group the solver visits one representative. It scatters each hand's value through a separate index permutation for **every** physical card in that group. Multiplying the representative value by the number of cards would lose blocker information. Each compatible private deal still has 45 turns followed by 44 rivers. The training pass synchronizes updates of equivalent hands to keep reach probabilities symmetric. Both traversal modes suppress regret differences within 256 machine epsilons of the larger absolute action or node value, so tiny summation differences at ties cannot force a pure choice.

Reports map card labels and private hands back to the requested physical board and input combo order. Specifying one private hand in `runouts` can break the symmetry. Riffle then evaluates each continuation with its actual reach using the trained policy. The public decision limit still applies before compression and the action-hand storage limit applies to allocated policy cells.

This is a symmetry of the modeled game. It does not imply bitwise identical training trajectories. Floating-point rounding near a tie can change later actions and finite-iteration EV, especially on larger ranges. For a sensitive spot, compare both modes at matched exploitability and inspect the relevant decision.

## Reproduce the comparison

From the repository root, run the following commands.

```sh
node --import tsx --test research/solver/symmetry.test.ts
node --import tsx scripts/compare-symmetry.mjs 8 5
```

The benchmark uses a pot of 100, stacks of 250 and one half-pot bet per seat on each street, with no raises. OOP holds `AQs,T9s:50%` and IP holds `KQs,76s:25%`. Each seat starts with eight combos. The table reports median end-to-end solve times on Node 24.24.0 in one shared Linux environment. Each mode ran one warm-up and five timed solves in alternating order. Each solve ran eight iterations and evaluated both best responses.

| Flop | Public decisions | Stored | Exhaustive | Reuse enabled | Speed ratio |
| --- | ---: | ---: | ---: | ---: | ---: |
| Jh 8h 5h | 85,264 | 24,580 | 757.53 ms | 213.22 ms | 3.55× |
| Jh 8h 5s | 85,264 | 51,880 | 793.20 ms | 427.45 ms | 1.86× |
| Jh 8c 5s | 85,264 | 85,264 | 742.10 ms | 766.35 ms | 0.97× |

Maximum observed differences across these three fixtures were below 1e-13 chips for both root EV and exploitability. Floating-point accumulation order can change the path of iterative training, especially around ties, so this measurement is specific to the examples. The iteration count tests throughput and does not establish equilibrium convergence. Timings compare two modes of the same Riffle flop engine. On rainbow boards and suit-specific ranges there may be no branches to reuse.
