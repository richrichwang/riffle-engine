"""Audit realized payoffs from Riffle's own perspective in saved traces."""
import argparse
import collections
import csv
from pathlib import Path
import sys


def parse(lines, out):
    for line in lines:
        fields = line.split()
        if fields[0] != "Riffle":
            continue
        event = fields[1]
        if event == "NEWHAND":
            previous = int(fields[6])
            pip = [0, 0]
            paid = 0
            last_call = None
        if event == "GETACTION":
            street = int(fields[3])
            offset = 4 + street
            for word in fields[offset+1:offset+1+int(fields[offset])]:
                token = word.split(":")
                own = 0 if token[-1] == "Riffle" else 1
                if token[0] in ("POST", "BET", "RAISE"):
                    pip[own] = int(token[1])
                if token[0] == "CALL":
                    pip[own] = max(pip)
                if token[0] == "DEAL":
                    paid += pip[0]
                    pip = [0, 0]
            if street == 5 and fields[-1] == "CALL":
                last_call = (paid + pip[0], pip[1]-pip[0], pip[0] > 0)
        if event == "HANDOVER":
            gain = int(fields[2]) - previous
            terminal = ("fold" if "FOLD:Riffle" in fields else
                        "peerFold" if "FOLD:Fro116" in fields else "showdown")
            out[f"{fields[4]} {terminal}"].append(gain)
            if last_call:
                sunk, due, raised = last_call
                if terminal != "showdown" or due < 1 or gain not in (-sunk-due, 0, sunk+due):
                    raise ValueError("Inconsistent final payment")
                size = "big" if due >= 45 else "small"
                against = "raise" if raised else "bet"
                # Folding pays -sunk. A river call closes the action.
                out[f"riverCallMinusFold {size} {against}"].append(gain+sunk)


def per_leg(paths):
    keys = [f"riverCallMinusFold {size} {action}"
            for size in ("big", "small") for action in ("bet", "raise")]
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(["seed", "seat", "hands", "chips"] +
                    [f"{size}_{action}_{field}" for size in ("big", "small")
                     for action in ("bet", "raise") for field in ("n", "delta")])
    for path in paths:
        seed, seat = path.name.split(".")[-2:]
        metrics = collections.defaultdict(list)
        with path.open() as stream:
            parse(stream, metrics)
        payoffs = [v for k, values in metrics.items() if k[0].isdigit() for v in values]
        writer.writerow([int(seed), int(seat), len(payoffs), sum(payoffs)] +
                        [v for key in keys for v in (len(metrics[key]), sum(metrics[key]))])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", type=Path, nargs="+")
    parser.add_argument("--per-leg", action="store_true")
    args = parser.parse_args()
    if args.per_leg:
        per_leg(args.paths)
    else:
        metrics = collections.defaultdict(list)
        for path in args.paths:
            with path.open() as stream:
                parse(stream, metrics)
        for key, values in sorted(metrics.items()):
            print(key, len(values), sum(values))
