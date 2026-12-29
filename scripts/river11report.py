"""Summarize the river comparisons. Each board has equal weight across repeats."""
from collections import Counter, defaultdict
import json
import random
from statistics import fmean, median
import sys


def section(path):
    with open(path) as data:
        header, *records = map(json.loads, data)
    names = header["names"]
    boards = defaultdict(list)
    for record in records:
        boards[record["name"], record["board"]].append(record)
        assert [s["name"] for s in record["scores"]] == names
        for i, score in enumerate(record["scores"]):
            if header["budgetMs"]:
                assert score["clockMs"] >= header["budgetMs"]
            else:
                assert score["iterations"] == header["iterations"]
            assert score["clockMs"] <= score["ms"]
            for j, edge in enumerate(score["edges"]):
                opp = record["scores"][j]
                assert -score["gap"] - 1e-8 <= edge <= opp["gap"] + 1e-8
                assert abs(edge + opp["edges"][i]) < 1e-8
    for runs in boards.values():
        assert sorted(r["round"] for r in runs) == list(range(1, header["rounds"] + 1))
    groups = [[j for j, key in enumerate(boards) if key[0] == c["name"]]
              for c in header["templates"]]
    if header["budgetMs"]:
        assert list(map(len, groups)) == [8, 8, 8]

    def summarize(extract):
        return [fmean(extract(r) for r in rows) for rows in boards.values()]

    def gap(name):
        return summarize(lambda r: r["scores"][names.index(name)]["gap"])

    def edge(name, peer):
        return summarize(lambda r: r["scores"][names.index(name)]["edges"][names.index(peer)])

    def bootstrap(values):
        rng = random.Random(54116)
        samples = sorted(fmean(values[rng.choice(g)] for g in groups for _ in g)
                         for _ in range(10_000))
        return [round(samples[k], 8) for k in (250, 9749)]

    print(path, len(boards), "boards,", len(records), "runs,",
          sum(v[0]["deals"] for v in boards.values()), "deals")
    print("hands min/max", *[(min(r["hands"][p] for r in records),
                                max(r["hands"][p] for r in records)) for p in (0, 1)])
    print("adaptive seat exponents", Counter(k for r in records
          for k in r["scores"][0]["exponents"]))
    for i, name in enumerate(names):
        scores = [r["scores"][i] for r in records]
        times = [s["clockMs"] for s in scores]
        print(name, "gap %.9f" % fmean(gap(name)),
              "clock mean/median/max %.3f %.3f %.3f" % (fmean(times), median(times), max(times)),
              "total %.3f" % fmean(s["ms"] for s in scores),
              "iterations %.1f" % fmean(s["iterations"] for s in scores),
              "max readback error %.3g" % max(s["error"] for s in scores))
        if name in ("f32", "f64", "numpy"):
            continue
        for peer in ("f32", "f64", "numpy", "adaptive"):
            e = edge(name, peer)
            print("  vs", peer, "edge %.9f" % fmean(e), "positive", sum(x > 0 for x in e),
                  "lower gap", sum(x < y for x, y in zip(gap(name), gap(peer))),
                  "worst %.9f" % min(e), list(boards)[e.index(min(e))])
    for peer in ("f32", "f64", "numpy"):
        diff = [x - y for x, y in zip(edge("accelerated", peer), edge("adaptive", peer))]
        print(peer, "edge CI", bootstrap(edge("accelerated", peer)),
              "edge change %.9f" % fmean(diff), bootstrap(diff))
    print("gap change CI", bootstrap([x - y for x, y in
                                       zip(gap("accelerated"), gap("adaptive"))]))
    for j, group in enumerate(groups):
        print(header["templates"][j]["name"], "adaptive/accelerated edges vs f32",
              *(round(fmean(edge(p, "f32")[k] for k in group), 8)
                for p in ("adaptive", "accelerated")))
    for i, name in enumerate(names[:2]):
        parts = defaultdict(float)
        for r in records:
            for item in r["attribution"][i]["parts"]:
                path = item["path"]
                group = ("raise response" if "raise to" in path else
                         "OOP vs bet" if "check / bet" in path else
                         "IP vs bet" if "bet" in path else path)
                parts[group] += item["edge"] / len(records)
        assert abs(sum(parts.values()) - fmean(edge(name, "f32"))) < 1e-8
        print(name, {key: round(v, 9) for key, v in sorted(parts.items())})


for path in sys.argv[1:] or [f"research/solver/river11-{tag}.ndjson"
                            for tag in ("control", "time", "fixed")]:
    section(path)
