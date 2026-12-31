#!/usr/bin/env python3
"""Tests of scripts/panel60-score.py on synthetic records. No solver output is used.

    python3 scripts/panel60-score-test.py
"""
import importlib.util
import math
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("score", Path(__file__).with_name("panel60-score.py"))
score = importlib.util.module_from_spec(spec)
spec.loader.exec_module(score)

POT = 100  # so chips equal percentage points
BUDGET = 4000


def panel():
    trees, reserve = [], []
    for letter, peer in (("O", "opensolver"), ("P", "poker-flopsolve")):
        for street in ("flop", "turn"):
            for i in range(1, 16):
                trees.append({"id": f"{letter}{street[0].upper()}{i:02d}", "peer": peer, "street": street, "config": {"pot": POT}})
            for i in range(1, 6):
                reserve.append({"id": f"{letter}{street[0].upper()}R{i}", "peer": peer, "street": street,
                                "reserveOrder": i, "config": {"pot": POT}})
    return {"purpose": "synthetic", "panel": trees, "reserve": reserve}


def ids(letter, street=None, count=None):
    out = [t["id"] for t in panel()["panel"] if t["id"][0] == letter and street in (None, t["street"])]
    return out[:count] if count else out


class World:
    """Every engine completes every repeat unless a test says otherwise."""

    def __init__(self):
        self.panel = panel()
        self.base = {"candidate": 1.0, "v3.0.0": 1.0, "peer": 2.0}
        self.cells = {}

    def set(self, trees, engine, protocol, **change):
        for tree in trees:
            self.cells.setdefault((tree, engine, protocol), {}).update(change)
        return self

    def records(self, engines=("candidate", "v3.0.0", "peer"), unscored=()):
        observations, shared = [], []
        for tree in self.panel["panel"] + self.panel["reserve"]:
            for engine in engines:
                for protocol in score.PROTOCOLS:
                    cell = self.cells.get((tree["id"], engine, protocol), {})
                    if cell.get("absent"):
                        continue
                    for repeat in range(1, 1 + cell.get("repeats", 5)):
                        i = repeat - 1
                        pick = lambda key, default: cell[key][i] if isinstance(cell.get(key), list) else cell.get(key, default)
                        status = pick("status", "ok")
                        row = {"kind": "observation", "tree": tree["id"], "peer": tree["peer"], "street": tree["street"],
                               "engine": engine, "protocol": protocol, "repeat": repeat, "status": status, "pot": POT,
                               "budgetMs": BUDGET if protocol == "timed" else 0, "binarySha256": cell.get("binary", engine)}
                        if status == "ok":
                            value = pick("value", self.base[engine])
                            iterations = 1000 * repeat + (1 if protocol == "timed" else 0)
                            clock = BUDGET * (1 + pick("overrun", 0.01)) if protocol == "timed" else pick("clock", 1000.0)
                            row.update(iterations=iterations, clockMs=clock, peakKiB=pick("peak", 50000.0),
                                       self={"exploitability": pick("selfValue", value)})
                            if cell.get("disagree") is not None:
                                # Not reproduced, with both numbers kept: (own report, difference in chips).
                                own, delta = cell["disagree"]
                                shared.append({"kind": "shared", "tree": tree["id"], "engine": engine, "iterations": iterations, "reproduced": False,
                                               "reason": "exported policy disagrees", "unverified": {"shared": {"exploitability": value},
                                               "ownReport": {"exploitability": own}, "deltaChips": delta}})
                            elif (tree["peer"], engine) not in unscored and not cell.get("unscored"):
                                shared.append({"kind": "shared", "tree": tree["id"], "engine": engine, "iterations": iterations,
                                               "reproduced": True, "shared": {"exploitability": value}})
                        observations.append(row)
        return observations, shared

    def verdicts(self, replacements=None, **kwargs):
        return score.verdicts(self.panel, *self.records(**kwargs), replacements)


def check(result, text):
    found = [c for c in result["checks"] if text in c["check"]]
    assert len(found) == 1, (text, [c["check"] for c in result["checks"]])
    return found[0]


