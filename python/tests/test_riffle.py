import importlib.util
import unittest

import riffle_engine as r


class OfflineTests(unittest.TestCase):
    def test_api(self):
        spot = r.example()
        self.assertTrue(r.verify(spot, r.compress(spot)["book"])["pass"])
        self.assertEqual(r.solve_river(spot)["strategies"][0]["player"], 0)
        self.assertEqual(len(r.solve_preflop(7.5, "neural")["hands"]), 169)
        self.assertEqual(len(r.run("chart")["jam"]["rules"]), 14)
        with self.assertRaises(ValueError):
            r.solve_river({**spot, "board": "As As As As As"})

    def test_exploit(self):
        report = r.exploit_river(r.example("exploit"))
        self.assertGreater(report["modelGain"], 0)
        self.assertGreaterEqual(report["safety"]["floorEV"], report["safety"]["minimum"])
        self.assertNotIn("history", report)

    def test_packed_flop(self):
        spot = r.example("wide")
        spot.update(oop="AA,77,KQs", ip="JJ,99,QJs", iterations=2, betSizes=[[], [0.5, 1]])
        result = r.run("wide", spot)
        self.assertEqual(result["runoutsEvaluated"], 2352)
        self.assertEqual(result["averaging"], "packedPredictive")
        self.assertEqual(result["openingPrior"], "balanced")
        self.assertEqual(result["trainingBytes"], 2 * result["policyBytes"])
        small = r.run("wide", dict(spot, smallSums=True))
        self.assertTrue(small["smallSums"])
        self.assertLess(small["policyBytes"], result["policyBytes"])
        self.assertLess(small["trainingBytes"], result["trainingBytes"])

    def test_wide_turn(self):
        spot = r.example("wide-turn")
        result = r.run("wide-turn", dict(spot, iterations=2))
        self.assertEqual(result["runoutsEvaluated"], 48)
        self.assertEqual(result["averaging"], "compact")
        self.assertEqual(result["trainingBytes"], 2 * result["policyBytes"])
        self.assertEqual(len(result["selected"]["board"]), 5)
        river = r.solve_river(dict(r.example(), iterations=30))
        self.assertEqual(river["policyIteration"], 30)
        self.assertEqual(river["averageExponents"], [6, 7])
        predictive = r.solve_river(dict(r.example(), iterations=30, averaging="predictive"))
        self.assertEqual(predictive["averageExponents"], [7, 7])
        self.assertLess(river["exploitability"], predictive["exploitability"])
        legacy = r.solve_river(dict(r.example(), iterations=30, averaging="stable"))
        self.assertEqual(legacy["averageExponents"], [5, 5])

    def test_resume(self):
        config = r.example("track")
        result = r.run("track", config)
        resume = r.run("track", dict(config, batches=[], snapshot=result["snapshot"]))
        self.assertEqual(resume["report"], result["report"])

    @unittest.skipUnless(importlib.util.find_spec("scipy"), "optional exact extra")
    def test_integer_program(self):
        base = dict(r.example(), oop="AA,QQ,TT,JT", ip="KK,TT,AQ",
                    betSizes=[[1], [1]], maxRaises=0)
        for p, count in enumerate([2, 3]):
            case = dict(base, seat=p)
            out = r.minimum_rules(case)
            self.assertTrue(out["minimumProven"])
            self.assertEqual(out["ruleCount"], count)
            self.assertEqual(out["lowerBound"], count)
            self.assertTrue(r.verify(case, out["book"])["pass"])
        case = dict(base, oop="AhAs", ip="QcQh")
        self.assertEqual(r.minimum_rules(case)["ruleCount"], 1)
