#!/usr/bin/env python3
"""Tests of scripts/peers2-table.py on synthetic records. No solver output is used.

    python3 scripts/peers2-table-test.py
"""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("table", Path(__file__).with_name("peers2-table.py"))
table = importlib.util.module_from_spec(spec)
spec.loader.exec_module(table)

POT = 100  # so chips equal percentage points
BUDGET = 1000
PEER = "postflop-solver"
TREES = {"purpose": "development", "panel": [{"id": f"T{i}", "street": "flop" if i <= 2 else "turn", "config": {"pot": POT}} for i in range(1, 5)]}


def observation(tree, engine, protocol, repeat, own, iterations=32, clock=900.0, status="ok"):
    row = {"kind": "observation", "tree": tree, "engine": engine, "protocol": protocol, "repeat": repeat, "pot": POT,
           "budgetMs": BUDGET if protocol == "timed" else 0, "status": status}
    if status == "ok":
        row.update(iterations=iterations, setupMs=10.0, clockMs=clock, endToEndMs=clock + 50, peakKiB=2048, self={"exploitability": own})
    return row


def shared(tree, engine, value, iterations=32, reproduced=True):
    return {"kind": "shared", "tree": tree, "engine": engine, "iterations": iterations, "pot": POT, "reproduced": reproduced,
            **({"shared": {"exploitability": value}} if reproduced else {"reason": "x"})}


class World:
    """Three repeats; every solver completes and is re-scored at its own report unless a test says otherwise."""

    def __init__(self, values=None, peers=(PEER,)):
        self.audit = [{"id": t["id"], "engine": p, "audit": "ok"} for t in TREES["panel"] for p in peers]
        self.rows, self.shared = [], []
        for t in TREES["panel"]:
            for engine in ("candidate", *peers):
                x = (values or {}).get((t["id"], engine), 0.5)
                for protocol in ("fixed", "timed"):
                    self.rows += [observation(t["id"], engine, protocol, r, x) for r in (1, 2, 3)]
                self.shared.append(shared(t["id"], engine, x))

    def tables(self, ladder=()):
        return table.tables(TREES, self.audit, self.rows, self.shared, ladder, repeats=3)

    def record(self, protocol="timed", peer=PEER, group="all"):
        return self.tables()["peers"][peer]["protocols"][protocol]["candidateAgainstPeer"][group]


