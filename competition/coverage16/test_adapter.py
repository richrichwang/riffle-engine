"""Run with the same Python environment as the match runner."""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from types import SimpleNamespace
import unittest

spec = spec_from_file_location("coverage_runner", Path(__file__).with_name("match.py"))
runner = module_from_spec(spec)
spec.loader.exec_module(runner)


class TestFlags(unittest.TestCase):
    def test_only_discard_flags_change_after_both_discards(self):
        for variant in ("published", "paired"):
            for seat in (0, 1):
                seen = []
                cfr = SimpleNamespace(_last_lookup_hit=True)
                expected = {1: .5, 3: .5}

                def upstream(**kwargs):
                    seen.append(kwargs)
                    return expected

                cfr.get_action_probs = upstream
                counts = runner.instrument(SimpleNamespace(cfr=cfr), variant)
                for street in (0, 2, 3, 4, 5, 6):
                    request = dict(street=street, player=seat, bb_discarded=seat == 1,
                                   sb_discarded=seat == 0, pot=4, effective_stack=398,
                                   legal_actions=[1, 3], betting_history=[(0, 1)])
                    response = cfr.get_action_probs(**request)
                    self.assertIs(response, expected)
                    wanted = request.copy()
                    if street >= 4 and variant == "paired":
                        wanted.update(bb_discarded=True, sb_discarded=True)
                    self.assertEqual(seen[-1], wanted)
                    self.assertEqual(counts[street]["hits"], 1)
                    self.assertNotEqual(request["sb_discarded"], request["bb_discarded"])

    def test_guard_against_an_upstream_fix(self):
        cfr = SimpleNamespace(get_action_probs=lambda **kwargs: {})
        runner.instrument(SimpleNamespace(cfr=cfr), "paired")
        with self.assertRaises(RuntimeError):
            cfr.get_action_probs(street=4, bb_discarded=True, sb_discarded=True)


if __name__ == "__main__":
    unittest.main()
