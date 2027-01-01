#!/usr/bin/env python3
"""Tests of scripts/fullsize-table.py on synthetic records. No solver output is used.

    python3 scripts/fullsize-table-test.py
"""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("table", Path(__file__).with_name("fullsize-table.py"))
table = importlib.util.module_from_spec(spec)
spec.loader.exec_module(table)

POT = 100  # so chips equal percentage points
SHORT, LONG = 30000, 120000
PEER = "postflop-solver"


def tree(name):
    return {"id": name, "shapeKey": name[:-2], "size": "medium", "budgetsMs": [SHORT, LONG],
            "config": {"board": "Ks 7d 2c", "pot": POT, "stack": 900},
            "shape": {"hands": [300, 400], "decisions": [10, 100, 1000], "physicalDecisions": 2356910, "policyEntries": 2e9, "policyEntriesStored": 1e9,
                      "estimate": {"riffleMiB": 900, "postflopMiB": 800, "postflop16MiB": 400}, "turnSubtrees": 8, "riverSubtrees": 80}}


def timed(name, engine, budget, own, clock=None, status="ok", repeat=1):
    row = {"kind": "observation", "tree": name, "engine": engine, "protocol": "timed", "repeat": repeat, "pot": POT, "budgetMs": budget, "status": status}
    if status == "ok":
        clock = 0.95 * budget if clock is None else clock
        row.update(iterations=40, setupMs=500.0, clockMs=clock, endToEndMs=clock + 50, peakKiB=1048576, overrun=clock / budget - 1,
                   self={"exploitability": own, "floorEV": [40.0, 59.0]})
    else:
        row["error"] = "killed"
    return row


def run(name, engine, reports, protocol="trajectory"):
    """A checked run: reports are (updates, clock ms, wall ms, exploitability)."""
    last = reports[-1]
    return {"kind": "observation", "tree": name, "engine": engine, "protocol": protocol, "pot": POT, "budgetMs": 0, "status": "ok", "capMs": LONG,
            "iterations": last[0], "setupMs": 500.0, "clockMs": last[1], "wall": last[2], "peakKiB": 2097152,
            "trajectory": [[u, c, w, 40.0, 59.0, x] for u, c, w, x in reports], "self": {"exploitability": last[3], "floorEV": [40.0, 59.0]}}


def rung(name, updates, clock, own):
    return {"kind": "observation", "tree": name, "engine": "riffle", "protocol": "ladder", "pot": POT, "budgetMs": 0, "status": "ok", "capMs": LONG,
            "targetIterations": updates, "iterations": updates, "setupMs": 500.0, "clockMs": clock, "peakKiB": 1048576,
            "self": {"exploitability": own, "floorEV": [40.0, 59.0]}}


def build(trees, audit=(), raw=(), trajectory=(), values=None):
    with tempfile.TemporaryDirectory() as folder:
        out = Path(folder)
        for name, records in (("audit", audit), ("raw", raw), ("trajectory", trajectory)):
            (out / (name + ".ndjson")).write_text("".join(json.dumps(r) + "\n" for r in records))
        if values is not None:
            (out / "values.json").write_text(json.dumps(values))
        result = table.build(trees, out)
        table.text(result, "development")  # must render whatever build returns
        return result


def record(result, against=PEER, budget="shorter budget"):
    r = next(x for x in result["record"] if x["against"] == against and x["budget"] == budget)
    return r["win"], r["tie"], r["loss"], r["neither"]


