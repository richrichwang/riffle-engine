#!/usr/bin/env python3
"""Write the 20-tree development set for the solver panel.

    python3 scripts/panel60-fixtures.py --pilot | python3 scripts/panel60-dev.py > dev20.json

Takes the pilot trees (a different seed from the frozen panel; they exclude
every panel, reserve and archived board) and keeps five per peer per
street: one at each stack depth, shallowest first, with the board textures
taken in rotation. No solver runs here. The frozen panel is never read.
"""
import json
import sys

pilot = json.load(sys.stdin)
assert pilot["purpose"] == "pilot"
chosen = []
for peer in ("opensolver", "poker-flopsolve"):
    for street in ("flop", "turn"):
        group = [t for t in pilot["panel"] if t["peer"] == peer and t["street"] == street]
        textures = list(dict.fromkeys(t["texture"] for t in group))
        depths = sorted({t["spr"] for t in group})
        assert len(group) == 15 and len(textures) == 3 and len(depths) == 5
        for i, depth in enumerate(depths):
            match = [t for t in group if t["spr"] == depth and t["texture"] == textures[i % 3]]
            assert len(match) == 1
            chosen.append(match[0])
json.dump({"format": 1, "purpose": "development", "seed": pilot["seed"],
           "rule": "Development trees for measuring and tuning. Never part of the final evidence. "
                   "Five per peer per street from the pilot seed: one per stack depth, textures in rotation.",
           "protocol": pilot["protocol"], "excludedBoards": pilot["excludedBoards"], "panel": chosen, "reserve": []},
          sys.stdout, indent=1)
sys.stdout.write("\n")
