"""Riffle and poker-flopsolve matched memory study, one fresh process per cell."""
import json
import sys
from pathlib import Path
from statistics import median

folder = Path(__file__).resolve().parents[1] / "research" / "solver"


if len(sys.argv) not in (1, 3):
    raise SystemExit("Usage: python3 scripts/memory17report.py [run.ndjson layout.ndjson]")


def records(suffix):
    path = (Path(sys.argv[2 if suffix else 1]) if len(sys.argv) == 3
            else folder / ("memory17" + suffix + ".ndjson"))
    return list(map(json.loads, path.read_text().splitlines()))


rows = records("")
layout = records("layout")
assert len(rows) == 40 and len(layout) == 10
games = []
for census in layout:
    name = census["name"]
    p, a, b, s = [
        next(r for r in rows if r["name"] == name and r["version"] == v)
        for v in ("peer", "1.6.0", "1.7.0", "small")
    ]
    assert p["trainingBytes"] == census["leaders"] + census["forcedPeer"]
    assert a["trainingBytes"] == sum(census[k] for k in (
        "leaders", "privateAliases", "riverPadding", "extraTurns"
    ))
    assert b["trainingBytes"] == sum(census[k] for k in (
        "leaders", "preRiverAliases", "leaderPadding", "extraTurns"
    ))
    assert s["trainingBytes"] == b["trainingBytes"] - census["riverCells"] * 2
    games.append((p, a, b, s))


def value(row, phase):
    # Cumulative high-water resident sizes through each phase. For retained
    # measurements use current RSS immediately after requesting collection.
    index = int(phase in ("held", "detached"))
    return row["phases"][phase][index] / 1024


def table(spec):
    for p, a, b, s in games:
        cells = [value((p, a, b, s)[who], phase) for who, phase in spec]
        print("| " + p["board"] + " | " + " | ".join(f"{v:.1f}" for v in cells) + " |")


print("1.6 scored, 1.6 returned, 1.7 scored, 1.7 returned, 1.7 small returned, peer returned")
table([(1, "scored"), (1, "returned"), (2, "scored"), (2, "returned"), (3, "returned"),
       (0, "returned")])
print("Held peer, 1.6, 1.7, 1.7 release peak, 1.7 detached, small held, small detached")
table([(0, "held"), (1, "held"), (2, "held"), (2, "released"), (2, "detached"),
       (3, "held"), (3, "detached")])
for phase in ("solved", "scored", "returned", "held", "released", "detached"):
    baseline = {"released": "returned", "detached": "held"}.get(phase, phase)
    ratios = [(value(a, baseline) / value(p, baseline), value(b, phase) / value(p, baseline),
               value(b, phase) / value(a, baseline), value(s, phase) / value(p, baseline),
               value(s, phase) / value(b, phase)) for p, a, b, s in games]
    print(phase, "1.6/peer, 1.7/peer, 1.7/1.6, small/peer, small/1.7 median ratios",
          *[round(median(col), 5) for col in zip(*ratios)],
          "1.7 below peer", sum(r[1] < 1 for r in ratios),
          "1.7 below 1.6", sum(r[2] < 1 for r in ratios),
          "small below peer", sum(r[3] < 1 for r in ratios))
for street in ("turn", "flop"):
    pairs = [(p, b) for p, a, b, s in games if street in p["name"]]
    print(street, "1.7 vs peer, medians of peak ratios, then differences (MiB) in peak,"
          " training vectors, linear memory and JS heap at return")
    print(*[round(median(col), 5) for col in zip(*[
        (value(b, "returned") / value(p, "returned"),
         value(b, "returned") - value(p, "returned"),
         (b["trainingBytes"] - p["trainingBytes"]) / 2**20,
         (b["bytes"] - p["bytes"]) / 2**20,
         (b["phases"]["returned"][2] - p["phases"]["returned"][2]) / 1024)
        for p, b in pairs
    ])])
print("Small sums minus default at three steps. EV refers to OOP self-play in chips.")
for p, a, b, s in games:
    print(f"| {p['board']} | {s['ev'] - b['ev']:+.6f} | {s['gap'] - b['gap']:+.6f} |")
for field in ("ev", "gap"):
    diffs = [s[field] - b[field] for p, a, b, s in games]
    print(field, "median absolute delta", median(map(abs, diffs)), "max absolute delta",
          max(map(abs, diffs)), "negative count", sum(x < 0 for x in diffs))

for key in ("leaders", "privateAliases", "riverPadding", "extraTurns", "forcedPeer", "leaderPadding", "preRiverAliases"):
    print(key, sum(c[key] for c in layout))
print("Training bytes across all ten games peer, 1.6, 1.7, small",
      *[sum(r["trainingBytes"] for r in col) for col in zip(*games)])
print("Median fraction of 1.6 excess peak added after scoring", median(
    (value(a, "returned") - value(a, "scored")) / (value(a, "returned") - value(p, "returned"))
    for p, a, b, s in games
))
