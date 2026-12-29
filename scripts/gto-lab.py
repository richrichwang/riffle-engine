"""Run the upstream NumPy solver on the matched tree. See BENCHMARKS.md."""
import json
import sys
from time import perf_counter

from poker_solver.postflop.cards import parse_range, parse_board, card_str
from poker_solver.postflop.solver import PostflopSolver
from poker_solver.postflop.tree import BetTree, StreetSizes, Terminal

case = json.load(sys.stdin)
start = perf_counter()
tree = BetTree({"river": StreetSizes(tuple(case["bets"]), (), False, True)}, case["cap"])
solver = PostflopSolver(parse_board(case["board"]),
                        (parse_range(case["oop"]), parse_range(case["ip"])),
                        case["pot"], case["stack"], tree)
solver.run(case["iterations"])
ev = solver.ev()[0] + solver.pot / 2
gap = solver.exploitability()["bb"]
ms = 1000 * (perf_counter() - start)
hands = [{''.join(sorted([card_str(a), card_str(b)])): [i, float(h.weight[i])]
          for i, (a, b) in enumerate(zip(h.c1, h.c2))} for h in solver.hands]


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


print(json.dumps(dict(ev=ev, gap=gap, hands=hands, tree=unpack(solver.root), ms=ms), allow_nan=False))
