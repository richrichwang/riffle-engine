"""Run with Python 3 from the root. Edges and exploitability in bp of pot."""
import json
import random
import statistics as stats
from collections import defaultdict
from pathlib import Path

root = Path("research/solver")


def mean(rows):
    return stats.fmean(rows)


def interval(blocks):
    # Resample whole boards within each of the three equally represented ranges.
    rng = random.Random(133749013)
    groups = defaultdict(list)
    for key, value in blocks:
        groups[key].append(value)
    values = sorted(mean(x for group in groups.values()
                         for x in rng.choices(group, k=len(group))) for _ in range(10000))
    return round(values[249], 5), round(values[9749], 5)


def report(name):
    first, *rows = (json.loads(line) for line in (root / ("river13-" + name + ".ndjson")).read_text().splitlines())
    names = first["names"]
    groups = defaultdict(list)
    for row in rows:
        groups[(row["name"], row["board"])].append(row["scores"])
    assert len(groups) == (12 if first["large"] else 24)
    assert all(len(g) == first["rounds"] for g in groups.values())
    print(name, "deals", sum(r["deals"] for r in rows if r["round"] == 1))
    print("tree ranges", {k: (min(r["tree"][k] for r in rows), max(r["tree"][k] for r in rows))
                          for k in rows[0]["tree"]})
    for i, solver in enumerate(names):
        scores = [r["scores"][i] for r in rows]
        print(solver, "mean gap", round(100*mean(r["gap"] for r in scores), 5),
              "mean steps", round(mean(r["iterations"] for r in scores), 1),
              "median clock", round(stats.median(r["clockMs"] for r in scores), 2),
              "max clock", round(max(r["clockMs"] for r in scores), 2),
              "restores", sum(r.get("policyIteration", r["iterations"]) < r["iterations"] for r in scores))
    for j in [0, 2, 3, 4]:
        blocks = [(key[0], mean(x[1]["edges"][j]*100 for x in g)) for key, g in groups.items()]
        old = [mean(x[0]["edges"][j]*100 for x in g) for g in groups.values()]
        vals = [x for _, x in blocks]
        print("vs", names[j], "1.2", round(mean(old), 5), "1.3", round(mean(vals), 5),
              "positive", sum(x > 0 for x in vals), "CI", interval(blocks),
              "worst", list(groups)[vals.index(min(vals))], round(min(vals), 5))
        if j == 2:
            print("by range", {k: round(mean(v for t,v in blocks if t == k), 5)
                               for k in sorted(set(k for k, _ in blocks))})
            print("paired change interval", interval([(k, v-y) for (k,v),y in zip(blocks,old)]))


if __name__ == "__main__":
    for label in ["fixed","time","replay"]:
        report(label)
    stress = [json.loads(line) for line in (root/"river13-stress.ndjson").read_text().splitlines()]
    for flag in ("pilot","replay"):
        filtered = [r for r in stress if r[flag]]
        for i in range(3):
            data = [r["scores"][i] for r in filtered]
            print(flag, data[0]["name"], "count", len(data),
                  "positive", sum(x["vsF32"]>0 for x in data),
                  "mean edge", round(100*mean(x["vsF32"] for x in data), 5),
                  "mean gap", round(100*mean(x["gap"] for x in data), 5),
                  "worst gap", round(100*max(x["gap"] for x in data), 5))
