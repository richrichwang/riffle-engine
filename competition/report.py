"""Validate duplicate matches and report paired effect sizes in big blinds / 100 hands."""

import argparse
from collections import defaultdict
import json
from pathlib import Path
import random
import statistics as stats

MODES = ["match", "finish", "risk", "chips", "reply", "reply-chips", "risk-chips", "lowest", "uniform", "guard", "line", "horizon", "blend", "trained", "trained-chips", "hybrid", "selective", "priced", "clustered", "cluster-safe", "calibrated", "legacy", "ensemble", "field", "candidate", "candidate-priced", "search", "search-candidate"]


def confidence(observations):
    """Bootstrap whole deal seeds. Descriptive only, especially with few seeds."""
    rng = random.Random(17)
    n = len(observations)
    samples = sorted(sum(rng.choices(observations, k=n)) / n for _ in range(10000))
    return f"{stats.mean(observations):+.1f} [{samples[249]:+.1f}, {samples[9749]:+.1f}]"


def summarize(rows):
    games = defaultdict(lambda: defaultdict(dict))
    digests = {}
    clocks = defaultdict(list)
    count = 0
    for row in rows:
        mode, seed, seat, opponent = (row[k] for k in ("mode", "seed", "seat", "opponent"))
        key = (opponent, mode)
        if (digests.setdefault(seed, row["deals"]) != row["deals"]
                or seat not in (0, 1) or seat in games[key][seed]
                or row["hands"] != 1000 or len(row["seconds"]) != 2
                or any(not 0 <= elapsed < 60 for elapsed in row["seconds"])
                or row["actions"][0].get("D") != row["actions"][1].get("D")):
            raise ValueError(f"inconsistent match {key}, seed {seed}, seat {seat}")
        games[key][seed][seat] = row["chips"]
        clocks[key].append(row["seconds"][0])
        count += 1
    if count == 0:
        raise ValueError("empty match log")

    values = {}
    print("| Opponent | Mode | Seeds | Match W/D/L | bb/100 [95% bootstrap] | Max Riffle s |")
    print("|---|---|---:|---:|---:|---:|")
    for key in sorted(games, key=lambda k: (k[0], MODES.index(k[1]))):
        opponent, mode = key
        outcomes = games[key]
        if any(len(pair) != 2 for pair in outcomes.values()):
            raise ValueError(f"incomplete pair for {key}")
        scores = [x for pair in outcomes.values() for x in pair.values()]
        win = sum(x > 0 for x in scores)
        draw = scores.count(0)
        loss = len(scores) - win - draw
        # Each seat contributes 1000 hands at two chips per big blind.
        paired = {seed: sum(pair.values()) / 40 for seed, pair in outcomes.items()}
        values[key] = paired
        print(f"| {opponent} | {mode} | {len(outcomes)} | {win}/{draw}/{loss} | "
              f"{confidence([paired[s] for s in sorted(paired)])} | {max(clocks[key]):.2f} |")
    print(f"\n{count} matches, {1000 * count:,} hands, {len(digests)} independent deal seeds.")
    for (opponent, mode), control in values.items():
        target = "match" if mode in ("risk", "reply", "line", "horizon", "blend", "trained", "hybrid", "selective", "priced", "clustered", "cluster-safe", "calibrated", "legacy", "ensemble", "field") else "chips"
        if mode in ("lowest", "uniform", "guard", "risk", "risk-chips", "reply", "reply-chips", "line", "horizon", "blend", "trained", "trained-chips", "hybrid", "selective", "priced", "clustered", "cluster-safe", "calibrated", "legacy", "ensemble", "field") and (opponent, target) in values:
            base = values[opponent, target]
            if control.keys() != base.keys():
                raise ValueError("ablation must use the same seeds")
            if mode in ("guard", "risk", "risk-chips", "reply", "reply-chips", "line", "horizon", "blend", "trained", "trained-chips", "hybrid", "selective", "priced", "clustered", "cluster-safe", "calibrated", "legacy", "ensemble", "field"):
                delta = [control[seed] - base[seed] for seed in sorted(base)]
                label = f"{mode} minus {target}"
            else:
                delta = [base[seed] - control[seed] for seed in sorted(base)]
                label = f"chips minus {mode}"
            print(f"\n{opponent} {label} in bb/100 {confidence(delta)}.")


def audit(rows, replay):
    """Verify deterministic replays and isolate large commitments by street."""
    def key(row):
        return tuple(row[field] for field in ("opponent", "mode", "seed", "seat"))
    original = {key(row): row for row in rows}
    seen = set()
    results = defaultdict(lambda: [0, 0, 0])
    for case in replay:
        k = key(case)
        if k in seen or k not in original:
            raise ValueError(f"unmatched or repeated replay {k}")
        seen.add(k)
        if any(case[field] != original[k][field] for field in ("hands", "chips", "deals", "actions")):
            raise ValueError(f"replay changed game {k}")
        detail = case["half_stack"]
        for field in ("hands", "chips"):
            if case[field] != sum(entry[field] for entry in detail.values()):
                raise ValueError(f"breakdown does not sum to {field}")
        for group, entry in detail.items():
            row = results[(k[0], k[1], k[2], group)]
            row[0] += entry["hands"]
            row[1] += entry["chips"]
            if group == "6-call":
                row[2] += entry["if_folded"]
    if not seen or any((*k[:3], 1 - k[3]) not in seen for k in seen):
        raise ValueError("incomplete replay")
    print("\n| Opponent | Mode | Seed | First half-stack commitment | Hands | Net chips | If folded |")
    print("|---|---|---:|---|---:|---:|---:|")
    for group in sorted(results):
        count, chips, fold = results[group]
        outcome = fold if group[-1] == "6-call" else "—"
        print("| " + " | ".join(map(str, [*group, count, chips, outcome])) + " |")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("log", type=Path, nargs="+")
    parser.add_argument("--replay", type=Path, help="compare a --breakdown replay to the log")
    args = parser.parse_args()
    rows = [json.loads(line) for file in args.log for line in file.read_text().splitlines()]
    summarize(rows)
    if args.replay:
        audit(rows, map(json.loads, args.replay.read_text().splitlines()))
