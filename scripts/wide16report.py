"""Print the comparison tables from the recorded solves and fresh processes."""
import json
from pathlib import Path
from statistics import mean, median

ROOT = Path(__file__).resolve().parent.parent / "research" / "solver"


def load(suffix):
    return [json.loads(line) for line in (ROOT / ("wide" + suffix + ".ndjson")).read_text().splitlines()]


records = load("16")
fixed = {x["name"]: x for x in records if x["mode"] == "fixed"}
timed = {x["name"]: x for x in records if x["mode"] == "timed"}
old = {x["name"]: x for x in load("15") if x["mode"] == "fixed"}
lab = {x["name"]: x["lab"] for x in load("15lab") if x["mode"] == "fixed" and x["name"].startswith("rust-")}
assert fixed.keys() == timed.keys() == old.keys() and len(fixed) == 10


def table(columns, rows):
    print("| " + " | ".join(columns) + " |")
    print("|---|" + "---:|" * (len(columns) - 1))
    for line in rows:
        print("| " + " | ".join(map(str, line)) + " |")
    print()


def gap(r):
    return "—" if not r else f"{r['exploitability']:.3f}"


def board(x):
    return x["config"]["board"]


def edges(rows):
    obs = list(rows.values())
    pos = sum(x["replay"]["edge"] > 0 for x in obs)
    lower = sum(x["compact"]["exploitability"] < x["peer"]["exploitability"] for x in obs)
    avg = mean(x["replay"]["edge"] for x in obs)
    print(f"Positive seat-averaged EV on {pos}/10, averaging {avg:+.3f} chips. Lower exploitability on {lower}/10.\n")


def comparison():
    edges(fixed)
    table(["Board", "1.4", "1.5", "Compact", "poker-flopsolve", "Lab Rust", "EV edge"],
          [[board(x), gap(old[n].get("refined")), gap(old[n]["predictive"]), gap(x["compact"]),
            gap(x["peer"]), gap(old[n].get("lab", lab.get(n))), f"{x['replay']['edge']:+.4f}"] for n, x in fixed.items()])
    edges(timed)
    table(["Board", "Budget (s)", "Updates R / P", "Clock (s) R / P", "Gap R", "Gap P", "EV edge"],
          [[board(x), x["budget"] // 1000, f"{x['compact']['iterations']} / {x['peer']['iterations']}",
            f"{x['compact']['clock']/1000:.2f} / {x['peer']['clock']/1000:.2f}",
            gap(x["compact"]), gap(x["peer"]), f"{x['replay']['edge']:+.4f}"] for x in timed.values()])


def repeated(suffix):
    data = load(suffix)
    short = suffix == "16speed"
    assert len(data) == (90 if short else 80)
    versions = (["predictive"] if short else []) + ["compact", "peer"]
    output = []
    ratios = {}
    for n, x in fixed.items():
        group = [y for y in data if y["name"] == n]
        assert len({y["steps"] for y in group}) == 1
        def mid(ver, column="clock"):
            sample = [y[column] for y in group if y["version"] == ver]
            assert len(sample) == (3 if short else 4)
            return median(sample)
        for v in versions:
            if v != "compact":
                for key in ("clock", "training", "peakKiB"):
                    ratios.setdefault((v, key), []).append(mid("compact", key) / mid(v, key))
        output.append([board(x), group[0]["steps"], *[round(mid(v)) for v in versions],
                       *[round(mid(v, "setup")) for v in ("compact", "peer")],
                       *[round(mid(v, "training")) for v in ("compact", "peer")]])
    table(["Board", "Steps"] + (["1.5"] if short else []) + ["R", "P", "Setup R", "Setup P", "Train R", "Train P"], output)
    labels = {"predictive": "1.5", "peer": "poker-flopsolve"}
    for (v, k), r in ratios.items():
        if v == "peer" and k == "peakKiB":
            continue
        print(f"Riffle / {labels[v]} {k} median ratio {median(r):.3f}, lower on {sum(t < 1 for t in r)}/10.")
    print()


if __name__ == "__main__":
    comparison()
    repeated("16speed")
    if (ROOT / "wide16repeat.ndjson").exists():
        repeated("16repeat")
