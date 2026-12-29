"""Validate both seats, aggregate Riffle results, resample seed pairs."""

import json
import random
import sys
from statistics import fmean


def summarize(records):
    pairs = {}
    deals = set()
    for row in records:
        seats = pairs.setdefault(row["seed"], {})
        if row["seat"] not in (0, 1) or row["seat"] in seats or row["hands"] != 1000:
            raise ValueError("Expected both starting seats once each, 1,000 hands per seat")
        if not (len(row["seconds"]) == 2 and all(0 < t <= 30 for t in row["seconds"])):
            raise ValueError("Invalid clock")
        seats[row["seat"]] = row
    if not pairs:
        raise ValueError("Empty input")
    rates, totals = [], []
    for seed, seats in sorted(pairs.items()):
        if len(seats) != 2 or seats[0]["deals"] != seats[1]["deals"] or seats[0]["deals"] in deals:
            raise ValueError(f"Missing, mismatched or reused deals at seed {seed}")
        deals.add(seats[0]["deals"])
        total = seats[0]["chips"] + seats[1]["chips"]
        totals.append(total)
        rates.append(total / 40)  # 2,000 hands per pair and two chips per BB.

    rng = random.Random(142400)
    boot = sorted(fmean(rng.choices(rates, k=len(rates))) for _ in range(20000))

    def wdl(xs):
        return [sum(x > 0 for x in xs), sum(x == 0 for x in xs), sum(x < 0 for x in xs)]

    auctions = sum(r["auctions"] for r in records)
    return {
        "matches": len(records),
        "hands": 1000 * len(records),
        "chips": sum(totals),
        "matchWDL": wdl([r["chips"] for r in records]),
        "pairWDL": wdl(totals),
        "bb100": fmean(rates),
        "paired95": [boot[500], boot[19499]],
        "meanSeconds": [fmean(r["seconds"][i] for r in records) for i in (0, 1)],
        "maxSeconds": [max(r["seconds"][i] for r in records) for i in (0, 1)],
        "auctions": auctions,
        "meanBid": [sum(r["bidChips"][i] for r in records) / auctions for i in (0, 1)]
        if auctions
        else [],
    }


if __name__ == "__main__":
    with open(sys.argv[1]) as stream:
        print(json.dumps(summarize([json.loads(line) for line in stream]), indent=2))
