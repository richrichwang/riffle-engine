"""Audit paired River of Blood logs, then resample complete duplicate seeds."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import random
import re
from statistics import mean

MODES = ["match", "chips", "baseline", "no-probe", "no-counter", "old-pre"]


def confidence(xs):
    rng = random.Random(14)
    n = len(xs)
    samples = sorted(sum(rng.choices(xs, k=n)) / n for _ in range(10000))
    return f"{mean(xs):+.1f} [{samples[249]:+.1f}, {samples[9749]:+.1f}]"


def audit(rows):
    games = defaultdict(dict)
    deals = {}
    for row in rows:
        seed, seat, mode = row["seed"], row["seat"], row["mode"]
        key = seed, seat
        if (mode not in MODES or seat not in (0, 1) or key in games[mode]
                or row["hands"] != 1000 or not isinstance(row["chips"], int)
                or len(row["seconds"]) != 2 or any(not 0 <= t < 30 for t in row["seconds"])
                or not 0 <= row["rank_mismatches"] <= row["showdowns"] <= row["hands"]
                or not re.fullmatch("[0-9a-f]{64}", row["deals"])
                or deals.setdefault(seed, row["deals"]) != row["deals"]
                or len(row["actions"]) != 2
                or any(not set(a) <= set("KRCF") for a in row["actions"])
                or sum(a.get("F", 0) for a in row["actions"]) + row["showdowns"] != 1000):
            raise ValueError(f"bad match in {mode}, seed {seed}, seat {seat}")
        games[mode][key] = row
    if not games or len(set(deals.values())) != len(deals):
        raise ValueError("no seeds or repeated deck stream")
    expected = {(seed, seat) for seed in deals for seat in (0, 1)}
    if any(group.keys() != expected for group in games.values()):
        raise ValueError("incomplete duplicates")
    return games, sorted(deals)


def summarize(rows, replay=None):
    games, seeds = audit(rows)
    if replay is not None:
        checks, _ = audit(replay)
        for mode, entries in checks.items():
            for key, entry in entries.items():
                ref = games[mode][key]
                if ref.keys() != entry.keys() or any(
                        entry[k] != ref[k] for k in entry if k != "seconds"):
                    raise ValueError(f"replay mismatch {mode} {key}")

    print("| Policy | Seeds | W / D / L | bb/100 [95% interval] | Showdowns | Rank mismatches "
          "| Max seconds, Riffle / guest |")
    print("| --- | ---: | ---: | ---: | ---: | ---: | ---: |")
    results = {}
    for mode in MODES:
        if mode not in games:
            continue
        entries = games[mode]
        scores = [row["chips"] for row in entries.values()]
        wins, draws = sum(x > 0 for x in scores), scores.count(0)
        outcomes = f"{wins} / {draws} / {len(scores)-wins-draws}"
        # Each seed covers two 1,000-hand matches at 2 chips per big blind.
        values = [(entries[s, 0]["chips"] + entries[s, 1]["chips"]) / 40 for s in seeds]
        results[mode] = values
        showdowns = sum(row["showdowns"] for row in entries.values())
        mismatches = sum(row["rank_mismatches"] for row in entries.values())
        clocks = [max(row["seconds"][i] for row in entries.values()) for i in (0, 1)]
        print(f"| {mode} | {len(seeds)} | {outcomes} | {confidence(values)} | {showdowns} "
              f"| {mismatches} | {clocks[0]:.2f} / {clocks[1]:.2f} |")
    contrasts = [("match", name) for name in MODES[2:]] + [("old-pre", "baseline")]
    for left, right in contrasts:
        if left in results and right in results:
            diff = [a-b for a, b in zip(results[left], results[right])]
            print(f"{left} minus {right}, bb/100 {confidence(diff)}")


def read(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("log", type=Path)
    parser.add_argument("--replay", type=Path)
    args = parser.parse_args()
    summarize(read(args.log), read(args.replay) if args.replay else None)
