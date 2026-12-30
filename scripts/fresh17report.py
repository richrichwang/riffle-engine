"""Summarize the per-request 50 ms comparison using Python's standard library."""
import json
import sys
from math import ceil
from pathlib import Path
from statistics import mean, median

default = Path(__file__).resolve().parents[1] / "research" / "solver" / "fresh17.ndjson"
rows = [json.loads(line) for line in (Path(sys.argv[1]) if len(sys.argv) > 1 else default).read_text().splitlines()]


def summarize(arm, samples):
    if not samples:
        return
    calls = [x for r in samples for x in r["calls"]]
    latency = sorted(x["elapsed"] for x in calls)
    complete = [x for x in calls if x["source"] != "timeout"]
    fresh = [x for x in complete if x["source"] in ("worker", "fresh")]
    success = [x for x in fresh if x["elapsed"] <= 50]
    gap = mean(x["gap"] for x in complete) if complete else float("nan")
    p = lambda q: latency[ceil(len(latency) * q)-1]
    print(arm, "n", len(calls), "prep", round(median(x["prepare"] for x in samples), 2),
          "median/p95/p99/max", *(round(t, 3) for t in [median(latency), p(.95), p(.99), p(1)]),
          "late", sum(t > 50 for t in latency), "timeouts", len(calls) - len(complete),
          "fresh", len(fresh), "fresh by 50", len(success), "mean bp", round(gap, 4))
    if complete:
        print("  returned steps min/median", min(x["iterations"] for x in complete),
              median(x["iterations"] for x in complete),
              "worst gap bp", max(x["gap"] for x in complete))
    if arm != "worker" and complete:
        print("  median setup/train/finish",
              *(round(median(x[f] for x in complete), 3) for f in ["setup","train","finish"]))
    for x in calls:
        if arm in ("fresh","cold") and (x["elapsed"] > 50 or x["source"] == "timeout"):
            print("  Failed", x)


for mode in ("plain","loaded"):
    print(mode)
    selected = [r for r in rows if r["mode"] == mode]
    for arm in ("worker","inclusive","fresh"):
        summarize(arm, [r[arm] for r in selected if "i" in r])
    summarize("cold", [r for r in selected if "cold" in r])