class Tables(unittest.TestCase):
    def test_tie_band_and_sides(self):
        w = World({("T1", "candidate"): 0.30, ("T1", PEER): 0.50,      # win
                   ("T2", "candidate"): 0.505, ("T2", PEER): 0.50,     # inside the band: tie
                   ("T3", "candidate"): 0.52, ("T3", PEER): 0.50})     # loss
        got = w.record()
        self.assertEqual((got["trees"], got["win"], got["tie"], got["loss"], got["missing"]), (4, 1, 2, 1, 0))
        self.assertEqual((w.record(group="flop")["win"], w.record(group="turn")["loss"]), (1, 1))
        block = w.tables()["peers"][PEER]["protocols"]["timed"]
        self.assertEqual(block["losses"][0]["tree"], "T3")
        self.assertEqual(block["peerValueFrom"], {table.SHARED: 4, table.OWN: 0})

    def test_own_report_stands_in_for_a_peer_only_and_is_counted(self):
        w = World({("T1", "candidate"): 0.30, ("T1", PEER): 0.50})
        w.shared = [r for r in w.shared if not (r["tree"] == "T1" and r["engine"] == PEER)]
        block = w.tables()["peers"][PEER]["protocols"]["timed"]
        self.assertEqual(block["candidateAgainstPeer"]["all"]["win"], 1)
        self.assertEqual((block["peerValueFrom"][table.OWN], block["treesOnOwnReport"]), (1, ["T1"]))
        self.assertIn("own report, not re-scored: 1", table.text(w.tables()))
        # Riffle's own number is never used.
        w.shared = [r for r in w.shared if not (r["tree"] == "T2" and r["engine"] == "candidate")]
        self.assertEqual(w.record()["missing"], 1)

    def test_a_partly_scored_group_is_judged_by_one_program(self):
        w = World()
        for r in w.rows:  # the peer's third timed repeat on T1 stopped at another count, which was not reproduced
            if r["tree"] == "T1" and r["engine"] == PEER and r["protocol"] == "timed" and r["repeat"] == 3:
                r.update(iterations=40, self={"exploitability": 0.1})
        w.shared.append(shared("T1", PEER, None, iterations=40, reproduced=False))
        # The shared evaluator would have said 9.0 at 32 updates; on its own report the peer's median stays 0.5.
        next(r for r in w.shared if r["tree"] == "T1" and r["engine"] == PEER and r["iterations"] == 32)["shared"]["exploitability"] = 9.0
        block = w.tables()["peers"][PEER]["protocols"]
        self.assertEqual(block["timed"]["treesOnOwnReport"], ["T1"])
        self.assertEqual(block["timed"]["candidateAgainstPeer"]["all"]["tie"], 4)

    def test_unmatched_trees_are_in_no_count(self):
        w = World()
        w.audit[0] = {"id": "T1", "engine": PEER, "audit": "incompatible", "reason": "tree differs at line 3"}
        got = w.tables()["peers"][PEER]
        self.assertEqual((got["matched"], got["audited"], got["notMatched"][0]["tree"]), (3, 4, "T1"))
        self.assertEqual(got["protocols"]["timed"]["candidateAgainstPeer"]["all"]["trees"], 3)

    def test_failures_and_overruns_count_against_the_solver(self):
        w = World()
        for r in w.rows:
            if r["tree"] == "T1" and r["engine"] == PEER and r["protocol"] == "timed":
                r["clockMs"] = 1.06 * BUDGET   # median clock 6% over budget
            if r["tree"] == "T2" and r["engine"] == PEER and r["protocol"] == "fixed" and r["repeat"] > 1:
                r.clear()
                r.update(observation("T2", PEER, "fixed", r.get("repeat", 0), 0, status="crash"))
        for i, r in enumerate([r for r in w.rows if r["tree"] == "T2" and r["engine"] == PEER and r["protocol"] == "fixed"]):
            r["repeat"] = i + 1
        result = w.tables()["peers"][PEER]["protocols"]
        self.assertEqual(result["timed"]["candidateAgainstPeer"]["all"]["win"], 1)
        self.assertEqual(result["timed"]["cost"][PEER]["overrunTrees"], ["T1"])
        self.assertEqual(result["timed"]["cost"][PEER]["overrunObservations"], 3)
        self.assertEqual(result["fixed"]["candidateAgainstPeer"]["all"]["win"], 1)   # two of three repeats crashed: median is a failure
        self.assertEqual(result["fixed"]["cost"][PEER]["failures"], {"crash": 2})
        self.assertEqual(result["fixed"]["cost"][PEER]["observations"], 12)

    def test_time_to_target(self):
        w = World()
        rung = lambda engine, n, value, clock: {**observation("T1", engine, "ladder", 0, value, iterations=n, clock=clock), "targetIterations": n}
        ladder = [rung("candidate", 8, 0.9, 100), rung("candidate", 16, 0.4, 200), rung("candidate", 64, 0.09, 400),
                  rung(PEER, 8, 0.9, 150), rung(PEER, 16, 0.6, 300), rung(PEER, 64, 0.3, 600)]
        # A rung the shared evaluator scored is judged by that score, not by the solver's own report.
        ladder.append(rung(PEER, 128, 0.05, 1200))
        w.shared.append(shared("T1", PEER, 0.2, iterations=128))
        got = w.tables(ladder)["peers"][PEER]["timeToTarget"]
        self.assertEqual((got["candidate"]["0.5%"]["medianClockMs"], got["candidate"]["0.1%"]["medianClockMs"]), (200, 400))
        self.assertEqual((got[PEER]["0.5%"]["medianClockMs"], got[PEER]["0.1%"]["reached"]), (600, 0))

    def test_development_is_labelled_and_texas_lists_its_setting(self):
        w = World(peers=(PEER, "texassolver"))
        for r in w.audit:
            if r["engine"] == "texassolver":
                r["isomorphism"] = r["id"] != "T1"
        result = w.tables()
        self.assertTrue(result["label"].startswith("DEVELOPMENT RUN"))
        self.assertEqual(result["peers"]["texassolver"]["isomorphismOff"], ["T1"])
        self.assertIn("DEVELOPMENT RUN", table.text(result).splitlines()[0])


if __name__ == "__main__":
    unittest.main()
