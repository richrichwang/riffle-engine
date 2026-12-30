"""Reconcile archived solver outputs and ablations using standard Python."""
import json
import sys
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[1] / "research" / "solver"


def rows(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


games, timed, fixed = {}, {}, {}
for source in ("blind", "dedicated", "menu"):
    for game in json.loads((ROOT / (source + "20-games.json")).read_text()):
        key = "m" + str(game["id"]) if source == "menu" else game["id"]
        games[key] = game.get("config", game)
    for row in rows(ROOT / (source + "20.ndjson")):
        key = "m" + str(row["id"]) if source == "menu" else row["id"]
        if key not in games:
            continue
        pair = (row.get("riffle", row.get("native")), row.get("open", row.get("peer")))
        if row["mode"] == "fixed" and row.get("threads", 1) == 1:
            fixed[key] = pair
        elif row["mode"] == "timed":
            timed[key, row.get("threads", 1)] = pair
assert len(games) == len(fixed) == 18 and len(timed) == 30

records = rows(Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "accuracy21.ndjson")
assert len(records) == 229
results = {}
for r in records:
    key = r["id"]
    pot = games[key]["pot"]
    assert abs(sum(r["ev"]) - pot) < 0.0001
    assert abs((pot - sum(r["floorEV"])) / 2 - r["exploitability"]) < 0.0001
    assert all(e + 0.0001 >= f for e, f in zip(r["ev"], r["floorEV"]))
    ident = key, r["arm"], r["iterations"]
    assert ident not in results
    results[ident] = r


def gap(r):
    return r["exploitability"]


for arm in ("base", "full", "plain", "cubic", "sharp", "taper", "double"):
    ratios, memory = [], []
    wins = 0
    for k, (base, peer) in fixed.items():
        n = base["iterations"]
        compact = results[k, "base", n]
        assert abs(gap(compact) - gap(base)) < 0.001
        result = results[k, arm, 2 * n if arm == "double" else n]
        ratios.append(gap(result) / gap(compact))
        memory.append(result["peakKiB"] / compact["peakKiB"])
        wins += int(gap(result) < gap(peer))
    print(arm, "lower than compact", sum(t < 1 for t in ratios), "lower than peer", wins,
          "median gap and RSS ratios", round(median(ratios), 5), round(median(memory), 5))

changes, costs = [], []
for (k, t), (base, peer) in timed.items():
    n = base["iterations"]
    damped = results[k, "half" + str(t), n]
    changes.append(100 * (gap(damped) / gap(base) - 1))
    if t == 1 or gap(base) > gap(peer):
        saved = results[k, "guard" + str(t), n]
        assert all(x + 0.0001 >= y for x, y in zip(saved["floorEV"], base["floorEV"]))
        if n > 64:
            costs.append(saved["peakKiB"] / damped["peakKiB"])
    if n >= 512:
        saved = results[k, "guardHalf" + str(t), n]
        assert all(x + 0.0001 >= y for x, y in zip(saved["floorEV"], damped["floorEV"]))
    print(k, t, n, "gap before/after", round(gap(base), 6), round(gap(damped), 6))
for r in records:
    if "selected" not in r or all(n == r["iterations"] for n in r["selected"]):
        continue
    for seat, n in enumerate(r["selected"]):
        source = results[r["id"], "verify" + r["arm"], n]
        assert abs(source["floorEV"][seat] - r["floorEV"][seat]) < 0.0001
changed = [v for v in changes if abs(v) > 0.00001]
print("damped", sum(t < 0 for t in changed), "lower,", sum(t > 0 for t in changed), "higher,",
      len(changes) - len(changed), "unchanged, median change among changed", median(changed))
print("median guard to damped peak RSS ratio when a checkpoint ran", median(costs))
