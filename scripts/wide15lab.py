"""Run the upstream NumPy solver on the matched tree. See research/solver/wide15lab.md."""

import json
import sys
from hashlib import sha256
from pathlib import Path
import numpy as np
import poker_solver.postflop.solver as upstream
from time import perf_counter, process_time
from resource import getrusage, RUSAGE_SELF

from poker_solver.postflop.cards import parse_range, parse_board, card_str
from poker_solver.postflop.solver import PostflopSolver
from poker_solver.postflop.tree import (
    BetTree,
    StreetSizes,
    Terminal,
    Decision,
    Chance,
    count_nodes,
)

# Refuse to benchmark a different checkout. See the exact commit in wide15lab-fixtures.mjs.
digests = {
    "cards": "ee45dac94b60d1591027f245d4b00150c02691b004714a30b17063274fffa0a6",
    "hand_eval": "e12930b40f3a58ba7d4b9f196b18e1903e0d165166db94af47f7c0c53a75f09e",
    "solver": "2a49896cb135e194f1418835f0ec3dab14d2c9a2825f5d14d9b44b4afef6aaf2",
    "tree": "d1d31bdebd07eed06d7a1d2727dedf7bfdd2bba4bc67fb7ee7241b80ae266b55",
}
for name, fingerprint in digests.items():
    data = Path(upstream.__file__).with_name(name + ".py").read_bytes()
    if sha256(data).hexdigest() != fingerprint:
        raise RuntimeError("Unexpected upstream GTO Lab source for " + name)


# Lab uses a multiple of the most recent street commitment for raises.
# The builder expands an entire street subtree depth first. Calls can
# recurse into another street (which has its own state), but no other
# opening pot can replace this one before its raises have been built.
# A replay checks each expanded branch against Riffle's independent tree.
class Open:
    def __init__(self, fraction, state):
        self.fraction, self.state = fraction, state

    def __mul__(self, pot):
        self.state[0] = pot
        return int(self.fraction * pot + 0.5)


class Raise:
    def __init__(self, fraction, state):
        assert fraction >= 0.5
        self.fraction, self.state = fraction, state

    def __mul__(self, committed):
        return int(committed + self.fraction * (self.state[0] + 2 * committed) + 0.5)


def menu(street):
    state = [None]
    a, b = street["betSizes"]
    assert a == b and a
    return StreetSizes(
        tuple(Open(f, state) for f in a),
        tuple(Raise(f, state) for f in street["raiseSizes"]),
        False,
        False,
    )


case = json.load(sys.stdin)
start = perf_counter()
cpu = process_time()
board = parse_board(case["board"])
streets = (
    dict(turn=case, river=case["river"])
    if len(board) == 4
    else dict(flop=case, turn=case["turn"], river=case["river"])
)
cap = case["maxRaises"]
assert all(s["maxRaises"] == cap or not s["raiseSizes"] for s in streets.values())
tree = BetTree({k: menu(v) for k, v in streets.items()}, cap)
solver = PostflopSolver(
    board,
    (parse_range(case["oop"]), parse_range(case["ip"])),
    case["pot"],
    case["stack"],
    tree,
)
setup = perf_counter() - start


def rss():
    return getrusage(RUSAGE_SELF).ru_maxrss


print("setup", setup, rss(), len(solver.regret), file=sys.stderr)


def dump(prefix, clock, cpu_elapsed, budget):
    # Repeated chance children have identical betting menus and payoffs.
    # Check every expansion before storing one topology and raw, ordered rows.
    score_start = perf_counter()
    ev = solver.ev()
    gap = solver.exploitability()
    scoring_ms = 1000 * (perf_counter() - score_start)
    hands = [
        [
            [card_str(a), card_str(b), float(h.weight[i])]
            for i, (a, b) in enumerate(zip(h.c1, h.c2))
        ]
        for h in solver.hands
    ]
    with open(prefix + ".bin", "wb") as output:

        def walk(node, cards):
            assert node.board == cards
            if isinstance(node, Terminal):
                if node.kind == "fold":
                    return dict(
                        kind="fold",
                        folder=node.folder,
                        loss=solver.pot / 2 + node.inv[node.folder],
                    )
                assert node.inv[0] == node.inv[1] and len(cards) == 5
                return dict(kind="showdown", amount=solver.pot / 2 + node.inv[0])
            if isinstance(node, Chance):
                assert list(node.children) == [c for c in range(52) if c not in cards]
                first = None
                for c, child in node.children.items():
                    current = walk(child, (*cards, c))
                    if first is None:
                        first = current
                    assert first == current
                return dict(kind="chance", next=first)
            assert isinstance(node, Decision)
            labels = []
            for a in node.actions:
                if a in ["c", "x", "f"]:
                    labels.append(dict(x="check", c="call", f="fold")[a])
                else:
                    labels.append(
                        ("raise to " if "f" in node.actions else "bet ") + a[1:]
                    )
            output.write(
                solver.average_strategy(node).T.astype("<f8", copy=False).tobytes()
            )
            return dict(
                kind="decision",
                player=node.player,
                actions=labels,
                children=[walk(child, cards) for child in node.children],
            )

        topology = walk(solver.root, tuple(board))
        policy_bytes = output.tell()
    result = dict(
        config=case,
        topology=topology,
        hands=hands,
        cards=[card_str(c) for c in range(52)],
        stats=dict(
            iterations=solver.iterations,
            budgetMs=budget,
            setupMs=1000 * setup,
            clockMs=1000 * clock,
            cpuMs=1000 * cpu_elapsed,
            scoringMs=scoring_ms,
            ev=[v + solver.pot / 2 for v in ev],
            exploitability=gap["bb"],
            floorEV=[solver.pot / 2 - v for v in reversed(gap["br"])],
            nodes=count_nodes(solver.root),
            policyBytes=policy_bytes,
            python=sys.version.split()[0],
            numpy=np.__version__,
            maxRSS=rss(),
        ),
    )
    Path(prefix + ".json").write_text(json.dumps(result, allow_nan=False))
    print(prefix, result["stats"], file=sys.stderr)


prefix, iterations, budget_ms = sys.argv[1:]
iterations, budget_ms = int(iterations), int(budget_ms)
timed = False
while solver.iterations < iterations or not timed:
    solver.run(1)
    now, use = perf_counter(), process_time()
    dt, cpu_dt = now - start, use - cpu
    print(solver.iterations, round(dt, 2), rss(), file=sys.stderr)
    if not timed and dt * 1000 >= budget_ms:
        dump(prefix + "-timed", dt, cpu_dt, budget_ms)
        timed = True
    if solver.iterations == iterations:
        dump(prefix + "-fixed", dt, cpu_dt, None)
    start += perf_counter() - now
    cpu += process_time() - use
