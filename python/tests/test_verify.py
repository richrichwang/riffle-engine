"""The Python checker of certified playbooks, against an export made by the engine."""
import importlib.util
import json
from pathlib import Path
import random
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest

import riffle_engine as r

HAS_NUMPY = importlib.util.find_spec("numpy") is not None
NAMES = ("game", "full0", "full1", "book0", "book1")


def load(path):
    return json.loads(Path(path).read_text())


def dump(path, value):
    """Write compact JSON with JavaScript's number text, as the engine does."""
    from riffle_engine.verify import compact
    Path(path).write_text(compact(value))


class NumberTextTests(unittest.TestCase):
    def test_numbers_are_written_as_javascript_writes_them(self):
        from riffle_engine.verify import compact, js_number
        known = {0.0: "0", -0.0: "0", 1.0: "1", 100: "100", 0.1: "0.1", 1e21: "1e+21", 1e20: "100000000000000000000",
                 1e-6: "0.000001", 1e-7: "1e-7", 1.5e-7: "1.5e-7", 5e-324: "5e-324", -2.5: "-2.5",
                 123456789012345680000.0: "123456789012345680000", 1.7976931348623157e308: "1.7976931348623157e+308",
                 2 ** 53 + 1: "9007199254740992", 0.30000000000000004: "0.30000000000000004"}
        for value, text in known.items():
            self.assertEqual(js_number(value), text)
        rng = random.Random(7)
        values = [struct.unpack("<d", struct.pack("<Q", rng.getrandbits(64)))[0] for _ in range(4000)]
        values += [rng.random() * 10 ** rng.randint(-12, 25) for _ in range(4000)]
        values = [v for v in values if v == v and abs(v) != float("inf")]
        script = ("const a=JSON.parse(require('fs').readFileSync(0,'utf8'));"
                  "console.log(JSON.stringify(a.map(h=>JSON.stringify(Buffer.from(h,'hex').readDoubleBE(0)))))")
        node = subprocess.run([r._command()[0], "-e", script], capture_output=True, encoding="utf-8", check=True,
                              input=json.dumps([struct.pack(">d", v).hex() for v in values]))
        self.assertEqual([js_number(v) for v in values], json.loads(node.stdout))
        self.assertEqual(compact({"a": [1.0, True, None, "x\"y\n"], "b": {}}), '{"a":[1,true,null,"x\\"y\\n"],"b":{}}')


