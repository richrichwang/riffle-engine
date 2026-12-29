"""Validate seat pairing and summarize Riffle payoffs without Java or downloads."""
import json
from pathlib import Path
import random
import re
import sys


def read(path):
    rows = [json.loads(line) for line in Path(path).read_text().splitlines()]
    validate(rows)
    return rows


def validate(rows):
    if not rows or len(rows) % 2:
        raise ValueError("Expected complete seat pairs")
    seen = set()
    decks = set()
    for a, b in zip(rows[::2], rows[1::2]):
        if (a["seed"] != b["seed"] or a["seed"] in seen or a["seat"] != 0 or b["seat"] != 1
                or a["deals"] != b["deals"] or a["deals"] in decks
                or not re.fullmatch(r"[a-f0-9]{64}", a["deals"])):
            raise ValueError("Mismatched, duplicate or malformed pair")
        seen.add(a["seed"])
        decks.add(a["deals"])
    for row in rows:
        n = row["hands"]
        if (n <= 0 or n != rows[0]["hands"] or abs(row["chips"]) > 200*n
                or row["rejected"] != [0, 0]
                or len(row["decisions"]) != 2 or len(row["discards"]) != 2
                or min(row["peerKeyMisses"], row["peerFallbacks"]) < 0):
            raise ValueError("Incomplete or invalid match")
        for actions, draws in zip(row["decisions"], row["discards"]):
            if actions <= 0 or not 0 <= draws <= min(actions, 2*n):
                raise ValueError("Decision or discard counts out of range")


def score(values):
    return [sum(v > 0 for v in values), sum(v == 0 for v in values), sum(v < 0 for v in values)]


def stats(chips, hands):
    pairs = [a+b for a, b in zip(chips[::2], chips[1::2])]
    scale = 50 / (len(chips)*hands)
    rng = random.Random(2017)
    sample = sorted(sum(rng.choices(pairs, k=len(pairs))) * scale for _ in range(20000))
    return dict(hands=hands*len(chips), chips=sum(chips), legWDL=score(chips),
                pairWDL=score(pairs), bb100=round(sum(chips)*scale, 4),
                bootstrap95=[round(sample[i], 3) for i in (499, 19499)])


def summarize(rows):
    totals = stats([r["chips"] for r in rows], rows[0]["hands"])
    for name in ("peerKeyMisses", "peerFallbacks"):
        totals[name] = sum(r[name] for r in rows)
    for name in ("decisions", "discards", "rejected"):
        totals[name] = [sum(r[name][seat] for r in rows) for seat in (0, 1)]
    return totals


def compare(old, new):
    def keys(rows):
        return [(r["seed"], r["seat"], r["deals"], r["hands"]) for r in rows]
    if keys(old) != keys(new):
        raise ValueError("Different seeds, seats, hands or deals across policies")
    return stats([b["chips"]-a["chips"] for a, b in zip(old, new)], old[0]["hands"])


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit("usage: python3 audit.py baseline.ndjson [adjusted.ndjson]")
    data = [read(path) for path in sys.argv[1:]]
    for batch in data:
        print(json.dumps(summarize(batch)))
    if len(data) == 2:
        print("adjusted minus baseline", json.dumps(compare(*data)))
