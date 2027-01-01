# search25: real-time river search for the 2026 player

Opt-in. `python3 player.py` and mode `match` do not load this folder. Two modes do:

| mode | policy underneath | what changes |
|---|---|---|
| `search` | `match` | river decisions are taken from a subgame solved during the hand |
| `search-candidate` | `candidate` (needs `RIFFLE_CANDIDATE`) | the same, on top of the candidate |

Results, the clock budget as measured and the limits are in
[research/player-search.md](../../research/player-search.md). This file says what the code does.

## What happens in a hand

1. **Every street.** The underlying policy decides exactly as before. The search watches: it records its
   own action with its own strength bin, and at the end of the hand the opponent's actions, with the
   opponent's strength bins if the hand was shown down.
2. **A river decision facing a bet or a raise**, with no locked lead, not the last hand, pot at least
   `RIFFLE_SEARCH_MIN_POT` chips (river decisions with nothing to call stay with the underlying policy
   unless `RIFFLE_SEARCH_SCOPE=all`):
   - build both players' ranges at the *start* of the river (below);
   - build the river betting tree from that point (below), containing the line actually played;
   - ask the time manager for an iteration count (`RIFFLE_SEARCH_ITERATIONS`, 100, when the clock allows); if it says no, play the underlying policy's action;
   - run Riffle's river solver on that tree, read the strategy of the hand actually held at the current
     node, drop actions under 5%, sample one.
   One solve serves the whole river of that hand while the play stays inside the solved tree. If the
   opponent then wagers an amount the tree lacks, the river is solved again with that amount in it.
3. Anything unexpected (an impossible line, a refused tree, an exception) falls back to the underlying
   policy's action and is counted in the mode's summary. `RIFFLE_SEARCH_STRICT=1` raises instead.

## Ranges

A range is a weight for each of the 1,035 two-card holdings the six public cards allow.

    weight(pair) = discard likelihood(pair, exposed card)
                 × L(preflop line | preflop bin) × L(flop line | 4-card bin) × L(turn line | 5-card bin)

then normalised and mixed with `RIFFLE_SEARCH_FLOOR` (10%) of the uniform range, so a hand the model
calls impossible is still there.

- *Discard likelihood* is the model the player already uses (equity.cpp): the big blind tosses first
  having seen two public cards, the small blind replies having seen three, and both tossed cards lie
  face up on the board, at positions 2 (big blind) and 3 (small blind). The first uses `observed`, the
  second `response`, with the lowest-card frequency counted from showdowns (opponent) or from our own
  tosses (us).
- *Bins* are five strength classes: a coarse three-card score before the flop, then the percentile of the
  made hand among all holdings the public cards allow. Tied hands share a bin.
- *L* is belief22's line model (`Belief.likelihood`): for the opponent, fold frequencies from every
  opportunity and the other actions from hands shown down, on a fixed prior. For ourselves every decision
  is known together with its cards, so the same prior is updated with complete counts. That second range
  is what the opponent *should* believe about us if it watched as carefully as we do.
- River actions are not in the weights. The solver decides who bets what on the river.
- `RIFFLE_SEARCH_SHARPEN` raises the opponent's three line factors to a power (1 by default; 0 leaves only
  the discard likelihood).

## The river tree

Seat 1 (big blind) acts first. Stacks are equal at the start of the river: `paid` chips each in the pot.

- bets: `RIFFLE_SEARCH_BETS` = 0.5 and 1 pot;
- raises: `RIFFLE_SEARCH_RAISES` = 1 pot (of the pot after calling);
- all-in is added when what is left is at most `RIFFLE_SEARCH_SHOVE` (2) pots;
- a size that would leave less than a third of the new pot behind becomes all-in;
- at most `RIFFLE_SEARCH_MAX_RAISES` (3) wagers in a line, then call or fold;
- every size is clamped to the engine's raise bounds (minimum raise: the last raise, at least a big blind).

**Off-tree wagers.** A wager on the real line that the tree lacks replaces the nearest size at that
decision, and the tree is built with it. So the solved game contains the real pot and the real price,
and no chip amount is ever translated. What is approximate is the other side of it: the solver assumes
the opponent chose among that altered menu. Lines the rules forbid give no tree and no search.

## The solver

`kernel.cpp` includes `research/solver/wasm/river.cpp`, the river kernel of Riffle's solver, unchanged,
in a private namespace and drives it as `research/solver/native.cpp` does: discounted CFR with a
forecast step ("predictive" schedule: averages weighted by t^7, positive regrets by t^1.5/(t^1.5+1),
negative regrets kept at 0.95, forecast 0.3). That kernel works on ranks handed to it, so the only
change for this variant is where the ranks come from: equity.cpp's evaluator on two private and six
public cards. Showdowns use the exact card-removal sums of the kernel. The build therefore needs
`research/solver/wasm/river.cpp` and `research/solver/nativeSimd.hpp` next to `competition/`.

The answer is the strategy of the caller's own hand. `RIFFLE_SEARCH_MEASURE=1` also computes the
exploitability of the solved strategies inside the abstract game (for reports, costs time).

## The clock

`Budget` in model.py. The engine reports the remaining match clock at the start of every hand. From it
and the time measured inside the search, the budget keeps the cost per hand of everything that is *not*
search (leaving out the first hand, which carries the start-up), reserves 1.5 times that for every hand
still to come plus `RIFFLE_SEARCH_MARGIN` (8 s), and gives one solve the larger of an even share over
the solves still expected and 0.6% of what is left, never more than `RIFFLE_SEARCH_CAP_MS` (400 ms).
The iteration count is cut to fit. Under 16 iterations the solve is skipped and the underlying policy
plays. The kernel also stops by itself at twice the planned time, and a solve stopped before 16
iterations is thrown away.

## Safety

This is **unsafe subgame solving**: the river is solved as if both ranges at its start were exactly the
ones tracked. Nothing guarantees the result is no more exploitable than the policy it replaces. An
opponent whose real range differs from the tracked one (stronger when it calls three streets, weaker
when it bets) gets a strategy that is an equilibrium of the wrong game. The uniform floor and the
action sampling threshold limit the worst cases; they do not bound them. A safe construction (gadget
games with the opponent's counterfactual values) needs a value for every opponent hand at the river
root, which this player does not have.

## Files

- `kernel.cpp`: `search_river`, `search_range`, `search_labels`.
- `model.py`: `Lines`, `Tree`, `Budget`, `Search`.
- `test_search.py [CACHE]`: tree legality against the rules, kernel values against equity.cpp, the
  clock budget, closed-loop and recorded-hand play; with a cache, a short match in the pinned engine.
- `duel.py`: development tool, two Riffle modes against each other.

`RIFFLE_SEARCH_ROOT=node` is the other way to treat river actions already taken: the subgame starts at
the current decision, and both ranges are first updated by the line model for those river actions (the
opponent's river bets then mean what its shown-down bets have meant, not what an equilibrium would
bet). Every decision is solved afresh, on a smaller tree. The default `street` is described above.

`RIFFLE_SEARCH_SCOPE` chooses the river decisions searched: `facing` a wager (the default, chosen in the
one development tuning round), `open` ones, or `all`. `RIFFLE_SEARCH_TIMED=0` ignores the clock (tests and replays only).
