"""Split paired chip differences by the first action that changed per hand.

Compare archived local traces only after both games finish. The release includes
aggregate counts and chip differences. It never includes any private cards.
"""
import argparse
import csv
from pathlib import Path
import sys


def hands(path):
    with path.open() as trace:
        for line in trace:
            fields = line.split()
            actor, event = fields[:2]
            if actor == "Riffle" and event == "NEWHAND":
                index = int(fields[2])
                start = int(fields[6])
                history = []
            if event == "GETACTION":
                history.append((actor, int(fields[3]), fields[-1]))
            if actor == "Riffle" and event == "HANDOVER":
                yield index, int(fields[2]) - start, history


def category(old, new):
    for a, b in zip(old, new):
        if a != b:
            if a[:2] != b[:2]:
                raise ValueError("Mismatched actor or street")
            if a == ("Riffle", 5, "CALL") and b[2] == "FOLD":
                return "river_call_to_fold"
            return "riffle_other" if a[0] == "Riffle" else "peer_first"
    if len(old) != len(new):
        raise ValueError("One game ended early")
    return "unchanged"


def compare(control, adjusted):
    names = ["river_call_to_fold", "riffle_other", "peer_first", "unchanged"]
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(["seed", "seat"] + [f"{name}_{k}" for name in names for k in ("n", "delta")])
    files = sorted(control.glob("log.*"))
    if not files or {p.name for p in files} != {p.name for p in adjusted.glob("log.*")}:
        raise ValueError("Missing paired log")
    for path in files:
        values = {name: [] for name in names}
        pairs = zip(hands(path), hands(adjusted / path.name), strict=True)
        for (i, chips, old), (j, final, new) in pairs:
            if i != j:
                raise ValueError("Mismatched hand numbers")
            group = category(old, new)
            if group == "unchanged" and final != chips:
                raise ValueError("Same actions paid differently")
            values[group].append(final-chips)
        writer.writerow([*path.name.split(".")[-2:]] +
                        [v for name in names for v in (len(values[name]), sum(values[name]))])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("control", type=Path)
    parser.add_argument("adjusted", type=Path)
    args = parser.parse_args()
    compare(args.control, args.adjusted)
