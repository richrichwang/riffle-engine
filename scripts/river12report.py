"""Summarize each panel. Input amounts are chips, reported edges are bp of pot."""

import json
import random
import sys
from collections import defaultdict
from statistics import fmean, median


def section(path):
    with open(path) as src:
        h, *rows = map(json.loads, src)
    names = h["names"]
    boards = defaultdict(list)
    for r in rows:
        boards[r["name"], r["board"]].append(r)
        for i, s in enumerate(r["scores"]):
            assert s["name"] == names[i]
            if h["budgetMs"]:
                assert s["clockMs"] >= h["budgetMs"]
            else:
                assert s["iterations"] == h["iterations"]
            for j, e in enumerate(s["edges"]):
                opp = r["scores"][j]
                assert -s["gap"] - 1e-8 <= e <= opp["gap"] + 1e-8
                assert abs(e + opp["edges"][i]) < 1e-8
    for rr in boards.values():
        assert sorted(r["round"] for r in rr) == list(range(1, h["rounds"]+1))
    assert {t["pot"] for t in h["templates"]} == {100}
    groups = [[j for j, key in enumerate(boards) if key[0] == c["name"]]
              for c in h["templates"]]
    assert set(map(len, groups)) == {4 if h["large"] else 8}

    # Resample boards, keeping paired scores together and preserving the
    # number of boards in each range/stack template. Never resample hands.
    rng = random.Random(54116)
    indices = [[rng.choice(g) for g in groups for _ in g] for _ in range(10_000)]

    def bootstrap(values):
        samples = sorted(sum(values[i] for i in sample) / len(boards) for sample in indices)
        return tuple(round(samples[k], 6) for k in (250, 9749))

    def measure(fn):
        return [100*fmean(fn(r["scores"]) for r in rr) for rr in boards.values()]

    def gap(i):
        return measure(lambda scores: scores[i]["gap"])

    def edge(i, j):
        return measure(lambda scores: scores[i]["edges"][j])

    def summary(label, v):
        low, high = bootstrap(v)
        print(f"{label} {fmean(v):.6f} bp [{low:.6f}, {high:.6f}], "
              f"positive {sum(x > 0 for x in v)}/{len(v)}, median {median(v):.6f}, "
              f"worst {min(v):.6f} {list(boards)[v.index(min(v))]}")

    print(path, len(boards), "boards,", len(rows), "runs,",
          sum(v[0]["deals"] for v in boards.values()), "deals")
    for field in ("decisions", "terminals", "infosets"):
        values = [r["tree"][field] for r in rows]
        print(field, min(values), max(values))
    for i, name in enumerate(names):
        scores = [r["scores"][i] for r in rows]
        times = [s["clockMs"] for s in scores]
        print(name, "gap %.6f bp" % fmean(gap(i)),
              "clock mean/median/max %.3f %.3f %.3f ms" % (fmean(times), median(times), max(times)),
              "total %.3f ms" % fmean(s["ms"] for s in scores),
              "iterations %.1f" % fmean(s["iterations"] for s in scores),
              "max readback error %.3g chips" % max(s["error"] for s in scores))

    if h.get("safeguard"):
        chosen = [r["scores"][1] for r in rows]
        print("earlier checkpoints selected", sum(s["policyIteration"] < s["iterations"] for s in chosen),
              "out of", len(rows))
    if h["budgetMs"]:
        # Preserve equal board weights. Exclude a trial for every solver
        # together whenever any member overruns the target by >10%.
        clean = {k: [r for r in runs if all(s["clockMs"] <= 1.1*h["budgetMs"]
                                              for s in r["scores"])]
                 for k, runs in boards.items()}
        over = [(r["board"], r["round"], s["name"], s["iterations"], s["clockMs"])
                for r in rows for s in r["scores"] if s["clockMs"] > h["budgetMs"]*1.1]
        print("overruns >10%", over)
        if all(clean.values()):
            print("paired trials retained", sum(map(len, clean.values())))
            for i in (0, 1):
                for j in (2, 3, 4):
                    filtered = [100*fmean(r["scores"][i]["edges"][j] for r in rr)
                                for rr in clean.values()]
                    typical = [100*median(r["scores"][i]["edges"][j] for r in rr)
                               for rr in boards.values()]
                    print(names[i], "vs", names[j],
                          "mean excluding paired overruns %.6f" % fmean(filtered),
                          "mean of within-board medians %.6f" % fmean(typical))
            print("gap excluding paired overruns", {
                name: round(fmean(100*fmean(r["scores"][i]["gap"] for r in rr)
                                   for rr in clean.values()), 6)
                for i, name in enumerate(names)})
        else:
            print("no complete overlap after overrun exclusion")
    summary("gap change", [a-b for a, b in zip(gap(1), gap(0))])
    summary("new vs old", edge(1, 0))
    for j in range(2, len(names)):
        summary("old vs " + names[j], edge(0, j))
        summary("new vs " + names[j], edge(1, j))
        change = [a-b for a, b in zip(edge(1, j), edge(0, j))]
        summary("edge change", change)
        for key, v in zip(boards, edge(1, j)):
            if v < 0:
                print("negative board", key, "%.6f" % v, "trials",
                      [round(100*r["scores"][1]["edges"][j], 6) for r in boards[key]])
        for t, g in zip(h["templates"], groups):
            print(t["name"], "old/new", *(round(fmean(edge(i, j)[k] for k in g), 6)
                                            for i in (0, 1)))
        if names[j] == "f64":
            continue
        for name in names[:2]:
            parts = defaultdict(float)
            for r in rows:
                d = next(p for p in r["attribution"]
                         if p["name"] == name and p["vs"] == names[j])
                for key, value in d["totals"].items():
                    parts[key] += 100*value / len(rows)
            assert abs(sum(parts.values())-fmean(edge(names.index(name), j))) < 1e-6
            print(name, {k: round(v, 6) for k, v in sorted(parts.items())})
        if h["budgetMs"]:
            continue
        by_node, gains, shifts = defaultdict(float), defaultdict(float), defaultdict(float)
        for r in rows:
            p = next(x for x in r["changes"] if x["vs"] == names[j])
            for key, value in p["byNode"].items():
                by_node[key] += 100*value / len(rows)
            for key, (gain, shift) in p["byAction"].items():
                gains[key] += 100*gain / len(rows)
                shifts[key] += 100*shift / len(rows)
        assert abs(sum(by_node.values())-fmean(change)) < 1e-6
        assert abs(sum(gains.values())-fmean(change)) < 1e-6
        print("net change", {k: round(v, 6) for k, v in sorted(by_node.items())})
        print("largest changes in bp and percentage points of joint action mass")
        for key in sorted(gains, key=lambda k: -abs(gains[k]))[:8]:
            print(f"  {key}: {gains[key]:+.6f} {shifts[key]:+.8f}")


for filename in sys.argv[1:] or [f"research/solver/river12-{panel}-{mode}.ndjson"
                                 for panel in ("old", "large") for mode in ("fixed", "time", "unguarded")]:
    section(filename)
