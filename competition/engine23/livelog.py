"""Optional audit log for the live player. Off unless RIFFLE_LIVE_LOG names a file.

It records what was loaded and what each table lookup did. It never feeds
anything back to the player: no random draw, no counter the player reads.

Lookup outcomes, kept apart on purpose:
- exact               on the betting tree, trained row, a proposal was sampled
- unvisited           on the tree, row never trained (all-zero)
- off_tree            a wager is not on the tree and no translation applied
- translated          off the tree, the nearest price was within the bound
- translated_unvisited  translated, but the row reached was never trained
- rejected            translated, then refused as illegal or out of bounds

`tree` says whether the true history is on the tree, whatever the bound.
Off the tree, `line` lists the public wagers as (street, seat, total paid).
`distance_bp` is the smallest bound, in basis points of call price, at
which the kernel accepts the history (0 on the tree, null when no bound up
to 5000 does). `accepted` is null on the tree, else whether the configured
bound admitted it.

Summarize a finished log with
    python3 competition/engine23/livelog.py LOG.ndjson
"""
from collections import Counter
import json
import sys

STREETS = (0, 2, 3, 4, 5, 6)
OUTCOMES = ("exact", "unvisited", "off_tree", "translated", "translated_unvisited", "rejected")


def name(action):
    if action is None:
        return None
    kind = type(action).__name__[:-6].lower()
    return kind + "".join(f":{x}" for x in action)


class LiveLog:
    def __init__(self, path=None, label=None):
        self.file = open(path, "a", buffering=1) if path else None
        self.label = label
        self.policies = []
        self.hand = 0
        self.streets = {s: Counter() for s in STREETS}
        self.chips = Counter()
        self._hand = dict(switch=None, translated=0, off_tree=0)

    def write(self, event, **fields):
        if self.file:
            row = dict(event=event, **({"label": self.label} if self.label else {}), **fields)
            self.file.write(json.dumps(row, separators=(",", ":")) + "\n")

    def policy(self, **meta):
        self.policies.append(meta)
        self.write("policy", **meta)

    def lookup(self, street, outcome, **fields):
        tally = self.streets[street]
        tally["lookups"] += 1
        tally[outcome] += 1
        tally["proposals"] += fields.get("proposal") is not None
        tally["ns"] += fields.get("ns", 0)
        # Only a positive bound makes an off-tree lookup a refused translation.
        tally["translation_refused"] += bool(fields.get("accepted") is False and fields.get("bound_bp"))
        self._hand["translated"] += outcome.startswith("translated")
        self._hand["off_tree"] += fields.get("tree") == "off"
        self.write("lookup", hand=self.hand, street=street, outcome=outcome, **fields)

    def decision(self, street, baseline, switched, final):
        tally = self.streets[street]
        tally["decisions"] += 1
        tally["switches"] += switched
        tally["action_" + type(final).__name__[:-6].lower()] += 1
        if switched and self._hand["switch"] is None:
            self._hand["switch"] = street
        self.write("decision", hand=self.hand, street=street, baseline=name(baseline),
                   switched=bool(switched), final=name(final))

    def hand_over(self, delta):
        # Whole-hand chips, keyed by the first street on which the table
        # changed the action. Attribution needs paired deals; this is raw.
        key = "none" if self._hand["switch"] is None else str(self._hand["switch"])
        self.chips["hands_" + key] += 1
        self.chips["chips_" + key] += delta
        self.write("hand", hand=self.hand, delta=delta, first_switch=self._hand["switch"],
                   translated=self._hand["translated"], off_tree=self._hand["off_tree"])
        self.hand += 1
        self._hand = dict(switch=None, translated=0, off_tree=0)

    def summary(self):
        return dict(policies=self.policies, hands=self.hand,
                    streets={str(s): dict(c) for s, c in self.streets.items() if c},
                    chips_by_first_switch=dict(self.chips))

    def close(self):
        if self.file:
            self.write("summary", **self.summary())
            self.file.close()
            self.file = None


def summarize(lines):
    """Rebuild the per-street table from raw events, without trusting the summary line."""
    streets = {s: Counter() for s in STREETS}
    policies, distances = [], {s: [] for s in STREETS}
    for line in lines:
        row = json.loads(line)
        if row["event"] == "policy":
            entry = {k: row[k] for k in ("name", "file", "sha256", "feature_mode")}
            if entry not in policies:
                policies.append(entry)
        elif row["event"] == "lookup":
            tally = streets[row["street"]]
            tally["lookups"] += 1
            tally[row["outcome"]] += 1
            tally["proposals"] += row.get("proposal") is not None
            tally["ns"] += row.get("ns", 0)
            tally["translation_refused"] += bool(row.get("accepted") is False and row.get("bound_bp"))
            if row.get("tree") == "off" and row.get("distance_bp") is not None:
                distances[row["street"]].append(row["distance_bp"])
        elif row["event"] == "decision":
            streets[row["street"]]["decisions"] += 1
            streets[row["street"]]["switches"] += row["switched"]
    return policies, streets, distances


def main():
    with open(sys.argv[1]) as f:
        policies, streets, distances = summarize(f)
    for p in policies:
        print(f"policy {p['name']} {p['file']} mode {p['feature_mode']} sha256 {p['sha256']}")
    columns = ("decisions", "lookups", "proposals", "switches", *OUTCOMES, "translation_refused")
    print("street", *columns, "median_off_tree_bp", "lookup_ms", sep="\t")
    for s in STREETS:
        gaps = sorted(distances[s])
        print(s, *(streets[s][c] for c in columns), gaps[len(gaps)//2] if gaps else "-",
              round(streets[s]["ns"] / 1e6, 3), sep="\t")


if __name__ == "__main__":
    main()
