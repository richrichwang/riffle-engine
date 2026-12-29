"""Summarize the release evidence in basis points of the 100-chip pot."""
from collections import defaultdict
from pathlib import Path
from statistics import fmean, median
import json


def read(name):
    source = Path(__file__).resolve().parents[1] / "research" / "solver" / (name + ".ndjson")
    return list(map(json.loads, source.read_text().splitlines()))


def fmt(x):
    return round(x, 6)


def bp(items):
    return fmt(100 * fmean(items))


def count(items):
    values = list(items)
    return (sum(y > 1e-10 for y in values), sum(abs(y) <= 1e-10 for y in values),
            sum(y < -1e-10 for y in values))


rows = read("small15")
print("Maximum duality gap and LP exploitability (chips)",
      max(x["dualityGap"] for x in rows), max(x["lpExploitability"] for x in rows))
for label, games in [("Original", rows[:8]), ("New", rows[8:])]:
    sizes = [r["cells"] for r in games]
    print(label, len(games), "cells", min(sizes), max(sizes), "deals", sum(r["deals"] for r in games))
    for group in zip(*(g["budgets"] for g in games), strict=True):
        gaps = [[s["exploitability"] for s in x["scores"]] for x in group]
        print(group[0]["iterations"], "mean gaps", [bp(col) for col in zip(*gaps)],
              "better/tie/worse than stable", count(z[0]-z[2] for z in gaps),
              "than predictive", count(z[1]-z[2] for z in gaps),
              "direct vs predictive", bp(z["edgeVsPredictive"] for z in group),
              count(z["edgeVsPredictive"] for z in group))

for file_name in ("small15clock", "small15clock200"):
    h, *games = read(file_name)
    for timed in [False, True]:
        grouped = defaultdict(list)
        for r in games:
            if bool(r["round"]) == timed:
                grouped[r["i"]].append(r)
        assert len(grouped) == 36 and all(len(z) == (3 if timed else 1) for z in grouped.values())
        print(h["ms"] if timed else "Fixed")
        for j, name in enumerate(h["names"]):
            all_scores = [x["scores"][j] for g in grouped.values() for x in g]
            if timed:
                print(name, "minimum steps", min(s["iterations"] for s in all_scores),
                      "mean of per-board median gaps",
                      bp(median(x["scores"][j]["gap"] for x in g) for g in grouped.values()))
            edges = [fmean(x["scores"][j]["edgeVsPeer"] for x in g) for g in grouped.values()]
            print(name, "mean steps", fmt(fmean(s["iterations"] for s in all_scores)),
                  "median/max ms", fmt(median(s["clockMs"] for s in all_scores)),
                  fmt(max(s["clockMs"] for s in all_scores)), "gap", bp(s["gap"] for s in all_scores),
                  "vs f32", bp(edges), count(edges))
        paired = [fmean(x["edgeVsPredictive"] for x in g) for g in grouped.values()]
        print("direct vs predictive", bp(paired), count(paired))
