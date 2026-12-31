"""Checks for the explicit candidate, the load guards, the audit log and the replay.

    python3 competition/replay24/test_live.py KERNEL.so [--signed BOOK.bin]

KERNEL.so is equity.so built from engine23/kernel.cpp. Everything runs on
the stand-in skeleton with the books shipped in engine23/. --signed adds
one check with a signed-regret book kept outside the repository.
"""
from hashlib import sha256
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest

HERE = Path(__file__).resolve().parent
BOOKS = HERE.parent / "engine23"
sys.path.insert(0, str(HERE))
import replay

FIXTURE = HERE / "fixture.ndjson"
# The fixture was recorded with the player and kernel of commit 62b1839,
# before the candidate and logging changes, by replay.py record.
FIXTURE_SHA256 = "c46de678c2bd8c07dcf30d69c449e3c1323721421d5d3365d3f74daf0854784b"
KERNEL = SIGNED = None


def digest(path):
    return sha256(Path(path).read_bytes()).hexdigest()


def setUpModule():
    global player, actions, states, head, fixture, scratch, books
    player, actions, states = replay.setup(HERE.parent, KERNEL, HERE / "standin")
    head, fixture, found = replay.load_fixture(FIXTURE)
    assert found == FIXTURE_SHA256, "fixture.ndjson changed"
    from engine23 import books
    temp = tempfile.TemporaryDirectory()
    unittest.addModuleCleanup(temp.cleanup)
    scratch = Path(temp.name)
    for name in list(os.environ):
        if name.startswith("RIFFLE_") and name != "RIFFLE_KERNEL":
            del os.environ[name]


def run(mode, **env):
    return replay.run_path(player, actions, states, fixture, mode,
                           {k: str(v) for k, v in env.items()}, head["seed"])


def events(path):
    return [json.loads(line) for line in Path(path).read_text().splitlines()]


def candidate(book):
    return dict(RIFFLE_CANDIDATE=book, RIFFLE_CANDIDATE_SHA256=digest(book))


class Loading(unittest.TestCase):
    def build(self, mode, **env):
        with replay.scoped({k: str(v) for k, v in env.items()}):
            return player.Player(mode=mode, seed=1)

    def test_shipped_feature_modes(self):
        pins = json.loads((BOOKS / "records/sha256.json").read_text())
        for name, mode in (("priced", 0), ("field", 0), ("clustered", 1), ("calibrated", 2)):
            meta = books.inspect(BOOKS / f"{name}.bin")
            self.assertEqual(meta["feature_mode"], mode)
            self.assertEqual(meta["sha256"], pins[f"{name}.bin"])
        self.assertEqual(self.build("ensemble").trained.book["feature_mode"], 2)
        self.assertEqual(self.build("priced").trained.book["feature_mode"], 0)

    def test_wrong_feature_mode_fails(self):
        # A mode-0 book in the calibrated slot, and the reverse.
        with self.assertRaisesRegex(books.BookMismatch, "needs feature mode 2 .* is mode 0"):
            self.build("ensemble", RIFFLE_CALIBRATED=BOOKS / "priced.bin")
        with self.assertRaisesRegex(books.BookMismatch, "needs feature mode 0 .* is mode 2"):
            self.build("priced", RIFFLE_PRICED=BOOKS / "calibrated.bin")
        with self.assertRaisesRegex(books.BookMismatch, "needs feature mode 0 .* is mode 2"):
            self.build("candidate", **candidate(BOOKS / "calibrated.bin"))
        with self.assertRaisesRegex(books.BookMismatch, "needs feature mode 0 .* is mode 1"):
            self.build("candidate-priced", **candidate(BOOKS / "clustered.bin"))

    def test_candidate_needs_book_and_pin(self):
        with self.assertRaisesRegex(books.BookMismatch, "RIFFLE_CANDIDATE=<book>"):
            self.build("candidate")
        with self.assertRaisesRegex(books.BookMismatch, "RIFFLE_CANDIDATE=<book>"):
            self.build("candidate", RIFFLE_CANDIDATE=BOOKS / "priced.bin")
        # The priced slot is not a way in.
        with self.assertRaisesRegex(books.BookMismatch, "RIFFLE_CANDIDATE=<book>"):
            self.build("candidate", RIFFLE_PRICED=BOOKS / "priced.bin")

    def test_wrong_hash_fails(self):
        other = digest(BOOKS / "field.bin")
        with self.assertRaisesRegex(books.BookMismatch, "pinned to SHA-256"):
            self.build("candidate", RIFFLE_CANDIDATE=BOOKS / "priced.bin", RIFFLE_CANDIDATE_SHA256=other)
        with self.assertRaisesRegex(books.BookMismatch, "pinned to SHA-256"):
            self.build("ensemble", RIFFLE_CALIBRATED_SHA256=other)
        with self.assertRaisesRegex(books.BookMismatch, "not a 64-digit"):
            self.build("priced", RIFFLE_PRICED_SHA256="0b1569")
        good = self.build("ensemble", RIFFLE_CALIBRATED_SHA256=digest(BOOKS / "calibrated.bin").upper())
        self.assertTrue(good.trained.book["pinned"])
        self.assertFalse(self.build("ensemble").trained.book["pinned"])

    def test_wrong_format_fails(self):
        data = (BOOKS / "priced.bin").read_bytes()
        cases = {"missing": None, "short": data[:64], "truncated": data[:-8],
                 "magic": b"RIFFLE23" + data[8:], "legacy": (BOOKS.parent / "train22/trained.rfl").read_bytes()}
        for name, body in cases.items():
            path = scratch / f"{name}.bin"
            if body is not None:
                path.write_bytes(body)
            with self.subTest(name), self.assertRaises(books.BookMismatch):
                self.build("priced", RIFFLE_PRICED=path)
            if body is not None:
                with self.subTest(name + " candidate"), self.assertRaises(books.BookMismatch):
                    self.build("candidate", **candidate(path))
        # Right header and length, damaged rows: the kernel's checksum refuses it.
        damaged = bytearray(data)
        damaged[5000] ^= 1
        path = scratch / "damaged.bin"
        path.write_bytes(damaged)
        with self.assertRaisesRegex(ValueError, "Corrupt or unreadable"):
            self.build("priced", RIFFLE_PRICED=path)
        with self.assertRaisesRegex(ValueError, "Corrupt or unreadable"):
            self.build("candidate", **candidate(path))


