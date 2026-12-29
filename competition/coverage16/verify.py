"""Check a matched flag experiment. No opponent code is run."""
import argparse
from collections import Counter
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from report import confidence, summarize

DATA = HERE.parents[1] / "research/solver/coverage16.ndjson"
VARIANTS = ("published", "paired")


def check(condition, message):
    if not condition:
        raise ValueError(message)


def verify(rows, first=16001, pairs=5):
    seeds = range(first, first + pairs)
    expected = {(s, v, seat) for s in seeds for v in VARIANTS for seat in (0, 1)}
    observed = {(r["seed"], r["variant"], r["seat"]) for r in rows}
    check(pairs >= 1 and len(rows) == len(expected) and observed == expected,
          "need exactly one complete record for each variant, seed and seat")
    check(len({r["deals"] for r in rows}) == pairs, "repeated deal sequence")
    for row in rows:
        check(row["opponent"] == "10" and row["mode"] == "match", "wrong participants")
        check(set(row["coverage"]) == set("023456"), "missing street")
        check(all(k in ("hits", "misses") and type(v) is int and v >= 0
                  for c in row["coverage"].values() for k, v in c.items()), "invalid counts")
        check(all(not row["coverage"][s].get("hits") for s in "23"),
              "unexpected strategy key in discard phase")
        check(row["variant"] != "published" or
              all(not row["coverage"][s].get("hits") for s in "456"),
              "unexpected unmodified post-discard hit")
    # Also check zero timeouts, equal deal digests across both variants and seats,
    # player discard counts, both clocks, match size and uniqueness of each leg.
    summarize([{**r, "opponent": r["variant"]} for r in rows])
    results = {}
    for name in VARIANTS:
        group = [r for r in rows if r["variant"] == name]
        results[name] = [sum(r["chips"] for r in group if r["seed"] == s) for s in seeds]
        print(name, "Riffle chips", sum(results[name]), "after", len(group) * 1000, "hands")
        for streets in ("0", "23", "4", "5", "6", "456", "023456"):
            counts = Counter()
            for row in group:
                for street in streets:
                    counts.update(row["coverage"][street])
            n, hits = counts.total(), counts["hits"]
            print(streets, f"{hits}/{n}", f"{hits/n:.2%}" if n else "n/a")
        print("Maximum Camello clock used", max(r["seconds"][1] for r in group))
    print("Deal seed, Riffle chips across both seats against unmodified, corrected, delta")
    deltas = []
    for seed, a, b in zip(seeds, results["published"], results["paired"]):
        deltas.append((b - a) / 40)
        print(seed, a, b, b - a)
    print("Change in Riffle return, corrected minus unmodified, bb/100", confidence(deltas))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("log", nargs="?", type=Path, default=DATA)
    parser.add_argument("--seed", type=int, default=16001)
    parser.add_argument("--pairs", type=int, default=5)
    args = parser.parse_args()
    verify(list(map(json.loads, args.log.read_text().splitlines())), args.seed, args.pairs)
