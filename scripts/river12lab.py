"""Run the upstream NumPy solver on the matched tree. See BENCHMARKS.md."""
import json
import sys
from hashlib import sha256
from pathlib import Path
import numpy as np
import poker_solver.postflop.solver as upstream
from time import perf_counter

from poker_solver.postflop.cards import parse_range, parse_board, card_str
from poker_solver.postflop.solver import PostflopSolver
from poker_solver.postflop.tree import BetTree, StreetSizes, Terminal

# Refuse to benchmark a different checkout. See the exact commit in river12bench.mjs.
digests = {
    'cards': 'ee45dac94b60d1591027f245d4b00150c02691b004714a30b17063274fffa0a6',
    'hand_eval': 'e12930b40f3a58ba7d4b9f196b18e1903e0d165166db94af47f7c0c53a75f09e',
    'solver': '2a49896cb135e194f1418835f0ec3dab14d2c9a2825f5d14d9b44b4afef6aaf2',
    'tree': 'd1d31bdebd07eed06d7a1d2727dedf7bfdd2bba4bc67fb7ee7241b80ae266b55',
}
for name, fingerprint in digests.items():
    data = Path(upstream.__file__).with_name(name + '.py').read_bytes()
    if sha256(data).hexdigest() != fingerprint:
        raise RuntimeError('Unexpected upstream GTO Lab source for ' + name)


# GTO Lab accepts a multiplier applied to the opponent's committed chips.
# Convert each pot fraction to a raise-to amount at that point in the tree.
# On the river with p chips initially and x committed by the opponent, the pot
# after matching is p + 2x. Our minimum fraction is 1/2, so the increment
# always covers a full raise. The upstream builder caps and deduplicates jams.
class PotFraction:
    def __init__(self, fraction, pot):
        assert fraction >= 0.5
        self.fraction, self.pot = fraction, pot

    def __mul__(self, committed):
        return committed + self.fraction * (self.pot + 2 * committed)


case = json.load(sys.stdin)
start = perf_counter()
raises = tuple(PotFraction(f, case["pot"]) for f in case["raises"])
tree = BetTree({"river": StreetSizes(tuple(case["bets"]), raises, False, False)}, case["cap"])
solver = PostflopSolver(parse_board(case["board"]),
                        (parse_range(case["oop"]), parse_range(case["ip"])),
                        case["pot"], case["stack"], tree)


def unpack(node):
    if isinstance(node, Terminal):
        if node.kind == 'fold':
            return dict(kind='fold', folder=node.folder,
                        loss=solver.pot / 2 + node.inv[node.folder])
        assert node.inv[0] == node.inv[1]
        return dict(kind='showdown', amount=solver.pot / 2 + node.inv[0])
    labels = []
    for a in node.actions:
        if a in ['c', 'x', 'f']:
            labels.append(dict(x='check', c='call', f='fold')[a])
        else:
            labels.append(('raise to ' if 'f' in node.actions else 'bet ') + a[1:])
    return dict(kind='decision', player=node.player, actions=labels,
                rows=solver.average_strategy(node).T.tolist(),
                children=[unpack(child) for child in node.children])


def export_result(output):
    clockMs = 1000 * (perf_counter() - start)
    ev = solver.ev()[0] + solver.pot / 2
    gap = solver.exploitability()["bb"]
    ms = 1000 * (perf_counter() - start)
    hands = [{''.join(sorted([card_str(a), card_str(b)])): [i, float(h.weight[i])]
              for i, (a, b) in enumerate(zip(h.c1, h.c2))} for h in solver.hands]


    print(json.dumps(dict(case=case, ev=ev, gap=gap, hands=hands, tree=unpack(solver.root),
                          ms=ms, clockMs=clockMs, iterations=solver.iterations,
                          python=sys.version.split()[0], numpy=np.__version__), allow_nan=False), file=output)

# Export a curve from the same upstream trajectory. Reading a strategy never
# updates its accumulators. These snapshots are used only in fixed-pass comparisons.
if len(sys.argv) > 1:
    assert not case.get("budgetMs")
    root = Path(sys.argv[1])
    for step in map(int, sys.argv[2:]):
        assert step > solver.iterations
        solver.run(step - solver.iterations)
        case["iterations"] = step
        with (root / (case["board"].replace(" ", "") + "-" + str(step) + ".json")).open("w") as out:
            export_result(out)
else:
    if case.get("budgetMs"):
        deadline = start + case["budgetMs"] / 1000
        while True:
            solver.run(1)
            if perf_counter() >= deadline:
                break
    else:
        solver.run(case["iterations"])
    export_result(sys.stdout)
