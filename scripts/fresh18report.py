"""Summarize all first calls, retaining every late request."""
import json
from math import ceil
from pathlib import Path
from statistics import mean, median
import sys

folder = Path(__file__).resolve().parents[1] / "research" / "solver"
paths = sys.argv[1:] or [folder / ("fresh18" + suffix + ".ndjson") for suffix in ["", "wasm"]]
for path in paths:
    records = [json.loads(s) for s in Path(path).read_text().splitlines()]
    for mode in ["plain", "loaded"]:
        games = [r for r in records if r["mode"] == mode]
        if not games:
            continue
        print(path, mode, "games", len(games), "gap bp", round(mean(
            r["gap"] * 10000 / r["pot"] for r in games), 4), "rows", sum(r["rows"] for r in games))
        for arm in ["before", "native", "v17", "v18"]:
            if arm == "before":
                calls = [(s, r["i"]) for r in games for s in r.get("before", [])]
            else:
                calls = [(s, r["i"]) for r in games for s in r["samples"] if s.get("arm", "native") == arm]
            if not calls:
                continue
            times = sorted(s["elapsed"] for s, _ in calls)
            print(arm, len(times), "under 50 ms", sum(t < 50 for t in times),
                  "median", round(median(times), 4), "p95", times[ceil(0.95 * len(times)) - 1],
                  "max", max(times), "misses", [(i, s["elapsed"]) for s, i in calls if s["elapsed"] >= 50])
            if arm in ["v17", "v18"]:
                print("medians", {k:round(median(s[k] for s, _ in calls), 4)
                                 for k in ("init", "setup", "training", "longestUpdate")})
