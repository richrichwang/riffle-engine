"""Summarize the published Riffle 1.6 logs using the Python standard library."""
import json
from pathlib import Path
from statistics import mean, median

def load(name):
    path = Path(__file__).resolve().parents[1] / "research" / "solver" / (name + ".ndjson")
    return [json.loads(line) for line in path.read_text().splitlines()]

release = load("stable16")
fixed = {r["name"]: r for r in release if r["mode"] == "fixed"}
old = [{r["name"]: r[k]["exploitability"] for r in load(f) if r["mode"] == "fixed"}
       for f, k in [("wide16", "compact"), ("wide15", "predictive")]]
for mode in ["fixed", "timed", "prefix"]:
    rows = load("stable16prefix") if mode == "prefix" else [r for r in release if r["mode"] == mode]
    edges = [r["replay"]["edge"] for r in rows]
    print(mode, "positive", sum(v > 0 for v in edges), "mean", mean(edges), "median", median(edges),
          "lower gap", sum(r["stable"]["exploitability"] < r["peer"]["exploitability"] for r in rows))
    print("board, budget, steps, gaps, edge (chips per seat)")
    for r in rows:
        a, b = r["stable"], r["peer"]
        print(r["config"]["board"], r.get("budget", "-"), a["iterations"], b["iterations"],
              round(a["exploitability"], 4), round(b["exploitability"], 4), round(r["replay"]["edge"], 5))
gaps = []
for n, r in fixed.items():
    if r["config"].get("turn"):
        gaps.append([x[n] for x in old] + [r["stable"]["exploitability"]])
        print(n, "compact / predictive / packed", *[round(g, 5) for g in gaps[-1]])
print("mean flop gaps", *map(mean, zip(*gaps)))
for suffix, other in [("short","peer"), ("long","peer"), ("modes","compact"), ("modes","full")]:
    sample = load("stable16" + suffix)
    print(suffix, "stable /", other, "by game, steps, median ms, clock / training / setup / peak RSS ratios")
    ratios = []
    for n in sorted({r["name"] for r in sample}):
        group = [r for r in sample if r["name"] == n]
        def med(field, version):
            return median(r[field] for r in group if r["version"] == version)
        ratios.append([med(f,"stable") / med(f,other) for f in ("clock","training","setup","peakKiB")])
        print(n,group[0]["steps"], round(med("clock","stable")), round(med("clock",other)),
              *[round(x, 4) for x in ratios[-1]])
    print("faster", sum(x[0]<1 for x in ratios), "median", *map(median, zip(*ratios)))
for row in load("stable16precision") + load("stable16loss"):
    print(row["board"],row["averaging"],row.get("exploitability",row.get("riffleGap")))
