"""Checks for the explicit candidate, the load guards, the audit log and the replay.

    python3 competition/replay24/test_live.py KERNEL.so [--signed BOOK.bin] [--require-exact]

KERNEL.so is equity.so built from engine23/kernel.cpp. Everything runs on
the stand-in skeleton with the books shipped in engine23/. --signed adds
one check with a signed-regret book kept outside the repository.

The fixture header names the environment it was recorded in. There, the
default player must reproduce the recording exactly and every count must
equal the reference record. Anywhere else those two checks report how many
decisions differ and skip, because the player's actions are not
bit-identical across platforms. --require-exact turns such a skip into a
failure, for runs that are meant to be in the recording environment.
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
# Recorded by replay.py record in the reference Linux image named in the
# fixture header. The player and kernel of commit 62b1839 record the same
# bytes there. It replaces the fixture c46de678...784b recorded on macOS,
# which Linux does not reproduce.
FIXTURE_SHA256 = "403bc0c7c792ef92a295d6daac01a989de6e9a1a9bb399cf1756a45d5489c38f"
DECISIONS = 1467  # hero decisions in the fixture file, the same on every platform
# Replays of the fixture made in the recording environment.
RECORD = HERE / "records/signed-4.29B.json"
KERNEL = SIGNED = None
REQUIRE_EXACT = False


def digest(path):
    return sha256(Path(path).read_bytes()).hexdigest()


def setUpModule():
    global player, actions, states, head, fixture, scratch, books, here, gaps
    player, actions, states = replay.setup(HERE.parent, KERNEL, HERE / "standin")
    head, fixture, found = replay.load_fixture(FIXTURE)
    assert found == FIXTURE_SHA256, "fixture.ndjson changed"
    here = replay.environment(KERNEL)
    gaps = replay.environment_gaps(head.get("environment"), here)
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


_once = {}


def once(mode, **env):
    """Actions of a path that several checks share."""
    key = (mode, *sorted((k, str(v)) for k, v in env.items()))
    if key not in _once:
        _once[key] = run(mode, **env)[0]
    return _once[key]


def exact_here(case, found):
    """Return in the recording environment. Anywhere else report `found` and skip."""
    if not gaps:
        return
    message = (f"{found}. Exact replay is only guaranteed in the recording environment: "
               f"recorded on {replay.describe(head.get('environment'))}; running on "
               f"{replay.describe(here)} ({', '.join(gaps)} differ).")
    if REQUIRE_EXACT:
        case.fail(message)
    case.skipTest(message)


def by_street(found):
    return " ".join(f"{s}:{d}/{n}" for s, (n, d) in found["by_street"].items())


def record_again(name):
    out = scratch / name
    replay.record(types.SimpleNamespace(code=HERE.parent, kernel=KERNEL, skeleton=HERE / "standin",
                                        out=out, hands=head["hands"], seed=head["seed"]))
    return out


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
        """Exact in the recording environment. Elsewhere: the count, and a skip."""
        recorded, _ = run(None)
        self.assertEqual(len(recorded), DECISIONS)
        found = replay.differing(self.match, recorded)
        exact_here(self, f"{found['differing']} of {found['decisions']} decisions of the default "
                         f"player differ from the recording (street:differing/decisions {by_street(found)})")
        self.assertEqual(found["differing"], 0)
        # Closed loop as well: recording again gives the same hands, byte for byte.
        mine = record_again("again.ndjson").read_text().split("\n", 1)
        theirs = FIXTURE.read_text().split("\n", 1)
        self.assertEqual(mine[1], theirs[1])
        self.assertEqual({k: v for k, v in json.loads(mine[0]).items() if k != "environment"},
                         {k: v for k, v in head.items() if k != "environment"})
        if here == head["environment"]:
            self.assertEqual(mine[0], theirs[0])

    def test_default_match_replays_its_own_recording(self):
        """Every platform: what this environment records, it replays exactly."""
        first, second = record_again("local.ndjson"), record_again("local2.ndjson")
        self.assertEqual(digest(first), digest(second))
        local_head, local, _ = replay.load_fixture(first)
        self.assertEqual(local_head["environment"], here)
        paths = [replay.run_path(player, actions, states, local, mode, {}, local_head["seed"])[0]
                 for mode in (None, "match")]
        found = replay.differing(paths[1], paths[0])
        self.assertGreater(found["decisions"], 1000)
        self.assertEqual(found["differing"], 0)

    def test_log_changes_nothing_in_the_default(self):
        logged, report = run("match", RIFFLE_LIVE_LOG=scratch / "match.ndjson")
        self.assertEqual(logged, self.match)
        self.assertEqual(sum(s["decisions"] for s in report["live"]["streets"].values()), DECISIONS)

    def test_counts_equal_the_reference_record(self):
        """Every path against the replays kept from the recording environment."""
        record = json.loads(RECORD.read_text())
        # The record belongs to this fixture and was made where it was recorded.
        self.assertEqual(record["fixture"]["sha256"], FIXTURE_SHA256)
        self.assertEqual(record["environment"], head["environment"])
        self.assertEqual((record["recording_environment"], record["environment_gaps"]), (True, []))
        self.assertEqual(record["compare"]["match vs recorded"]["differing"], 0)
        recorded, _ = run(None)
        taken = dict(recorded=recorded, match=self.match, ensemble=self.ensemble, priced=once("priced"))
        if SIGNED:
            for label, path in record["paths"].items():
                # The record logged some of these paths. The log changes no action.
                if path.get("policy", {}).get("sha256") == digest(SIGNED) and path["mode"] in player.CANDIDATES:
                    taken[label] = once(path["mode"], **candidate(SIGNED))
        found = {key: replay.differing(taken[a], taken[b]) for key in record["compare"]
                 for a, b in [key.split(" vs ")] if a in taken and b in taken}
        self.assertGreaterEqual(len(found), 5)
        exact_here(self, "differing decisions here (reference record): " + ", ".join(
            f"{key} {value['differing']} ({record['compare'][key]['differing']})" for key, value in found.items()))
        for key, value in found.items():
            with self.subTest(key):
                self.assertEqual(value, record["compare"][key])

    def test_lead_protection_switch(self):
        """RIFFLE_LEAD_PROTECTION=1 is the default, 0 changes actions in locked hands and nowhere else."""
        left = lambda row: player.blinds_left(states.NUM_ROUNDS + 1 - row["round"], row["hero"])
        locked = {row["n"] for row in fixture if row["bankroll"] > left(row)}
        self.assertGreater(len(locked), 20)
        self.assertLess(len(locked), len(fixture) // 2)
        with self.assertRaisesRegex(ValueError, "RIFFLE_LEAD_PROTECTION must be 0 or 1"):
            run("match", RIFFLE_LEAD_PROTECTION="off")
        paths = {"match": {}, "ensemble": {}, "priced": {}, "candidate": candidate(self.book),
                 "candidate-priced": candidate(self.book)}
        for mode, env in paths.items():
            with self.subTest(mode):
                default = once(mode, **env)
                on, shown = run(mode, **env, RIFFLE_LEAD_PROTECTION=1)
                self.assertEqual(on, default)
                self.assertEqual(shown["lead_protection"], dict(on=True, locked_hands=len(locked)))
                off, shown = run(mode, **env, RIFFLE_LEAD_PROTECTION=0)
                self.assertEqual(shown["lead_protection"], dict(on=False, locked_hands=0))
                self.assertEqual(shown["illegal"], 0)
                changed = [(a, b) for a, b in zip(default, off) if a != b]
                self.assertGreater(len(changed), 10)
                # Every changed decision is in a locked hand, and protected most of them were
                # folds. A locked fold draws no random number, so later decisions of the same
                # player can differ too once the switch is off.
                self.assertTrue(all(a[0] in locked for a, _ in changed))
                self.assertGreater(sum(a[2] == "f" for a, _ in changed), 10)
                self.assertGreater(sum(b[2] != "f" for _, b in changed), 10)
                self.assertEqual([a for a in default if a[0] not in locked], [b for b in off if b[0] not in locked])
        # The switch reaches no mode that has no lead protection.
        self.assertEqual(run("chips", RIFFLE_LEAD_PROTECTION=0)[0], run("chips")[0])
        # Plain match without it is the chips mode, decision for decision.
        self.assertEqual(run("match", RIFFLE_LEAD_PROTECTION=0)[0], run("chips")[0])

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
        self.assertEqual(table, once("priced"))

    def test_signed_book_changes_actions(self):
        if not SIGNED:
            self.skipTest("no --signed book given")
        taken, report = run("candidate", **candidate(SIGNED))
        self.assertEqual((report["policy"]["feature_mode"], report["illegal"]), (0, 0))
        self.assertEqual(taken, once("candidate", **candidate(SIGNED)))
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
    if "--require-exact" in arguments:
        arguments.remove("--require-exact")
        REQUIRE_EXACT = True
    if len(arguments) < 1:
        raise SystemExit(__doc__)
    KERNEL = str(Path(arguments.pop(0)).resolve())
    program = unittest.main(argv=[sys.argv[0], *arguments], exit=False)
    # A skip is not a pass. Say what was skipped even without -v.
    for case, reason in program.result.skipped:
        print(f"SKIPPED {case.id().split('.')[-1]}: {reason}", file=sys.stderr)
    sys.exit(not program.result.wasSuccessful())
