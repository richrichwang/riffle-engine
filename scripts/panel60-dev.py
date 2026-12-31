#!/usr/bin/env python3
"""Write the 20-tree development set for the solver panel.

    python3 scripts/panel60-fixtures.py --pilot | python3 scripts/panel60-dev.py PANEL.json > dev20.json

Takes the pilot trees (a different seed from the frozen panel; they exclude
every panel, reserve and archived board) and keeps five per peer per
street: one at each stack depth, shallowest first, with the board textures
taken in rotation. No solver runs here.

PANEL.json is the frozen panel, read for its boards only. The generator
keeps a pilot board apart from every panel board of the same street, and a
pilot turn apart from every panel flop, but not a pilot flop apart from the
flop of a panel turn. So a pilot tree is skipped here if its flop or turn
equals, after relabeling suits, the flop or turn of any panel or reserve
tree; the next texture in the rotation takes its place.
"""
import json
from pathlib import Path
import sys

RANKS, SUITS = "23456789TJQKA", "shdc"


def canonical(cards):
    """The board up to a relabeling of suits: the smallest relabeled, sorted form."""
    best = None
    ids = [(RANKS.index(c[0]), SUITS.index(c[1])) for c in cards]
    for a in range(4):
        for b in range(4):
            for c in range(4):
                for d in range(4):
                    if len({a, b, c, d}) == 4:
                        form = tuple(sorted((r, (a, b, c, d)[s]) for r, s in ids))
                        best = form if best is None or form < best else best
    return best


def prefixes(board):
    cards = board.split()
    return {canonical(cards[:3])} | ({canonical(cards[:4])} if len(cards) > 3 else set())


frozen = json.loads(Path(sys.argv[1]).read_text())
pilot = json.load(sys.stdin)
assert frozen["purpose"] == "panel" and pilot["purpose"] == "pilot"
taken = set().union(*(prefixes(t["config"]["board"]) for t in frozen["panel"] + frozen["reserve"]))
chosen, skipped = [], []
for peer in ("opensolver", "poker-flopsolve"):
    for street in ("flop", "turn"):
        group = [t for t in pilot["panel"] if t["peer"] == peer and t["street"] == street]
        textures = list(dict.fromkeys(t["texture"] for t in group))
        depths = sorted({t["spr"] for t in group})
        assert len(group) == 15 and len(textures) == 3 and len(depths) == 5
        for i, depth in enumerate(depths):
            for turn in range(3):
                (match,) = [t for t in group if t["spr"] == depth and t["texture"] == textures[(i + turn) % 3]]
                if not prefixes(match["config"]["board"]) & taken:
                    chosen.append(match)
                    break
                skipped.append(match["id"])
            else:
                raise SystemExit(f"no {peer} {street} tree at depth {depth} is clear of the panel")
assert len(chosen) == 20 and all(not prefixes(t["config"]["board"]) & taken for t in chosen)
json.dump({"format": 1, "purpose": "development", "seed": pilot["seed"],
           "rule": "Development trees for measuring and tuning. Never part of the final evidence. "
                   "Five per peer per street from the pilot seed: one per stack depth, textures in rotation. "
                   "No tree shares a flop or turn with a panel or reserve tree.",
           "skippedForSharingAPanelFlop": skipped,
           "protocol": pilot["protocol"], "excludedBoards": pilot["excludedBoards"], "panel": chosen, "reserve": []},
          sys.stdout, indent=1)
sys.stdout.write("\n")
