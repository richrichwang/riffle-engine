"""Fixed-step latency, setup and exact parity comparison."""
import json
import sys
from math import ceil
from pathlib import Path
from statistics import median, mean

default = Path(__file__).resolve().parents[1] / "research" / "solver" / "fresh17fixed.ndjson"
rows = [json.loads(line) for line in (Path(sys.argv[1]) if len(sys.argv) > 1 else default).read_text().splitlines()]
for mode in ("plain", "loaded"):
    print(mode)
    group = [r for r in rows if r["mode"] == mode]
    for r in group:
        if "warm" in r:
            print("warmup", r["warm"])
    for n in (125, 500):
        runs = [x for row in group if row.get("n")==n for x in row["calls"]]
        if not runs:
            continue
        print(n, len(runs), "matched", sum(len(x["current"])==len(x["old"])==2 for x in runs))
        for arm in ("old", "current"):
            times = sorted(x[arm][0] for x in runs)
            p = lambda q: times[ceil(q * len(times))-1]
            print(arm, "setup, median/p95/p99/max", *(round(t, 3) for t in [median(x[arm][1] for x in runs), median(times), p(.95), p(.99), p(1)]), "late", sum(t > 50 for t in times), "timeout", sum(len(x[arm])==3 for x in runs), "success",sum(x[arm][0]<=50 and len(x[arm])==2 for x in runs))
        print("mean gap bp", round(mean(x["gap"] for x in runs if x["gap"] is not None), 4))

standalone = default.with_name("fresh17standalone.ndjson")
runs = [json.loads(line) for line in (Path(sys.argv[2]) if len(sys.argv)>2 else standalone).read_text().splitlines()]
for mode in ("plain","loaded"):
    for arm in ("direct","prepared"):
        data = [r for r in runs if r["mode"]==mode and r["arm"]==arm and "i" in r]
        print(arm, mode, "first call", data[0])
        data = [r for r in data if r["i"]]
        times = sorted(r["elapsed"] for r in data)
        ok = [r for r in data if r["source"]=="fresh"]
        print("256 steps", len(data), "prep", median([r["prep"] for r in data if "prep" in r] or [0]),
              "median/p95/p99/max", median(times), *(times[ceil(p*len(times))-1] for p in (.95,.99,1)),
              "success", sum(r["elapsed"]<=50 for r in ok), "timeout", len(data)-len(ok),
              "mean bp", mean(r["gap"] for r in ok))
