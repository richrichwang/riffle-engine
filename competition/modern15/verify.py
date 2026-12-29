"""Verify the shipped MIT matches and turn experiments. Python standard library only."""

import argparse
from collections import Counter
import json
import math
from pathlib import Path
from statistics import mean
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from report import confidence, summarize

DATA = HERE.parents[1] / "research/solver"


def load(file):
    return [json.loads(x) for x in file.read_text().splitlines()]


def check(condition, message):
    if not condition:
        raise ValueError(message)


def turns(path, averaging):
    rows = load(path)
    check(len(rows) == 18 and len({r["board"] for r in rows}) == 18, "need 18 different turns")
    check(Counter(r["name"] for r in rows) == {"BB vs BTN": 6, "BB vs CO": 6, "3-bet": 6},
          "wrong range panel")
    predictive = averaging == "predictive"
    for r in rows:
        check(r["iterations"] == 100 and r["actions"] == ["check", "bet 40", "bet 100"],
              "wrong root or budget")
        check(r["schedule"] == {
            "averaging": averaging, "backend": "wasm", "openingPrior": "balanced",
            "positivePower": 1.2 if predictive else 1.4, "averagePower": 5,
            "prediction": .25 if predictive else 0, "negativeRetention": .95 if predictive else .25,
            "retentionRamp": 32 if predictive else 0, "runoutsEvaluated": 48
        }, "unexpected solver settings")
        for name in ("mean", "potential", "policy"):
            result = r["results"][name]
            check(result["groups"] == 16 and 0 <= result["tv"] <= 1, "invalid grouping")
            for field in ("evCost", "floorCost"):
                check(math.isfinite(result[field]), "non-finite cost")
    print(f"\n{averaging}: EV cost, floor cost, TV, floor improvements over scalar, "
          "boards retaining 99% of both OOP values")
    for name in ("mean", "potential", "policy"):
        results = [r["results"][name] for r in rows]
        means = [mean(x[f] for x in results) for f in ("evCost", "floorCost", "tv")]
        better = sum(x["floorCost"] < r["results"]["mean"]["floorCost"]
                     for x, r in zip(results, rows))
        passed = sum(x["floorCost"] <= .01 * r["floor"] and x["evCost"] <= .01 * r["ev"]
                     for x, r in zip(results, rows))
        print(f"{name:10}", *(f"{x:.6f}" for x in means), better, passed)
    return [(r["name"], r["board"], r["hands"]) for r in rows]


def games(path):
    rows = load(path)
    summarize(rows)  # validates duplicate deals, seat pairing, clocks and discard consistency
    expected = {(key, mode, seed, seat)
                for key in ("8", "9", "10") for mode, count in [("match", 10), ("chips", 5)]
                for seed in range(15001, 15001 + count) for seat in (0, 1)}
    check({(r["opponent"], r["mode"], r["seed"], r["seat"]) for r in rows} == expected,
          "wrong seed coverage")
    by_seed = {r["seed"]: r["deals"] for r in rows}
    check(len(set(by_seed.values())) == len(by_seed), "repeated deal sequence")
    lookups = {"match": Counter(), "chips": Counter()}
    groups = {}
    for r in rows:
        if r["opponent"] == "10":
            check(r["cfr"]["hits"] > 0 and r["cfr"]["misses"] > 0, "invalid lookup counts")
            lookups[r["mode"]].update(r["cfr"])
        detail = r["half_stack"]
        for k in ("hands", "chips"):
            check(sum(x[k] for x in detail.values()) == r[k], "bad commitment breakdown")
        key = (r["opponent"], r["mode"])
        groups.setdefault(key, Counter()).update({
            "discards": r["actions"][0].get("D", 0), "chips": r["chips"],
            "at_risk": r["hands"] - detail["below-half"]["hands"],
            "at_risk_net": r["chips"] - detail["below-half"]["chips"]
        })
    for mode, counts in lookups.items():
        print(f"CFR hits in {mode}: {counts['hits']}/{counts.total()} "
              f"({counts['hits']/counts.total():.2%})")
    for key in sorted(groups):
        print(*key, dict(groups[key]))
    for opponent in ("8", "9", "10"):
        shifts = Counter()
        for mode, sign in [("match", -1), ("chips", 1)]:
            batch = [r for r in rows if r["opponent"] == opponent and
                     r["mode"] == mode and r["seed"] <= 15005]
            for r in batch:
                shifts[r["seed"]] += sign * r["chips"] / 40
            print(opponent, mode, "paired subset", sum(r["chips"] > 0 for r in batch), "wins,",
                  sum(r["actions"][0].get("D", 0) for r in batch), "discard rounds,",
                  sum(r["chips"] for r in batch), "chips")
        print(opponent, "chips minus match bb/100", confidence([shifts[s] for s in sorted(shifts)]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--matches", type=Path, default=DATA / "modern15-matches.ndjson")
    parser.add_argument("--refined", type=Path, default=DATA / "modern15-turn.ndjson")
    parser.add_argument("--predictive", type=Path, default=DATA / "modern15-predictive.ndjson")
    args = parser.parse_args()
    check(turns(args.refined, "refined") == turns(args.predictive, "predictive"),
          "turn panels differ")
    games(args.matches)
