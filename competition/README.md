# Riffle for MIT Pokerbots 2026

Play full, offline duplicate matches against the three official reference bots, a public team entry and an independent CFR+ agent. This is a separate competition policy for the 2026 game. The [Riffle Hold’em solver](../research/solver) assumes different hole cards, runouts and payoffs. For v3.0.0, see the [328 matches](../UPGRADES.md#official-mit-game) and [ready-to-run examples](../README.md#try-one-decision). The [earlier benchmarks](../research/solver/pokerbots13.md) include both tournament and chip objectives.

## What the optional policies do

- The [price-aware trainer](engine23/README.md) keeps a separate row for every modeled betting history. `trained` and `priced` use the new table with lead protection. `trained-chips` plays on. `hybrid` uses that table through the discard, then estimates opponent ranges and considers match utility. `selective` only consults the table for close, low-cost decisions. Use `legacy` to replay the [previous model](train22/README.md). The older [training report](../TRAINING.md) predates the change to these names.
- The [population response](engine23/README.md#population-response) uses the `field` policy trained against four frozen policies.
- The [distribution models](cluster23/README.md) offer `clustered`, `calibrated` and `cluster-safe`. The `ensemble` mode combines the calibrated close-decision policy with full betting-line inference, downside adjustment and match utility. See the [paired results and limitations](../UPGRADES.md) before choosing a profile.
- [Real-time river search](search25/README.md) offers `search` and `search-candidate`: opt-in modes that track both ranges and solve the river during play with the solver's river kernel. Development results and limits are in [research/player-search.md](../research/player-search.md).
- [Opponent and match models](belief22/README.md) offer `line`, `horizon` and `blend`. The last mode tracks the predictive success of the discard prior and betting model on revealed hands. All mode names work in the benchmark harness. For these research modes follow the linked build instructions. The default standalone commands.json is for the original equity kernel.

- **`reply`** considers all nine first and second discard pairs. It models what the next player sees and uses the observed response to update later hand probabilities. A 36-weight [offline model](price21/reply.md) is compiled into the evaluator. **`reply-chips`** evaluates it without protecting a winning lead.

- **`finish`** keeps the original match policy until the final hand. If folding would end the match behind, it continues for a possible draw or win. If a river call or closing check cannot recover the deficit even with a winning hand, it raises enough to finish ahead if called, subject to legal bounds. When only a tie is reachable, it can shove for that tie. It preserves actions that can already secure a draw and leaves unreachable deficits alone. This targets match result only and can lose additional chips.
- **`risk`** uses the original lead protection and estimates how strong an opponent has been at showdown after different river bet sizes. **`risk-chips`** disables the lead protection. Both are experiments. See the [duplicate-match audit](price21/README.md) for comparison with the old blind lock, unrestricted policy and pooled river adjustment.

The default remains `match`. For the local standalone player, set `RIFFLE_BOT_MODE=finish`, `RIFFLE_BOT_MODE=risk` or `RIFFLE_BOT_MODE=reply` before launch. For the benchmark harness, use `--modes`. Add `--metrics` on Linux for the Riffle bot's peak process RSS and any price-model counters. The worker emits those records only after the engine finishes play.

## Try a match

From the repository root, use Linux, Python 3.12 with development headers and a C++17 compiler named `g++`. No Node installation is needed. Use a fresh local environment. The first step downloads pinned code from PyPI and GitHub. Inspect [pins.json](pins.json) before executing third-party bots. Bot processes inherit local privileges. Use an isolated machine for untrusted code.

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install pkrbot==1.0.4
cache="$HOME/.cache/riffle-pokerbots-2026"
python3 competition/sources.py "$cache" --ids 1
python3 competition/test_player.py "$cache"
python3 competition/match.py "$cache" --ids 1 --seed 42 > /tmp/riffle-demo.ndjson
python3 competition/report.py /tmp/riffle-demo.ndjson
```

That runs two 1,000-hand matches on identical deals, with the starting seats reversed. The report script also works with just Python and the [stored records](../research/solver/pokerbots13.ndjson). Running the stored report needs no dependencies or network access.

```sh
python3 competition/report.py research/solver/pokerbots13.ndjson
```

For a standalone local engine installation, create a new bot directory alongside the official 2026 skeleton. Copy the official `python_skeleton/skeleton` directory there, along with Riffle’s [commands.json](commands.json), [player.py](player.py) and [equity.cpp](equity.cpp). Set a local player path in your engine config to that directory. The build command compiles the shared library. The runner uses match mode by default. There is no connection to a competition server.

## Reproduce the comparison

```sh
python3 competition/sources.py "$cache"
python3 competition/match.py "$cache" --ids 1 2 3 4 --modes match chips --seed 2601 --pairs 10 > /tmp/riffle-field.ndjson
python3 competition/match.py "$cache" --ids 5 --modes match chips --seed 2601 --pairs 8 > /tmp/riffle-cfr.ndjson
python3 competition/match.py "$cache" --ids 4 --modes lowest uniform --seed 2601 --pairs 10 > /tmp/riffle-controls.ndjson
python3 competition/report.py /tmp/riffle-field.ndjson /tmp/riffle-cfr.ndjson /tmp/riffle-controls.ndjson
```

The cache contains only the required upstream files. To provision it manually, place the files listed for each numeric ID under `$cache/ID/` using the original paths from that pinned commit. ID 0 is the engine. Each run verifies SHA-256 after normalizing line endings and stripping trailing whitespace, then stages only those files in a temporary directory. No external bot code, charts or skeleton are shipped here.

| ID | Source | Policy |
|---|---|---|
| 1 | [MIT reference 1](https://github.com/mitpokerbots/reference-1-2026/tree/4e4bcfa767a2963281226f10293b3079d286a97a) | Discard the lowest rank and use randomized betting |
| 2 | [MIT reference 2](https://github.com/mitpokerbots/reference-2-2026/tree/3dc7d79b327c5d64afb09d7e43a4baead4a944fa) | Larger raises with high cards |
| 3 | [MIT reference 3](https://github.com/mitpokerbots/reference-3-2026/tree/2eae4eae414482f0665f57f257eff87635172163) | Monte Carlo discard choice and high-card betting |
| 4 | [Lam, Ganbold and Thach, Agent-1.2](https://github.com/jlam901/pokerbots-1-2026/tree/7007d7b9e9533eb8373cb69be1a82bdf6d3cf4fd/python_skeleton) | Three preflop charts and postflop hand classes |
| 5 | [Independent CFR+ agent](https://github.com/divathapa10-hash/toss-or-holdem-pokerbot/tree/5ea8007db1c546ad9cb4205b8f2881e447df6937/bot) | Default full mode with solved strategy tables and opponent modeling |

## What the policy sees

In the [official game](https://github.com/mitpokerbots/engine-2026/blob/69f0ff1f995046e32279660fdd5bc0aab5cbeea1/engine.py#L93-L235), each player starts with three cards. Two cards appear on the board. The big blind exposes a card, then the small blind does the same. Both exposed cards join the board. Turn and river expand the board to six cards. The best five out of eight determine the winner at showdown.

- **Discard.** Riffle compares all three choices against the same sampled hidden cards and future runouts. Our own final eight cards are unchanged by the choice if the other toss stays fixed. We score how much giving each candidate to the opponent helps them, including ties. First to discard, we approximate the opponent’s subsequent choice with a learned mixture of lowest-rank and random discards. This misses strategic reactions to our specific toss.
- **Range evidence.** On the completed four-card flop and later, the C++ kernel enumerates every compatible opponent pair. It uses the opponent’s exposed card, original triple, preflop wager and a made-hand percentile tilt for postflop aggression. It samples future cards for each pair and evaluates all 946 live holdings exactly on the river under those weights. Preflop and discard use 3,072 samples normally, reduced to 512 under clock pressure.
- **Adaptation.** Only legal observations update the state. Revealed hands inform the frequency of low discards and the strength of aggressive showdowns. Bet and fold counts inform pressure and value sizing. Small samples start with prior counts. These estimates inherit showdown selection bias. The betting rules compare estimated equity with pot odds, add a positional margin, and clamp all raises to the engine’s bounds. This policy has no Nash guarantee.
- **Objective.** In `match`, a lead strictly greater than the cost of posting all remaining blinds triggers folding. Remaining cost includes the current small or big blind, alternating each hand. The `chips` policy disables this lock. `lowest` replaces joint discard search with a lowest-card rule in chips mode. `uniform` disables likelihood tilts and the loose-opponent sizing adjustment in chips mode. Opponents always retain their own behavior.

## Evaluation protocol

[match.py](match.py) uses the original engine’s `Game.run_round`, `Player.query` and Python `Runner`. A local socket pair replaces the TCP launcher. Two new bot subprocesses exchange only protocol messages with the game. The harness assigns separate seeded streams for deck shuffles, player randomness and simulation draws, including the independent agent’s private RNG. The player receives neither hidden cards before reveal nor the opponent ID. Seeding changes randomness only. Clocks include local I/O. Scheduling and time-sensitive bot decisions can differ across machines.

Each match must preserve zero-sum chips after every hand. A timeout, engine warning, disconnect or silent substitution of an invalid raise fails the run. Logs store per-match results, action counts excluding acknowledgments, clock consumption, starting seat and a digest of the private deals. The same seed regenerates the full deck sequence. The report rejects mismatched digests, incomplete pairs or duplicate seats. The tests cover ranking order and ties against the official evaluator, eight-card edge cases, exact river equity, discard permutation symmetry, owner of the exposed card, blind accounting, short-stack bounds, half-stack commitments, the optional river adjustment, price conditioning and final-hand safeguards.

## Audit large decisions

Append `--breakdown` to include the first decision at which Riffle committed at least half of its 400-chip stack. The street number is 0 preflop, 4 on the completed flop, 5 on the turn and 6 on the river. `raise` includes opening bets. `below-half` includes every other hand. Each bucket includes the entire hand's net chips, including chips already committed before the decision. For river calls crossing that threshold, `if_folded` totals the chips already committed, with negative sign. Compare it with the actual net chips to measure the immediate difference from folding on those specific deals. Later hands, adversary adaptation and the chance of encountering those spots under a changed policy are outside this calculation.

```sh
python3 competition/match.py "$cache" --ids 4 5 --modes chips --seed 2603 --pairs 2 --breakdown
```

## Test the optional river adjustment

The `guard` policy uses chips mode and discounts estimated equity for expensive river calls when aggressive showdowns have tended to be strong. This extra rule is disabled in both original modes. [The report](../research/solver/pokerbots13.md) gives the exact thresholds, results and limitations.

```sh
python3 competition/match.py "$cache" --ids 5 --modes chips guard --seed 2711 --pairs 8 --breakdown > /tmp/riffle-river.ndjson
python3 competition/report.py /tmp/riffle-river.ndjson
```
