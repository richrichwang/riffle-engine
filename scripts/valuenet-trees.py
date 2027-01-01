#!/usr/bin/env python3
"""Trees for the value-network test (research/solver/valuenet.md).

    python3 scripts/valuenet-trees.py --split test --seed 2026123171 --count 10 > trees.json
    python3 scripts/valuenet-trees.py --street flop --split test --seed 2026123172 --count 6 > flops.json

Every turn tree ends in the one river menu the river network was trained
for; every flop tree continues with the one turn menu and river menu the turn
network was trained for. Boards come from a held-out class: boards that
differ only in suit labels share a class from 0 to 19 (the same arithmetic as
`valuenet class`), training situations use eighteen of them, validation uses
class 0 and these test trees class 10. Ranges and first-street menus are
drawn the way scripts/panel60-fixtures.py draws its pilot trees. No solver
runs here. Standard library only.
"""
import argparse
import importlib.util
import json
from pathlib import Path
from random import Random
import sys

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("fixtures", HERE / "panel60-fixtures.py")
fixtures = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixtures)

MASK = (1 << 64) - 1
RIVER = {"betSizes": [[0.5, 1], [0.5, 1]], "raiseSizes": [0.75], "maxRaises": 1}
TURN = {"betSizes": [[0.5, 1], [0.5, 1]], "raiseSizes": [0.75], "maxRaises": 1}
CLASSES = {"train": [c for c in range(20) if c not in (0, 10)], "validation": [0], "test": [10]}


def mix64(z):
    z = (z + 0x9E3779B97F4A7C15) & MASK
    z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & MASK
    z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & MASK
    return z ^ (z >> 31)


def board_class(cards):
    key = 0
    for c in fixtures.canonical(cards):
        key = key * 53 + c + 1
    return mix64(key) % 20


def tree(rng, split, number, prefix, street):
    while True:
        cards = rng.sample(range(52), 3 if street == "flop" else 4)
        if board_class(cards) in CLASSES[split]:
            break
    (oop, ip), hands = fixtures.ranges(rng, cards, street)
    pot = rng.choice(fixtures.POTS)
    spr = rng.choice(fixtures.SPRS[street])
    while True:
        stack = pot * spr
        if stack.denominator == 1:
            break
        pot = rng.choice(fixtures.POTS)
    while True:
        menu = fixtures.menu(rng, 0, 3 if street == "flop" else 2, False)
        if menu["maxRaises"] or any(len(b) > 1 for b in menu["betSizes"]):
            break
    plain = {"betSizes": [[fixtures.number(x) for x in side] for side in menu["betSizes"]],
             "raiseSizes": [fixtures.number(x) for x in menu["raiseSizes"]], "maxRaises": menu["maxRaises"]}
    below = {"turn": TURN, "river": RIVER} if street == "flop" else {"river": RIVER}
    return {"id": "%s%02d" % (prefix, number), "street": street, "split": split, "boardClass": board_class(cards),
            "spr": fixtures.number(spr), "hands": hands,
            "config": {"board": " ".join(fixtures.RANKS[c >> 2] + fixtures.SUITS[c & 3] for c in cards),
                       "oop": oop, "ip": ip, "pot": pot, "stack": int(stack), **plain, **below}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", default="test", choices=sorted(CLASSES))
    ap.add_argument("--seed", type=int, default=2026123171)
    ap.add_argument("--count", type=int, default=10)
    ap.add_argument("--street", default="turn", choices=["turn", "flop"])
    ap.add_argument("--prefix")
    args = ap.parse_args()
    rng = Random(args.seed)
    prefix = args.prefix or {"test": "VT", "validation": "VV", "train": "VR"}[args.split]
    if args.street == "flop":
        prefix = prefix[0] + "F" + prefix[1]
    trees = [tree(rng, args.split, i + 1, prefix, args.street) for i in range(args.count)]
    json.dump({"format": 1, "purpose": "value-network " + args.split, "seed": args.seed, "street": args.street,
               "river": RIVER, **({"turn": TURN} if args.street == "flop" else {}), "trees": trees},
              sys.stdout, indent=1)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
