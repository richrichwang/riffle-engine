"""Rebuild the held-out cross-play and timing tables from machine-readable results."""
import json
import sys
from pathlib import Path
from statistics import mean, median

ROOT = Path(__file__).resolve().parent.parent / "research" / "solver"
source = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "unseen16.ndjson"
games = [json.loads(line) for line in source.read_text().splitlines()]
assert len(games) == 12
fixed = sorted([g for g in games if g["trial"] == "fixed"], key=lambda g: g["i"])
timed = sorted([g for g in games if g["trial"] == "timed"], key=lambda g: g["i"])
assert [r["i"] for r in fixed] == [r["i"] for r in timed] == list(range(6))
assert [r["config"] for r in fixed] == [r["config"] for r in timed]


def table(header, rows):
    print("| " + " | ".join(header) + " |")
    print("|---|" + "---:|" * (len(header) - 1))
    for row in rows:
        print("| " + " | ".join(str(v) for v in row) + " |")
    print()


def summarize(name, group):
    edges = [g["replay"]["edge"] for g in group]
    subset = [mean(edges[:i] + edges[i + 1:]) for i in range(len(group))]
    return [
        name,
        f"{sum(e > 0 for e in edges)}/{len(edges)}",
        f"{mean(edges):+.4f}",
        f"{median(edges):+.4f}",
        f"{min(subset):+.4f} to {max(subset):+.4f}",
        f"{sum(g['riffle']['exploitability'] < g['peer']['exploitability'] for g in group)}/{len(edges)}",
    ]


def detail(g):
    r, p = g["riffle"], g["peer"]
    return [
        g["config"]["board"],
        f"{r['iterations']} / {p['iterations']}",
        f"{r['clock']:.0f} / {p['clock']:.0f}",
        f"{r['exploitability']:.4f}",
        f"{p['exploitability']:.4f}",
        f"{g['replay']['edge']:+.4f}",
    ]


def layout(g):
    r, s = g["riffle"], g["replay"]
    return [
        g["config"]["board"],
        g["name"],
        f"{r['hands'][0]} / {r['hands'][1]}",
        f"{s['deals']:,}",
        f"{s['policies']:,}",
        f"{s['probabilities']:,}",
        r["averaging"],
    ]


table(["Limit", "Positive edge", "Mean", "Median", "Mean with one omitted", "Lower R gap"],
      [summarize("Fixed", fixed), summarize("4 seconds", timed)])
for rows in (fixed, timed):
    table(["Board", "Steps R / P", "Clock ms R / P", "Gap R", "Gap P", "EV edge"],
          [detail(g) for g in rows])
table(["Board", "Range", "Hands OOP / IP", "Legal pairs", "Decisions", "Probabilities", "Riffle mode"],
      [layout(g) for g in fixed])
for name, group in [("fixed", fixed), ("timed", timed)]:
    for street, rows in [("flop", group[:3]), ("turn", group[3:])]:
        print(name, street, summarize(street, rows))
print("Faster on fixed work", sum(g['riffle']['clock'] < g['peer']['clock'] for g in fixed))
print("Clock update difference", [g["riffle"]["iterations"] - g["peer"]["iterations"] for g in timed])
print("Largest observed overrun (ms)", max(g[k]["clock"] - g["budgetMs"] for k in
                                           ["riffle", "peer"] for g in timed))