class Tables(unittest.TestCase):
    def test_tie_band_and_sides(self):
        trees = [tree("AA01"), tree("BB01"), tree("CC01")]
        raw = [timed("AA01", "riffle", SHORT, 0.30), timed("AA01", PEER, SHORT, 0.50),      # win
               timed("BB01", "riffle", SHORT, 0.505), timed("BB01", PEER, SHORT, 0.50),     # inside the band: tie
               timed("CC01", "riffle", SHORT, 0.52), timed("CC01", PEER, SHORT, 0.50)]      # loss
        self.assertEqual(record(build(trees, raw=raw)), (1, 1, 1, 0))

    def test_failure_and_overrun_lose(self):
        trees = [tree("AA01"), tree("BB01"), tree("CC01")]
        raw = [timed("AA01", "riffle", SHORT, 0.30, clock=1.2 * SHORT), timed("AA01", PEER, SHORT, 0.50),   # 20% over: loss
               timed("BB01", "riffle", SHORT, 0.90), timed("BB01", PEER, SHORT, 0, status="oom"),          # peer killed: win
               timed("CC01", "riffle", SHORT, 0, status="limit"), timed("CC01", PEER, SHORT, 0, status="oom")]
        result = build(trees, raw=raw)
        self.assertEqual(record(result), (1, 0, 1, 1))
        kinds = sorted((f["tree"], f["engine"], f["status"]) for f in result["failures"])
        self.assertEqual(kinds, [("AA01", "riffle", "over budget"), ("BB01", PEER, "oom"), ("CC01", PEER, "oom"), ("CC01", "riffle", "limit")])

    def test_budgets_are_separate(self):
        trees = [tree("AA01")]
        raw = [timed("AA01", "riffle", SHORT, 0.30), timed("AA01", PEER, SHORT, 0.50),
               timed("AA01", "riffle", LONG, 0.20), timed("AA01", PEER, LONG, 0.10)]
        result = build(trees, raw=raw)
        self.assertEqual((record(result), record(result, budget="longer budget")), ((1, 0, 0, 0), (0, 0, 1, 0)))

    def test_time_to_target(self):
        trees = [tree("AA01")]
        trajectory = [run("AA01", PEER, [(10, 5000, 5500, 2.0), (20, 9000, 10000, 0.9), (30, 13000, 14500, 0.45), (40, 17000, 19000, 0.31)]),
                      rung("AA01", 8, 4000, 1.5), rung("AA01", 12, 6000, 0.8), rung("AA01", 16, 8000, 0.4), rung("AA01", 24, 12000, 0.25)]
        result = build(trees, trajectory=trajectory)
        peer = next(x for x in result["targets"] if x["engine"] == PEER)
        self.assertEqual(peer["targets"]["0.01"], {"updates": 20, "clockMs": 9000, "wallMs": 10000})
        self.assertEqual(peer["targets"]["0.005"]["updates"], 30)
        self.assertIsNone(peer["targets"]["0.003"])
        self.assertAlmostEqual(peer["best"], 0.31)
        mine = next(x for x in result["targets"] if x["engine"] == "riffle")
        self.assertEqual([mine["targets"][k]["updates"] for k in ("0.01", "0.005", "0.003")], [12, 16, 24])

    def test_a_faster_timed_run_counts_for_every_solver(self):
        trees = [tree("AA01")]
        trajectory = [rung("AA01", 8, 4000, 1.5), rung("AA01", 64, 30000, 0.2), run("AA01", PEER, [(10, 5000, 5500, 2.0)])]
        raw = [timed("AA01", "riffle", SHORT, 0.45, clock=20000.0), timed("AA01", PEER, SHORT, 0.45, clock=20000.0)]
        result = build(trees, raw=raw, trajectory=trajectory)
        mine = next(x for x in result["targets"] if x["engine"] == "riffle")
        self.assertEqual((mine["targets"]["0.005"]["clockMs"], mine["targets"]["0.005"]["from"]), (20000.0, "timed run"))
        self.assertEqual(mine["targets"]["0.003"]["clockMs"], 30000)
        peer = next(x for x in result["targets"] if x["engine"] == PEER)
        self.assertEqual((peer["targets"]["0.005"]["clockMs"], peer["targets"]["0.005"]["from"]), (20000.0, "timed run"))
        self.assertIsNone(peer["targets"]["0.003"])

    def test_pace_is_the_fastest_and_slowest_stretch(self):
        trees = [tree("AA01")]
        trajectory = [run("AA01", PEER, [(10, 5500, 6000, 2.0), (20, 9500, 10500, 0.9), (30, 17500, 19000, 0.45)]),   # 0.5, 0.4, 0.8 s an update
                      rung("AA01", 8, 4500, 1.5), rung("AA01", 2, 9500, 3.0)]                                           # 0.5; two updates do not count
        raw = [timed("AA01", "riffle", SHORT, 0.45, clock=20500.0)]                                                      # 40 updates: 0.5
        got = {x["engine"]: (round(x["fastest"], 6), round(x["slowest"], 6), x["stretches"]) for x in build(trees, raw=raw, trajectory=trajectory)["paces"]}
        self.assertEqual(got, {"riffle": (0.5, 0.5, 2), PEER: (0.4, 0.8, 3)})

    def test_audit_failure_is_listed(self):
        trees = [tree("AA01")]
        audit = [{"id": "AA01", "engine": "riffle", "audit": "ok", "memory": {"trackedBytes": 3 * 2**30, "peakKiB": 4 * 2**20}, "setupMs": 900.0, "updateMs": 2500.0},
                 {"id": "AA01", "engine": "texassolver", "audit": "oom", "reason": "exit -9"}]
        result = build(trees, audit=audit)
        self.assertEqual([(f["engine"], f["protocol"], f["status"]) for f in result["failures"]], [("texassolver", "audit", "oom")])
        self.assertEqual(result["audit"][0]["ownBytes"], 3 * 2**30)


if __name__ == "__main__":
    unittest.main()