class Replay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.match, _ = run("match")
        cls.ensemble, cls.ensemble_report = run("ensemble")
        cls.book = BOOKS / "priced.bin"
        cls.candidate, cls.candidate_report = run("candidate", **candidate(cls.book))

    def test_standin_walks_the_whole_trained_tree(self):
        sys.path.insert(0, str(BOOKS))
        import test_prices
        with replay.scoped({"RIFFLE_PRICED": "", "RIFFLE_CALIBRATED": ""}):
            for mode, name in ((0, "priced.bin"), (2, "calibrated.bin")):
                test_prices.exercise(types.SimpleNamespace(kernel=Path(KERNEL), book=BOOKS / name, mode=mode))

    def test_default_match_is_unchanged(self):
        recorded, _ = run(None)
        self.assertEqual(len(recorded), 1469)
        self.assertEqual(replay.differing(self.match, recorded)["differing"], 0)
        # Closed loop as well: replaying the recording itself gives the same bytes.
        out = scratch / "again.ndjson"
        replay.record(types.SimpleNamespace(code=HERE.parent, kernel=KERNEL, skeleton=HERE / "standin",
                                            out=out, hands=head["hands"], seed=head["seed"]))
        self.assertEqual(digest(out), FIXTURE_SHA256)
        logged, report = run("match", RIFFLE_LIVE_LOG=scratch / "match.ndjson")
        self.assertEqual(logged, self.match)
        self.assertEqual(sum(s["decisions"] for s in report["live"]["streets"].values()), 1469)

    def test_priced_variable_does_not_reach_ensemble(self):
        for other in ("field.bin", "priced.bin"):
            taken, report = run("ensemble", RIFFLE_PRICED=BOOKS / other)
            self.assertEqual(taken, self.ensemble)
            self.assertEqual(report["policy"]["sha256"], digest(BOOKS / "calibrated.bin"))
            self.assertEqual(report["policy"]["feature_mode"], 2)

    def test_candidate_book_changes_actions(self):
        report = self.candidate_report
        self.assertEqual((report["policy"]["feature_mode"], report["policy"]["sha256"], report["illegal"]),
                         (0, digest(self.book), 0))
        self.assertGreater(replay.differing(self.candidate, self.ensemble)["differing"], 0)
        self.assertGreater(sum(report["switches"].values()), 0)
        # A different mode-0 book in the same slot plays differently again.
        other, second = run("candidate", **candidate(BOOKS / "field.bin"))
        self.assertEqual(second["policy"]["sha256"], digest(BOOKS / "field.bin"))
        self.assertGreater(replay.differing(other, self.candidate)["differing"], 0)
        table, third = run("candidate-priced", **candidate(self.book))
        self.assertEqual(third["illegal"], 0)
        # With the same book, the explicit table path is the shipped priced mode.
        self.assertEqual(table, run("priced")[0])

    def test_signed_book_changes_actions(self):
        if not SIGNED:
            self.skipTest("no --signed book given")
        taken, report = run("candidate", **candidate(SIGNED))
        self.assertEqual((report["policy"]["feature_mode"], report["illegal"]), (0, 0))
        self.assertGreater(replay.differing(taken, self.ensemble)["differing"], 0)

    def test_log_changes_nothing_and_adds_up(self):
        for mode, env in (("ensemble", {}), ("candidate", candidate(self.book)),
                          ("candidate", dict(candidate(self.book), RIFFLE_TRANSLATE_BP=150))):
            with self.subTest(mode=mode, bound=env.get("RIFFLE_TRANSLATE_BP", 0)):
                log = scratch / f"{mode}-{len(env)}.ndjson"
                quiet, plain = run(mode, **env)
                taken, report = run(mode, **env, RIFFLE_LIVE_LOG=log)
                self.assertEqual(taken, quiet)
                self.assertEqual({k: v for k, v in report.items() if k not in ("live", "env")},
                                 {k: v for k, v in plain.items() if k != "env"})
                rows = events(log)
                loaded = [r for r in rows if r["event"] == "policy"]
                self.assertEqual({(r["sha256"], r["feature_mode"]) for r in loaded},
                                 {(report["policy"]["sha256"], report["policy"]["feature_mode"])})
                lookups = [r for r in rows if r["event"] == "lookup"]
                count = lambda *names: sum(r["outcome"] in names for r in lookups)
                fallback = report["fallback"]
                self.assertEqual(len(lookups), sum(a for a, _ in report["lookups"].values()))
                self.assertEqual(count("exact", "translated"), sum(b for _, b in report["lookups"].values()))
                self.assertEqual(count("off_tree", "rejected"), fallback["off_tree"])
                self.assertEqual(count("unvisited", "translated_unvisited"), fallback["unvisited"])
                self.assertEqual(count("translated"), report["translated"])
                switched = sum(r["switched"] for r in rows if r["event"] == "decision")
                self.assertEqual(switched, sum(report["switches"].values()))
                self.assertEqual(sum(r["event"] == "hand" for r in rows), head["hands"])
                self.assertTrue(all(r["effective_stack"] >= 0 and r["pot"] >= 3 for r in lookups))

    def test_translation_is_bounded_and_keeps_the_grid(self):
        bound = 150
        env = candidate(self.book)
        run("candidate", **env, RIFFLE_LIVE_LOG=scratch / "exact.ndjson")
        taken, report = run("candidate", **env, RIFFLE_TRANSLATE_BP=bound,
                            RIFFLE_LIVE_LOG=scratch / "near.ndjson")
        exact = [r for r in events(scratch / "exact.ndjson") if r["event"] == "lookup"]
        near = [r for r in events(scratch / "near.ndjson") if r["event"] == "lookup"]
        self.assertEqual(len(exact), len(near))
        self.assertEqual(report["illegal"], 0)
        moved = 0
        for a, b in zip(exact, near):
            self.assertEqual((a["tree"], a["distance_bp"]), (b["tree"], b["distance_bp"]))
            if a["tree"] == "on":
                # On the tree, a bound must not change the node or the row.
                self.assertEqual((a["distance_bp"], a["accepted"], b["accepted"]), (0, None, None))
                self.assertEqual((a["node"], a["row"], a["outcome"]), (b["node"], b["row"], b["outcome"]))
                self.assertIn(a["outcome"], ("exact", "unvisited"))
                continue
            self.assertEqual((a["outcome"], a["accepted"]), ("off_tree", False))
            within = b["distance_bp"] is not None and b["distance_bp"] <= bound
            self.assertEqual(b["accepted"], within)
            if within:
                self.assertIn(b["outcome"], ("translated", "translated_unvisited", "rejected"))
                self.assertGreater(b["distance_bp"], 0)
                moved += 1
            else:
                self.assertEqual(b["outcome"], "off_tree")
        self.assertGreater(moved, 0)
        self.assertGreater(sum(r["tree"] == "off" for r in exact), moved)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("tests require assertions")
    arguments = sys.argv[1:]
    if "--signed" in arguments:
        at = arguments.index("--signed")
        SIGNED = Path(arguments[at + 1]).resolve()
        del arguments[at:at + 2]
    if len(arguments) < 1:
        raise SystemExit(__doc__)
    KERNEL = str(Path(arguments.pop(0)).resolve())
    unittest.main(argv=[sys.argv[0], *arguments])
