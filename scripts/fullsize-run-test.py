#!/usr/bin/env python3
"""Tests of the count correction for TexasSolver in scripts/fullsize-run.py. No solver is run.

    python3 scripts/fullsize-run-test.py
"""
import importlib.util
import io
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("run", Path(__file__).with_name("fullsize-run.py"))
run = importlib.util.module_from_spec(spec)
spec.loader.exec_module(run)

TREE = {"id": "T00"}
BUDGET = 120000


def solver(ms_per_update, setup=1000, reaches=None):
    """A stand-in that takes a fixed time per update and records the counts it was asked for."""
    asked = []

    def solve(count):
        asked.append(count)
        return {"status": "ok", "iterations": count, "setup": setup, "clock": setup + count * ms_per_update, "stop": "target" if reaches and count >= reaches else "count"}

    return solve, asked


def filled(solve, count, **options):
    engines, log = object.__new__(run.Engines), io.StringIO()
    engines.pace = {}
    result, used = engines.texas_filled(TREE, BUDGET, log, solve, count, **options)
    return result, used, [json.loads(x) for x in log.getvalue().splitlines()], engines


class Correction(unittest.TestCase):
    def test_a_run_that_fills_the_budget_is_kept(self):
        solve, asked = solver(10000)
        result, used, log, _ = filled(solve, 11)  # 111 s of 120 s
        self.assertEqual((asked, used, log), ([11], 11, []))

    def test_an_early_stop_is_run_again_at_its_own_pace(self):
        solve, asked = solver(3000)
        result, used, log, engines = filled(solve, 11)  # 34 s of 120 s: the count came from a slower moment
        self.assertEqual(asked, [11, 37])  # (0.95 * 120000 - 1000) / 3000
        self.assertEqual((used, result["iterations"]), (37, 37))
        self.assertEqual((log[0]["kind"], log[0]["pilot"]["iterations"], log[0]["iterations"]), ("correction", 11, 37))
        self.assertEqual(engines.pace[("T00", "texassolver")]["msPerUpdate"], 3000)
        self.assertLessEqual(result["clock"], BUDGET)

    def test_a_run_past_the_budget_is_run_again_with_fewer_updates(self):
        solve, asked = solver(12000)
        result, used, _, _ = filled(solve, 11)  # 133 s
        self.assertEqual((asked, used), ([11, 9], 9))

    def test_failures_and_met_targets_are_kept(self):
        result, used, log, _ = filled(lambda count: {"status": "oom"}, 11)
        self.assertEqual((result, used, log), ({"status": "oom"}, 11, []))
        solve, asked = solver(1000, reaches=5)
        result, used, log, _ = filled(solve, 11)
        self.assertEqual((asked, result["stop"], log), ([11], "target", []))

    def test_a_checked_run_keeps_its_overrun_and_its_rounding(self):
        checked = lambda n: 1 + 10 * max(1, (n - 1) // 10)
        solve, asked = solver(12000)
        result, used, log, _ = filled(lambda n: solve(checked(n)), 11, share=1.0, shape=checked, over=False)  # 133 s: kept
        self.assertEqual((asked, log), ([11], []))
        solve, asked = solver(8000)
        result, used, log, _ = filled(lambda n: solve(checked(n)), 8, share=1.0, shape=checked, over=False)  # 11 updates, 89 s; its pace gives 14, which is 11 again
        self.assertEqual((asked, len(log)), ([11], 1))
        solve, asked = solver(4000)
        result, used, log, _ = filled(lambda n: solve(checked(n)), 11, share=1.0, shape=checked, over=False)  # 45 s; 29 updates fit, checked: 21
        self.assertEqual((asked, result["iterations"]), ([11, 21], 21))


class Order(unittest.TestCase):
    """riffle-16 joins the rotation without changing the order of the others."""

    def test_order(self):
        engines = run.Engines.__new__(run.Engines)
        plain = [engines.order(k, run.ENGINES) for k in range(8)]
        self.assertEqual(plain, [[run.ENGINES[i] for i in row] for row in run.ORDERS])
        places = []
        for k in range(20):
            order = engines.order(k, [*run.ENGINES, run.RIFFLE16])
            places.append(order.index(run.RIFFLE16))
            self.assertEqual([e for e in order if e != run.RIFFLE16], plain[k % 8])
        self.assertEqual({p: places.count(p) for p in range(5)}, {p: 4 for p in range(5)})
        three = [engines.order(k, ["riffle", run.RIFFLE16, "postflop-solver-16"]) for k in range(12)]
        self.assertTrue(all(sorted(o) == ["postflop-solver-16", "riffle", "riffle-16"] for o in three))


if __name__ == "__main__":
    unittest.main()
