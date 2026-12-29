"""Print Riffle 1.4 results. Run from the repository root with Python 3."""
import json
from collections import defaultdict
from statistics import median
from river13report import root, mean, interval


def rows(name):
    return [json.loads(s) for s in (root / f"river14-{name}.ndjson").read_text().splitlines()]


def bp(xs):
    return round(100 * mean(xs), 5)


def report(label):
    h, *data = rows(label)
    by_board = defaultdict(list)
    for r in data:
        by_board[r["name"], r["board"]].append(r["scores"])
    assert len(by_board) == 24 and all(len(rs) == h["rounds"] for rs in by_board.values())
    print(label, sum(r["deals"] for r in data if r["round"] == 1), "deals")
    print({k: (min(r["tree"][k] for r in data), max(r["tree"][k] for r in data))
           for k in data[0]["tree"]})
    for i, name in enumerate(h["names"]):
        scores = [r["scores"][i] for r in data]
        clocks = [s["clockMs"] for s in scores]
        print(name, "gap", bp(s["gap"] for s in scores), "steps", round(mean(s["iterations"] for s in scores), 1),
              "clock ms median/max", round(median(clocks), 2), round(max(clocks), 2),
              "restores", sum(s.get("policyIteration", s["iterations"]) < s["iterations"] for s in scores))
    for i, j in [(0, 3), (1, 3), (1, 2), (1, 0)]:
        pairs = [(k[0], 100 * mean(rs[i]["edges"][j] for rs in group)) for k, group in by_board.items()]
        vals = [x for _, x in pairs]
        print(h["names"][i], "vs", h["names"][j], "edge", round(mean(vals), 5),
              "positive", sum(v > 0 for v in vals), "CI", interval(pairs),
              "min", round(min(vals), 5))
        if j == 3 and not h["budgetMs"]:
            print("ranges", {k: round(mean(x for t,x in pairs if t == k), 5) for k in sorted(set(t for t,_ in pairs))})
            changes = [a["totals"] for r in data for a in r["attribution"]
                       if a["name"] == h["names"][i] and a["vs"] == "numpy"]
            print({k: bp(r.get(k, 0) for r in changes) for k in sorted(set().union(*changes))})


if __name__ == "__main__":
    for panel in ("replay", "fixed", "time"):
        report(panel)
    for scores in zip(*(r["scores"] for r in rows("ablation")), strict=True):
        print(scores[0]["name"], sum(s["edge"] > 0 for s in scores),
              bp(s["edge"] for s in scores), bp(s["gap"] for s in scores))
    for t in sorted(set(r["t"] for r in rows("curve"))):
        data = [r for r in rows("curve") if r["t"] == t]
        print(t, sum(r["edges"][1] > 0 for r in data),
              bp(r["edges"][1] for r in data), [bp(r["gaps"][i] for r in data) for i in range(3)])
    for scores in zip(*(r["results"] for r in rows("lp")), strict=True):
        print(scores[0]["name"], bp(s["exploitability"] for s in scores))