@unittest.skipUnless(HAS_NUMPY, "the checker needs numpy")
class VerifyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="riffle-verify-")
        cls.root = Path(cls.tmp.name)
        cls.honest = cls.root / "example"
        cls.record = r.certify(folder=cls.honest)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def copy(self, name, keep_record=False):
        target = self.root / name
        shutil.copytree(self.honest, target)
        if not keep_record:
            (target / "certificate.json").unlink()
        return target

    def test_honest_export_is_verified_with_the_engines_numbers(self):
        self.assertEqual(self.record["status"], "verified")
        out = r.verify_files(self.honest)
        self.assertEqual(out["exit"], 0)
        self.assertTrue(out["verified"])
        self.assertEqual(out["fullPolicy"], [False, False])
        c = self.record["certificate"]
        self.assertEqual(out["sha256"], c["sha256"])
        self.assertEqual((out["bytes"], out["fullBytes"]), (c["bytes"], c["fullBytes"]))
        self.assertTrue(out["certificate"]["sameFiles"])
        self.assertLess(out["certificate"]["worstDifferenceOfPot"], 1e-12)
        for mine, theirs in zip(out["seats"], c["seats"]):
            for key in ("baseValue", "baseFloor", "value", "floor"):
                self.assertAlmostEqual(mine[key], theirs[key], delta=1e-10 * c["pot"])
        self.assertAlmostEqual(out["increase"], c["increase"], delta=1e-10 * c["pot"])
        # The engine's own two evaluators and its explanation, through the same package.
        self.assertTrue(r.check(self.honest)["certified"])
        self.assertIn("Rule 1", r.explain(self.honest))
        self.assertEqual(r.verify_files(self.copy("files-only"), files_only=True)["exit"], 0)

    def test_the_checker_runs_the_reviewed_evaluator(self):
        from riffle_engine import verify
        reviewed = Path(__file__).resolve().parents[2] / "research/solver/review/third.py"
        self.assertEqual(Path(verify.third.__file__).read_bytes(), reviewed.read_bytes())

    def test_a_worse_strategy_fails(self):
        folder = self.copy("worse")
        book = load(folder / "book0.json")
        for rule in book["rules"]:
            rule["rows"] = [[book["denominator"]] + [0] * (len(row) - 1) for row in rule["rows"]]
        dump(folder / "book0.json", book)
        out = r.verify_files(folder)
        self.assertEqual(out["exit"], 1)
        self.assertFalse(out["verified"])
        self.assertTrue(any("seat 0" in reason for reason in out["failed"]))
        self.assertGreater(out["increase"], 0.001 * out["pot"])
        self.assertFalse(r.check(folder)["certified"])

    def test_changed_bytes_do_not_match_the_record(self):
        folder = self.copy("reordered", keep_record=True)
        book = load(folder / "book1.json")
        book["rules"].reverse()  # the same strategy in other bytes
        dump(folder / "book1.json", book)
        out = r.verify_files(folder)
        self.assertEqual(out["exit"], 1)
        self.assertEqual(out["certificate"]["changed"], ["book1.json"])
        self.assertLess(out["certificate"]["worstDifferenceOfPot"], 1e-12)
        # Judged on the five files alone it still holds every limit.
        self.assertEqual(r.verify_files(folder, files_only=True)["exit"], 0)
        (folder / "certificate.json").write_text("{}")
        self.assertEqual(r.verify_files(folder)["exit"], 1)

    def test_files_that_are_not_canonical_or_not_in_the_schema_are_refused(self):
        def refused(name, file, change, pattern):
            folder = self.copy(name)
            path = folder / (file + ".json")
            path.write_text(change(path.read_text()))
            out = r.verify_files(folder)
            self.assertEqual(out["exit"], 2, name)
            self.assertRegex(out["refused"], pattern)

        pretty = lambda text: json.dumps(json.loads(text), indent=1)
        refused("pretty-baseline", "full0", pretty, "full0.json is not in canonical form")
        refused("pretty-book", "book1", pretty, "book1.json is not in canonical form")
        refused("trailing-newline", "game", lambda t: t + "\n", "canonical")
        refused("padded-number", "book0", lambda t: t.replace('"pot":100,', '"pot":100.0,'), "canonical")
        refused("exponent", "book0", lambda t: t.replace('"pot":100,', '"pot":1e2,'), "canonical")
        refused("repeated-key", "book0", lambda t: t.replace('"seat":0,', '"seat":0,"seat":0,'), "canonical")
        refused("not-json", "book0", lambda t: t[:-1], "not JSON")
        refused("not-finite", "book0", lambda t: t.replace('"pot":100,', '"pot":NaN,'), "not finite|not JSON")
        refused("extra-key", "full1", lambda t: '{"note":"x",' + t[1:], "keys differ")
        refused("other-pot", "game", lambda t: t.replace('"pot":100,', '"pot":101,'), "does not match game.json")
        refused("wrong-seat", "book0", lambda t: t.replace('"seat":0,', '"seat":1,'), "seat 0")

        def edit(name, file, change, pattern):
            folder = self.copy(name)
            value = load(folder / (file + ".json"))
            change(value)
            dump(folder / (file + ".json"), value)
            out = r.verify_files(folder)
            self.assertEqual(out["exit"], 2, name)
            self.assertRegex(out["refused"], pattern)

        def short_row(book):
            book["rules"][0]["rows"][0][0] -= 1

        def lost_hand(book):
            book["rules"][0]["hands"].pop()

        def twice(book):
            book["rules"][1]["hands"].append(book["rules"][0]["hands"][0])

        def grouped_baseline(book):
            book["rules"][0]["hands"] += book["rules"].pop()["hands"]

        def leaky_baseline(book):
            row = book["rules"][0]["rows"][0]
            row[row.index(max(row))] -= 1e-9

        def missing_decision(book):
            book["decisions"].pop()
            for rule in book["rules"]:
                rule["rows"].pop()

        edit("short-row", "book0", short_row, "do not sum to the denominator")
        edit("lost-hand", "book0", lost_hand, "missing or listed twice")
        edit("hand-twice", "book1", twice, "missing or listed twice")
        edit("grouped-baseline", "full0", grouped_baseline, "one unrounded rule per reachable hand")
        edit("leaky-baseline", "full1", leaky_baseline, "do not sum to one")
        edit("missing-decision", "book0", missing_decision, "decision list differs")
        missing = self.copy("missing-file")
        (missing / "full1.json").unlink()
        self.assertEqual(r.verify_files(missing)["exit"], 2)

    def test_full_policies_in_place_of_playbooks_are_reported_as_such(self):
        folder = self.copy("full")
        for p in (0, 1):
            shutil.copyfile(folder / ("full%d.json" % p), folder / ("book%d.json" % p))
        out = r.verify_files(folder)
        self.assertEqual(out["exit"], 0)
        self.assertEqual(out["fullPolicy"], [True, True])
        self.assertEqual(out["ratio"], 1)
        self.assertEqual(out["increase"], 0)

    def test_command_line_exit_codes(self):
        def run(*args):
            return subprocess.run([sys.executable, "-m", "riffle_engine.verify", *map(str, args)],
                                  capture_output=True, encoding="utf-8", check=False)

        good = run(self.honest)
        self.assertEqual(good.returncode, 0, good.stderr)
        self.assertTrue(good.stdout.startswith("VERIFIED: "))
        self.assertTrue(json.loads(run(self.honest, "--json").stdout)["verified"])
        worse = self.copy("worse-cli")
        book = load(worse / "book1.json")
        for rule in book["rules"]:
            rule["rows"] = [[book["denominator"]] + [0] * (len(row) - 1) for row in rule["rows"]]
        dump(worse / "book1.json", book)
        bad = run(worse)
        self.assertEqual(bad.returncode, 1)
        self.assertTrue(bad.stdout.startswith("NOT VERIFIED: "))
        padded = self.copy("padded-cli")
        (padded / "book0.json").write_text((padded / "book0.json").read_text() + " ")
        refused = run(padded)
        self.assertEqual(refused.returncode, 2)
        self.assertTrue(refused.stdout.startswith("REFUSED: "))
        self.assertEqual(run().returncode, 2)
        self.assertEqual(run(self.honest, "--unknown").returncode, 2)
        # python -m riffle_engine passes its arguments to the bundled command line.
        engine = subprocess.run([sys.executable, "-m", "riffle_engine", "--check", str(self.honest)],
                                capture_output=True, encoding="utf-8", check=False)
        self.assertEqual(engine.returncode, 0, engine.stderr)
        self.assertTrue(engine.stdout.startswith("CERTIFIED"))


if __name__ == "__main__":
    unittest.main()