class ScoreTest(unittest.TestCase):
    def test_everything_passes(self):
        result = World().verdicts()
        self.assertEqual(result["overall"], "pass")
        self.assertEqual(len(result["checks"]), 10)
        self.assertTrue(all(c["verdict"] == "pass" for c in result["checks"]))
        self.assertEqual(check(result, "poker-flopsolve, fixed")["strictWins"], 30)
        self.assertEqual(check(result, "v3.0.0, timed")["all"]["tie"], 60)
        self.assertEqual(result["losses"], [])

    def test_tie_band_is_one_hundredth_of_a_point(self):
        tie = World().set(ids("P"), "candidate", "fixed", value=2.01).verdicts()
        c = check(tie, "poker-flopsolve, fixed")
        self.assertEqual((c["verdict"], c["all"]["tie"], c["strictWins"]), ("pass", 30, 0))
        lose = World().set(ids("P", count=7), "candidate", "fixed", value=2.0101).verdicts()
        c = check(lose, "poker-flopsolve, fixed")
        self.assertEqual((c["verdict"], c["all"]["loss"], c["all"]["win"]), ("fail", 7, 23))
        self.assertEqual(check(lose, "poker-flopsolve, timed")["verdict"], "pass")

    def test_twenty_four_of_thirty(self):
        six = ids("P", "flop", 3) + ids("P", "turn", 3)
        self.assertEqual(check(World().set(six, "candidate", "timed", value=3).verdicts(), "poker-flopsolve, timed")["verdict"], "pass")
        seven = six + ids("P", "turn")[3:4]
        self.assertEqual(check(World().set(seven, "candidate", "timed", value=3).verdicts(), "poker-flopsolve, timed")["verdict"], "fail")

    def test_street_minimum(self):
        # 25 of 30 overall, but only 10 of 15 flops.
        result = World().set(ids("O", "flop", 5), "candidate", "fixed", value=3).verdicts()
        c = check(result, "opensolver, fixed")
        self.assertEqual((c["all"]["win"], c["flop"]["win"], c["verdict"]), (25, 10, "fail"))
        four = World().set(ids("O", "flop", 4), "candidate", "fixed", value=3).verdicts()
        self.assertEqual(check(four, "opensolver, fixed")["verdict"], "pass")

    def test_median_over_repeats_not_repeats_as_trees(self):
        # Two bad repeats of five leave the median, and the tree, unchanged.
        result = World().set(ids("P"), "candidate", "fixed", value=[9, 9, 1, 1, 1]).verdicts()
        self.assertEqual(check(result, "poker-flopsolve, fixed")["all"]["win"], 30)
        result = World().set(ids("P", count=7), "candidate", "fixed", value=[9, 9, 9, 1, 1]).verdicts()
        self.assertEqual(check(result, "poker-flopsolve, fixed")["all"]["loss"], 7)

    def test_overrun_loses_the_timed_case(self):
        seven = ids("P", count=7)
        result = World().set(seven, "candidate", "timed", overrun=0.051).verdicts()
        c = check(result, "poker-flopsolve, timed")
        self.assertEqual((c["verdict"], c["all"]["loss"]), ("fail", 7))
        self.assertEqual(len(result["overruns"]), 35)
        # Exactly 5% is allowed, and one slow repeat does not move the median.
        self.assertEqual(check(World().set(seven, "candidate", "timed", overrun=0.05).verdicts(), "poker-flopsolve, timed")["verdict"], "pass")
        one = World().set(seven, "candidate", "timed", overrun=[0.5, 0.01, 0.01, 0.01, 0.01]).verdicts()
        self.assertEqual(check(one, "poker-flopsolve, timed")["verdict"], "pass")
        self.assertEqual(len(one["overruns"]), 7)
        # The fixed protocol has no budget.
        self.assertEqual(check(result, "poker-flopsolve, fixed")["verdict"], "pass")

    def test_peer_overrun_gives_the_case_to_the_candidate(self):
        world = World().set(ids("P"), "candidate", "timed", value=5).set(ids("P"), "peer", "timed", overrun=0.2)
        c = check(world.verdicts(), "poker-flopsolve, timed")
        self.assertEqual((c["verdict"], c["all"]["win"]), ("pass", 30))

    def test_both_overrun_is_a_failed_comparison(self):
        seven = ids("P", count=7)
        world = World().set(seven, "candidate", "timed", overrun=0.2).set(seven, "peer", "timed", overrun=0.2)
        result = world.verdicts()
        c = check(result, "poker-flopsolve, timed")
        self.assertEqual((c["all"]["failed"], c["all"]["win"], c["all"]["tie"], c["verdict"]), (7, 23, 0, "fail"))
        self.assertTrue(all(x.get("failedComparison") for x in result["losses"] if x["against"] == "peer"))

    def test_failed_runs_stay_in_the_denominator(self):
        seven = ids("P", count=7)
        for status in ("crash", "timeout", "oom"):
            result = World().set(seven, "candidate", "fixed", status=[status] * 3 + ["ok"] * 2).verdicts()
            c = check(result, "poker-flopsolve, fixed")
            self.assertEqual((c["all"]["loss"], c["all"]["missing"], c["verdict"]), (7, 0, "fail"))
            self.assertEqual(len(result["failedRuns"]), 21)
            self.assertEqual(check(result, "fixed-work runtime")["verdict"], "fail")
        # A peer that fails most repeats loses the tree. One failed repeat of five does not.
        peer = World().set(ids("P"), "candidate", "fixed", value=5).set(ids("P"), "peer", "fixed", status=["oom"] * 3 + ["ok"] * 2).verdicts()
        self.assertEqual(check(peer, "poker-flopsolve, fixed")["all"]["win"], 30)
        once = World().set(seven, "candidate", "fixed", status=["crash"] + ["ok"] * 4).verdicts()
        self.assertEqual(check(once, "poker-flopsolve, fixed")["verdict"], "pass")
        both = World().set(seven, "candidate", "fixed", status="crash").set(seven, "peer", "fixed", status="crash").verdicts()
        self.assertEqual(check(both, "poker-flopsolve, fixed")["all"]["failed"], 7)

    def test_peer_without_a_shared_score_is_withheld(self):
        result = World().verdicts(unscored={("opensolver", "peer")})
        for text in ("opensolver, fixed", "opensolver, timed", "opensolver: median gap"):
            c = check(result, text)
            self.assertEqual(c["verdict"], "unverified")
            self.assertIn("withheld", c["note"])
        self.assertEqual(check(result, "poker-flopsolve, fixed")["verdict"], "pass")
        self.assertEqual(check(result, "v3.0.0, fixed")["verdict"], "pass")
        self.assertEqual(result["overall"], "unverified")

    def test_self_reported_numbers_are_never_used(self):
        # The candidate reports a perfect result but its policy was not scored.
        world = World().set(ids("P"), "candidate", "fixed", unscored=True, selfValue=0.0)
        c = check(world.verdicts(), "poker-flopsolve, fixed")
        self.assertEqual((c["verdict"], c["all"]["missing"]), ("unverified", 30))

    def test_missing_peer_is_unverified(self):
        world = World()
        world.set(ids("O"), "peer", "fixed", absent=True).set(ids("O"), "peer", "timed", absent=True)
        result = world.verdicts()
        c = check(result, "opensolver, timed")
        self.assertEqual(c["verdict"], "unverified")
        self.assertIn("not run", c["note"])
        self.assertEqual(result["overall"], "unverified")

    def test_incomplete_repeats(self):
        result = World().set(ids("P", count=2), "candidate", "fixed", repeats=4).verdicts()
        c = check(result, "poker-flopsolve, fixed")
        self.assertEqual((c["verdict"], c["all"]["missing"]), ("unverified", 2))
        # Already beyond repair: 7 losses and 2 missing.
        world = World().set(ids("P", count=2), "candidate", "fixed", repeats=4).set(ids("P")[2:9], "candidate", "fixed", value=3)
        self.assertEqual(check(world.verdicts(), "poker-flopsolve, fixed")["verdict"], "fail")

    def test_fifty_four_of_sixty_against_the_baseline(self):
        six = ids("O", count=3) + ids("P", count=3)
        self.assertEqual(check(World().set(six, "candidate", "fixed", value=1.5).verdicts(), "v3.0.0, fixed")["verdict"], "pass")
        seven = six + ids("P")[3:4]
        result = World().set(seven, "candidate", "fixed", value=1.5).verdicts()
        c = check(result, "v3.0.0, fixed")
        self.assertEqual((c["verdict"], c["all"]["loss"]), ("fail", 7))
        self.assertEqual(check(result, "v3.0.0, timed")["verdict"], "pass")
        self.assertEqual(len(result["largeLosses"]), 7)

    def test_equal_time_median(self):
        # Ties everywhere, yet a worse median: the tie band does not apply to this check.
        result = World().set(ids("P"), "candidate", "timed", value=2.005).verdicts()
        self.assertEqual(check(result, "poker-flopsolve, timed")["verdict"], "pass")
        self.assertEqual(check(result, "poker-flopsolve: median gap")["verdict"], "fail")
        better = World().set(ids("P", count=14), "candidate", "timed", value=9).verdicts()
        self.assertEqual(check(better, "poker-flopsolve: median gap")["verdict"], "pass")
        worse = World().set(ids("P", count=16), "candidate", "timed", value=9).verdicts()
        self.assertEqual(check(worse, "poker-flopsolve: median gap")["verdict"], "fail")

    def test_cost_ratios(self):
        everything = ids("O") + ids("P")
        at = lambda ratio, field="clock": World().set(everything, "candidate", "fixed", **{field: 1000.0 * ratio if field == "clock" else 50000.0 * ratio})
        self.assertEqual(check(at(1.05).verdicts(), "fixed-work runtime")["verdict"], "pass")
        self.assertEqual(check(at(1.051).verdicts(), "fixed-work runtime")["verdict"], "fail")
        self.assertEqual(check(at(1.05, "peak").verdicts(), "peak resident memory")["verdict"], "pass")
        self.assertEqual(check(at(1.051, "peak").verdicts(), "peak resident memory")["verdict"], "fail")
        # 95th percentile of 60 ratios sits between the 57th and 58th. Three slow trees stay under it.
        tail = lambda n, ratio: World().set(everything[:n], "candidate", "fixed", clock=1000.0 * ratio).verdicts()
        self.assertEqual(check(tail(3, 5.0), "fixed-work runtime")["verdict"], "pass")
        self.assertEqual(check(tail(4, 1.25), "fixed-work runtime")["verdict"], "pass")
        self.assertEqual(check(tail(4, 1.26), "fixed-work runtime")["verdict"], "fail")
        # The median of the repeats is used, per tree.
        noisy = World().set(everything, "candidate", "fixed", clock=[9000.0, 9000.0, 1000.0, 1000.0, 1000.0]).verdicts()
        self.assertEqual(check(noisy, "fixed-work runtime")["verdict"], "pass")
        gap = World().set(everything[:1], "v3.0.0", "fixed", absent=True).verdicts()
        self.assertEqual(check(gap, "fixed-work runtime")["verdict"], "unverified")

    def test_every_loss_is_listed(self):
        world = World().set(["PF01"], "candidate", "fixed", value=2.05).set(["PT02"], "candidate", "fixed", value=2.5)
        result = world.verdicts()
        peer = {x["tree"]: x for x in result["losses"] if x["against"] == "peer"}
        self.assertEqual(set(peer), {"PF01", "PT02"})
        self.assertAlmostEqual(peer["PF01"]["marginPoints"], 0.05)
        self.assertFalse(peer["PF01"]["large"])
        self.assertTrue(peer["PT02"]["large"])
        self.assertEqual({x["tree"] for x in result["largeLosses"]}, {"PF01", "PT02"})  # both are large against v3.0.0

    def test_reserve_rule(self):
        world = World().set(["PF03"], "candidate", "fixed", absent=True)
        self.assertEqual(check(world.verdicts(), "poker-flopsolve, fixed")["verdict"], "unverified")
        swap = [{"out": "PF03", "in": "PFR1", "reason": "peer cannot build the tree"}]
        self.assertEqual(world.verdicts(swap)["overall"], "pass")
        for bad in ([{"out": "PF03", "in": "PFR2", "reason": "x"}], [{"out": "PF03", "in": "PTR1", "reason": "x"}],
                    [{"out": "PF03", "in": "PFR1"}], [{"out": "ZZ", "in": "PFR1", "reason": "x"}]):
            with self.assertRaises(ValueError):
                world.verdicts(bad)

    def test_comparisons_stay_within_one_run(self):
        # Run "mac": both Riffle builds on all 60 and the poker-flopsolve peer.
        # Run "linux": the OpenSolver trees again, with the peer, where the candidate is worse.
        world = World().set(ids("O"), "peer", "fixed", absent=True).set(ids("O"), "peer", "timed", absent=True)
        mac = [[dict(r, source="mac") for r in part] for part in world.records()]
        other = World().set(ids("O"), "candidate", "fixed", value=3).set(ids("O"), "candidate", "timed", value=3)
        linux = [[dict(r, source="linux") for r in part if r["tree"][0] == "O"] for part in other.records()]
        result = score.verdicts(world.panel, mac[0] + linux[0], mac[1] + linux[1])
        self.assertEqual(check(result, "opensolver, fixed")["all"]["loss"], 30)      # from the Linux run only
        self.assertEqual(check(result, "v3.0.0, fixed")["all"]["tie"], 60)           # from the first run named
        result = score.verdicts(world.panel, linux[0] + mac[0], linux[1] + mac[1])
        self.assertEqual(check(result, "v3.0.0, fixed")["all"]["loss"], 30)
        # A shared score from another run is never borrowed.
        result = score.verdicts(world.panel, mac[0], linux[1])
        self.assertEqual(check(result, "v3.0.0, fixed")["verdict"], "unverified")

    def test_same_binary_is_reported_as_a_control(self):
        everything = ids("O") + ids("P")
        world = World()
        for protocol in score.PROTOCOLS:
            world.set(everything, "candidate", protocol, binary="abc").set(everything, "v3.0.0", protocol, binary="abc")
        result = world.verdicts()
        for text in ("v3.0.0, fixed", "v3.0.0, timed", "fixed-work runtime", "peak resident memory"):
            self.assertIn("A/A control", check(result, text)["note"])
        self.assertNotIn("note", check(result, "poker-flopsolve, fixed"))
        self.assertNotIn("note", check(World().verdicts(), "v3.0.0, fixed"))

    def test_development_file_gets_no_threshold_verdict(self):
        world = World()
        world.panel["purpose"] = "development"
        world.set(ids("P"), "candidate", "fixed", value=9)
        result = world.verdicts()
        self.assertEqual(result["overall"], "development")
        c = check(result, "poker-flopsolve, fixed")
        self.assertEqual((c["verdict"], c["all"]["loss"]), ("development", 30))
        self.assertEqual(len(result["losses"]), 60)  # 30 against the peer and the same 30 against v3.0.0
        # A peer that was not scored is still withheld.
        self.assertEqual(check(world.verdicts(unscored={("opensolver", "peer")}), "opensolver, fixed")["verdict"], "unverified")

    def test_per_tree_table(self):
        result = World().set(["PF01"], "candidate", "timed", overrun=0.2).verdicts()
        row = next(r for r in result["perTree"] if r["tree"] == "PF01")
        self.assertEqual(row["fixed candidate"], {"percentOfPot": 1.0, "overran": False})
        self.assertEqual((row["timed candidate"]["overran"], row["timed vs peer"], row["fixed vs peer"], row["fixed vs v3.0.0"]), (True, "loss", "win", "tie"))

    def test_peer_fallback_takes_the_number_better_for_the_peer(self):
        # Shared evaluator says the peer is at 2.0; its own report says 0.995. The candidate is at 1.0.
        world = World().set(["OF01"], "peer", "timed", disagree=(0.995, 0.008))
        with_rule = world.verdicts()
        row = next(r for r in with_rule["perTree"] if r["tree"] == "OF01")
        self.assertEqual((row["timed peer"]["percentOfPot"], row["timed vs peer"]), (0.995, "tie"))
        self.assertEqual(check(with_rule, "opensolver, timed")["verdict"], "pass")
        self.assertEqual([x["tree"] for x in with_rule["peerFallback"]], ["OF01"] * 5)
        strict = score.verdicts(world.panel, *world.records(), None, (), fallback=False)
        self.assertEqual(next(r for r in strict["perTree"] if r["tree"] == "OF01")["timed vs peer"], "missing")
        self.assertEqual(check(strict, "opensolver, timed")["verdict"], "unverified")
        self.assertEqual(check(strict, "opensolver: median gap")["verdict"], "unverified")
        # The own report is the larger number: the shared evaluator's is used.
        other = World().set(["OF01"], "peer", "timed", value=0.5, disagree=(0.505, 0.008)).verdicts()
        row = next(r for r in other["perTree"] if r["tree"] == "OF01")
        self.assertEqual((row["timed peer"]["percentOfPot"], row["timed vs peer"]), (0.5, "loss"))

    def test_peer_fallback_limits(self):
        missing = lambda world: next(r for r in world.verdicts()["perTree"] if r["tree"] == "OF01")["timed vs peer"] == "missing"
        # Numbers further apart than the tie band: no value.
        self.assertTrue(missing(World().set(["OF01"], "peer", "timed", disagree=(1.9, 0.0101))))
        self.assertFalse(missing(World().set(["OF01"], "peer", "timed", disagree=(1.9, 0.01))))
        # The fixed-work rows of that tree were not all reproduced: no value.
        self.assertTrue(missing(World().set(["OF01"], "peer", "timed", disagree=(1.9, 0.005)).set(["OF01"], "peer", "fixed", unscored=True)))
        self.assertTrue(missing(World().set(["OF01"], "peer", "timed", disagree=(1.9, 0.005)).set(["OF01"], "peer", "fixed", disagree=(1.9, 0.005))))
        # Never for the candidate, and never in the fixed protocol.
        self.assertTrue(next(r for r in World().set(["OF01"], "candidate", "timed", disagree=(0.1, 0.005)).verdicts()["perTree"] if r["tree"] == "OF01")["timed vs peer"] == "missing")
        self.assertTrue(next(r for r in World().set(["OF01"], "peer", "fixed", disagree=(1.9, 0.005)).verdicts()["perTree"] if r["tree"] == "OF01")["fixed vs peer"] == "missing")
        # A negative own report is read as zero.
        low = World().set(["OF01"], "peer", "timed", disagree=(-0.004, 0.008)).verdicts()
        self.assertEqual(next(r for r in low["perTree"] if r["tree"] == "OF01")["timed peer"]["percentOfPot"], 0.0)

    def test_percentile(self):
        self.assertEqual(score.percentile([1, 2, 3, 4, 5], 0.5), 3)
        self.assertAlmostEqual(score.percentile(list(range(1, 61)), 0.95), 57.05)
        self.assertEqual(score.percentile([1, 2, math.inf], 0.95), math.inf)
        self.assertEqual(score.percentile([1] * 59 + [math.inf], 0.95), 1)

    def test_time_to_target_report(self):
        world = World()
        observations, shared = world.records()
        ladder = [{"kind": "observation", "tree": "PF01", "engine": "candidate", "protocol": "ladder", "status": "ok", "pot": POT,
                   "iterations": n, "clockMs": 10.0 * n, "self": {"exploitability": value}} for n, value in ((8, 0.5), (16, 0.09), (32, 0.01))]
        result = score.verdicts(world.panel, observations, shared, None, ladder)
        self.assertEqual(result["timeToTarget"], [{"tree": "PF01", "engine": "candidate", "updates": 16, "clockMs": 160.0,
                                                    "percentOfPot": 0.09, "evaluator": "self-reported"}])


if __name__ == "__main__":
    unittest.main()
