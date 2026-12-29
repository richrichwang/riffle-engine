"""Local checks on the saved evidence, without downloads or a JDK."""
from collections import defaultdict
from copy import deepcopy
import csv
from pathlib import Path
import tempfile
import unittest

import audit
import diagnose
import paths
import run

DATA = Path(__file__).resolve().parents[3] / "research" / "solver"


class Evidence(unittest.TestCase):
    def setUp(self):
        self.source = audit.read(DATA / "champions14classic.ndjson")

    def test_primary(self):
        self.assertEqual([row["seed"] for row in self.source[::2]], list(range(17001, 17013)))
        primary = audit.summarize(self.source)
        self.assertEqual(primary["hands"], 24000)
        self.assertEqual(primary["chips"], -3474)
        self.assertEqual(primary["pairWDL"], [5, 0, 7])
        self.assertEqual(primary["legWDL"], [11, 0, 13])
        self.assertEqual(primary["peerKeyMisses"], 89)
        self.assertEqual(primary["peerFallbacks"], 207)

    def test_incomplete_duplicate_or_off_deck(self):
        for rows in (self.source[:-1], self.source + self.source[:2]):
            with self.assertRaises(ValueError):
                audit.validate(rows)
        for field, value in (("deals", "f"*64), ("seat", 1), ("rejected", [1, 0])):
            changed = deepcopy(self.source)
            changed[0][field] = value
            with self.assertRaises(ValueError):
                audit.validate(changed)

    def test_paired_effect(self):
        control = audit.read(DATA / "champions14classic-control.ndjson")
        adjusted = audit.read(DATA / "champions14classic-adjusted.ndjson")
        self.assertEqual([row["seed"] for row in control[::2]], list(range(17101, 17111)))
        self.assertEqual(audit.compare(control, adjusted)["hands"], 20000)
        with self.assertRaises(ValueError):
            audit.compare(self.source[:20], adjusted)

    def test_river_reconstruction(self):
        for suffix in ("", "-control", "-adjusted"):
            name = "champions14classic" + suffix
            rows = audit.read(DATA / (name + ".ndjson"))
            with (DATA / (name + "-river.csv")).open() as stream:
                trace = list(csv.DictReader(stream))
            self.assertEqual(len(rows), len(trace))
            for game, replay in zip(rows, trace):
                for field in ("seed", "seat", "hands", "chips"):
                    self.assertEqual(game[field], int(replay[field]))
            if not suffix:
                self.assertEqual(sum(int(r["big_bet_delta"]) for r in trace), -3477)
                self.assertEqual(sum(int(r["big_raise_delta"]) for r in trace), -151)

    def test_matched_paths(self):
        self.assertEqual(paths.category([("Riffle", 5, "CALL")], [("Riffle", 5, "FOLD")]),
                         "river_call_to_fold")
        baseline = audit.read(DATA / "champions14classic-control.ndjson")
        adjusted = audit.read(DATA / "champions14classic-adjusted.ndjson")
        with (DATA / "champions14classic-paths.csv").open() as stream:
            for row, old, new in zip(csv.DictReader(stream), baseline, adjusted, strict=True):
                self.assertEqual((int(row["seed"]), int(row["seat"])), (old["seed"], old["seat"]))
                self.assertEqual(sum(int(v) for k,v in row.items() if k.endswith("_n")), old["hands"])
                self.assertEqual(sum(int(v) for k,v in row.items() if k.endswith("_delta")),
                                 new["chips"] - old["chips"])
                self.assertEqual(int(row["unchanged_delta"]), 0)

    def test_frozen_panel(self):
        panel = audit.read(DATA / "champions14classic-panel.ndjson")
        self.assertEqual([row["seed"] for row in panel[::2]], list(range(17201, 17291)))
        prior = self.source + audit.read(DATA / "champions14classic-adjusted.ndjson")
        self.assertTrue({r["deals"] for r in prior}.isdisjoint(r["deals"] for r in panel))
        summary = audit.summarize(panel)
        self.assertEqual(summary["hands"], 180000)
        self.assertEqual(summary["chips"], 6823)
        self.assertEqual(summary["pairWDL"], [48,0,42])

    def test_final_call(self):
        metrics = defaultdict(list)
        # Two chips already paid on a prior street. Folding realizes -2.
        diagnose.parse([
            "Riffle NEWHAND 1 true 2c Ad 10 -10 60 -> null",
            "Riffle GETACTION 3 0 2 POST:1:Riffle POST:2:Fro116 2 CALL FOLD 60 -> CALL",
            "Riffle GETACTION 49 5 2h 3h 4h 5h 6h 5 CALL:Riffle DEAL:FLOP DEAL:TURN DEAL:RIVER BET:45:Fro116 2 CALL FOLD 60 -> CALL",
            "Riffle HANDOVER 10 -10 5 2h 3h 4h 5h 6h 1 CALL:Riffle 60 -> null",
        ], metrics)
        self.assertEqual(metrics["riverCallMinusFold big bet"], [2])

    def test_bad_cache(self):
        with tempfile.TemporaryDirectory() as folder:
            cache = Path(folder)
            (cache / "Player.java").write_bytes(b"corrupt input")
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                run.inputs(cache, cache, False)


if __name__ == "__main__":
    unittest.main()
