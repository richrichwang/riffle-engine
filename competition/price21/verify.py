"""Audit the paired wager-price experiment. Requires only Python 3.10+."""

from collections import defaultdict
import json
from pathlib import Path
import statistics
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from report import confidence, summarize

OPPONENTS = ("4", "5")
CHIPS = ("chips", "guard", "risk-chips")
LOCK = ("match", "risk")
POLICIES = CHIPS + LOCK
SEEDS = {m: range(21101, 21109) if m in CHIPS else range(21017, 21021)
         for m in POLICIES}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def audit(rows):
    expected = {(opponent, mode, seed, seat)
                for opponent in OPPONENTS for mode in POLICIES for seed in SEEDS[mode]
                for seat in (0, 1)}
    grouped = defaultdict(list)
    digests = {}
    for row in rows:
        opponent, mode, seed, seat = key = tuple(row[k] for k in ("opponent", "mode", "seed", "seat"))
        require(key in expected, f"unexpected or duplicate observation {key}")
        expected.remove(key)
        digest = row["deals"]
        require(len(bytes.fromhex(digest)) == 32 and digests.setdefault(seed, digest) == digest,
                f"wrong private deal sequence {key}")
        for metric in ("hands", "chips"):
            require(sum(v[metric] for v in row["half_stack"].values()) == row[metric],
                    f"wrong commitment breakdown {key}")
        require(row["hands"] == 1000 and len(row["seconds"]) == 2 and
                all(0 <= t < 60 for t in row["seconds"]), f"wrong length or clock {key}")
        if mode != "match" or "metrics" in row:
            require(row["metrics"]["peak_kib"] > 0, f"missing RSS {key}")
        if mode in ("risk", "risk-chips"):
            m = row["metrics"]
            require(len(m["reveals"]) == 3 and all(n >= 0 for n in m["reveals"])
                    and sum(m["reveals"]) <= row["actions"][0].get("D", 0),
                    f"impossible reveal count {key}")
            require(0 <= m["extra_folds"] <= m["tested"] and
                    0 <= m["different_from_guard"] <= m["tested"] <= sum(row["actions"][0].values()),
                    f"impossible wager count {key}")
        grouped[opponent, mode].append(row)
    require(not expected, f"missing observations {sorted(expected)[:3]}")
    require(len(set(digests.values())) == len(digests), "duplicate deal sequences")
    return grouped


def show(rows):
    grouped = audit(rows)
    summarize(rows)
    print("\n| Opponent | Mode | Peak MiB | River calls | Call minus fold | Tests | Extra folds | Changed vs guard |")
    print("|---|---|---:|---:|---:|---:|---:|---:|")
    for opponent in OPPONENTS:
        for mode in POLICIES:
            games = grouped[opponent, mode]
            calls = [r["half_stack"]["6-call"] for r in games if "6-call" in r["half_stack"]]
            total = sum(c["hands"] for c in calls)
            delta = sum(c["chips"] - c["if_folded"] for c in calls)
            measured = [r["metrics"] for r in games if "metrics" in r]
            peak = f"{max(m['peak_kib'] for m in measured) / 1024:.2f}" if measured else "—"
            impact = [str(sum(m[k] for m in measured)) if mode in ("risk", "risk-chips") else "—"
                      for k in ("tested", "extra_folds", "different_from_guard")]
            print(f"| {opponent} | {mode} | {peak} | {total} | {delta:+} | {' | '.join(impact)} |")
    for opponent in OPPONENTS:
        print(f"\nOpponent {opponent}, risk-chips minus guard")
        games = grouped[opponent, "risk-chips"] + grouped[opponent, "guard"]
        rates = []
        for seed in SEEDS["guard"]:
            net = sum(r["chips"] * (1 if r["mode"] == "risk-chips" else -1)
                      for r in games if r["seed"] == seed)
            rates.append(net / 40)
        print(f"{confidence(rates)} bb/100, {sum(r > 0 for r in rates)} better, "
              f"{rates.count(0)} equal, {sum(r < 0 for r in rates)} worse")
        print("Per seed", " ".join(f"{x:+.3f}" for x in rates))
    print("Median game clock charge to Riffle in seconds", statistics.median(r["seconds"][0] for r in rows))


if __name__ == "__main__":
    files = [Path(name) for name in sys.argv[1:]] or [HERE / "matches.ndjson"]
    show([json.loads(line) for path in files for line in path.read_text().splitlines()])
