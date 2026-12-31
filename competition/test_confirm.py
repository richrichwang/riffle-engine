"""Check the confirmation runner, its seeds and plan, and the verdict's response to every fault.

    python3 competition/test_confirm.py                         # no engine needed
    python3 competition/test_confirm.py --engine CACHE BOOKS    # also real matches with faulty bots

The first form drives the real runner with a stand-in match process (this file,
`fake-child`), so every row passes through the runner's own code. The second also
plays short matches in the pinned engine, with match.py's bot processes wrapped
to misbehave on the wire (`faulty-bot`). It needs pkrbot, a compiler, the verified
MIT cache and a directory holding q0.h4.bin.
"""
from contextlib import redirect_stderr, redirect_stdout
from fractions import Fraction
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
Q0 = "ef42457002d6ee20658b38833e8a6a878f8a615d43dd5a08ca3c469416eff552"   # audit package, q0.h4.bin


# ---- Stand-in processes (run as subprocesses of the runner under test) -------------------

def fake_row(spec, kind="ok"):
    """What the match process writes, without playing: chips follow a fixed rule per policy."""
    seed, opponent, seat, label = spec["seed"], spec["opponent"], spec["seat"], spec["label"]
    index = spec.get("index", 0)
    books = spec["policy"]["books"]
    chips = 100 if books else 60
    if opponent == "5" and seat == 1:       # the incumbent loses a third of these, the candidate draws some
        chips = 0 if books and index % 8 == 1 else -40 if not books and index % 3 == 0 else chips
    deals = hashlib.sha256(f"deals of {seed}".encode()).hexdigest()
    env = spec["policy"]["env"]
    strategy = dict(lead_protection=env.get("RIFFLE_LEAD_PROTECTION", "1") == "1", locked_hands=index % 5,
                    translate_bp=int(env.get("RIFFLE_TRANSLATE_BP", "0")) if spec["policy"]["mode"] != "match" else None)
    live = dict(policies=[dict(name="candidate", file=b["file"], sha256=b["sha256"], feature_mode=b["feature_mode"],
                               pinned=True) for b in books.values()],
                hands=spec["hands"], decisions=2000, lookups=1000 if books else 0, proposals=500 if books else 0,
                switches=15 if books else 0, outcomes=dict(exact=500, off_tree=450, unvisited=50) if books else {},
                streets={})
    row = dict(type="match", stage=spec["stage"], opponent=opponent, mode=label, riffle_mode=spec["policy"]["mode"],
               seed=seed, seat=seat, chips=chips, hands=spec["hands"], deals=deals, deals_expected=deals, status="ok",
               actions=[{"K": 5}, {"K": 5}], seconds=[4.0, 2.0], slowest=[0.3, 0.02], queries=[3000, 2500],
               forfeits=[0, 0], exits=[0, 0], metrics=dict(peak_kib=30000, fallback=dict(off_tree=500, unvisited=0)),
               live=live, strategy=strategy)
    if opponent.startswith("dev-"):
        row["opponent_digest"] = hashlib.sha256(opponent.encode()).hexdigest()
    side, _, what = kind.partition("-")
    if kind == "ok":
        return row
    if side == "harness":
        row.update(chips=None, hands=412, deals=hashlib.sha256(b"partial").hexdigest())
        failure = dict(by="harness", kind="harness_error", detail="the hand was not zero-sum")
    elif what == "policy_inactive":
        row["live"].update(lookups=0, proposals=0, switches=0, outcomes={})
        failure = dict(by="riffle", kind="policy_inactive", detail="zero table lookups")
    else:
        failure = dict(by=side, kind=what, detail=f"injected {what}")
        if what == "timeout":
            row["seconds"][side == "opponent"] = 60.0
        if what == "crash" and side == "riffle":
            row.update(chips=-900)
            del row["metrics"], row["live"]
    row.update(status="failed", failure=[dict(failure, hand=7, count=1)])
    return row


def fake_child(spec_path):
    spec = json.loads(Path(spec_path).read_text())
    scenario = json.loads(Path(os.environ["CONFIRM_FAKE"]).read_text()) if os.environ.get("CONFIRM_FAKE") else {}
    spec["index"] = scenario.get("order", {}).get(str(spec["seed"]), 0)
    kind = scenario.get("faults", {}).get(f"{spec['seed']}-{spec['opponent']}-{spec['seat']}-{spec['label']}", "ok")
    time.sleep(scenario.get("sleep", 0))
    if kind == "die":
        print("stand-in match process dying on request")
        sys.exit(3)
    if kind == "hang":
        subprocess.Popen([sys.executable, "-c", "import time; time.sleep(600)"])   # a bot that must also end
        time.sleep(600)
    if kind == "garbage":
        Path(spec["result"]).write_text("not json")
        sys.exit(0)
    row = fake_row(dict(spec, seed=spec["seed"] + 1) if kind == "other" else spec,
                   "ok" if kind == "other" else kind)
    Path(spec["result"]).write_text(json.dumps(row))
    sys.exit(0)


def faulty_bot(argv):
    """match.py's bot process, misbehaving on the wire. CONFIRM_TEST_FAULT=<kind>@<n>.

    n counts the bot's decisions (for bad-ack: its end-of-hand acknowledgements).
    bad-raise  answer R100000        garble  answer X?           bad-ack  acknowledge with F
    exit       leave with status 3   raise   raise in the bot    slow     one answer after 10.6 s
    drain      eight answers of 8.5 s each, more than the whole 60 s clock
    """
    root = Path(argv[0])
    kind, _, at = os.environ["CONFIRM_TEST_FAULT"].partition("@")
    at = int(at)
    sys.path.insert(0, str(HERE))
    sys.path.insert(0, str(root / "0/python_skeleton"))
    from skeleton import runner
    send, start = runner.Runner.send, runner.Runner.__init__
    seen = dict(decision=0, ack=0)

    def init(self, pokerbot, socketfile):
        start(self, pokerbot, socketfile)
        decide = pokerbot.get_action

        def get_action(*args):
            self.deciding = True
            return decide(*args)

        pokerbot.get_action, self.deciding = get_action, False

    def wire(self, text):
        self.socketfile.write(text + "\n")
        self.socketfile.flush()

    def faulty(self, action):
        what = "decision" if self.deciding else "ack"
        self.deciding = False
        seen[what] += 1
        n = seen[what]
        if what == "ack":
            return wire(self, "F") if kind == "bad-ack" and n == at else send(self, action)
        if kind == "bad-raise" and n == at:
            return wire(self, "R100000")
        if kind == "garble" and n == at:
            return wire(self, "X?")
        if kind == "exit" and n == at:
            os._exit(3)
        if kind == "raise" and n == at:
            raise RuntimeError("injected failure inside the bot")
        if kind == "slow" and n == at:
            time.sleep(10.6)
        if kind == "drain" and at <= n < at + 8:
            time.sleep(8.5)
        return send(self, action)

    runner.Runner.__init__, runner.Runner.send = init, faulty
    import match
    match.worker(root, *argv[1:])


def stand_in_kernel(folder, modes):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "equity.so").write_bytes(b"stand-in kernel")
    return dict(sha256=hashlib.sha256(b"stand-in kernel").hexdigest(), command=["g++"], compiler="stand-in")


FACTS = dict(game_clock=60.0, enforce_clock=True, response_timeout=10.0, rounds=1000, stack=400, blinds=[1, 2])
CODE = dict(revision="c" * 40, tree="d" * 64)


def stand_ins(confirm):
    """Replace what needs the pinned files and a git checkout. The real ones are restored at the end."""
    confirm.prepare = lambda cache, ids, **_: None
    confirm.engine_facts = lambda cache: dict(FACTS)
    confirm.code_identity = lambda root=None: dict(CODE, dirty=False)


def drive(plan_path, plan_digest, log, folder, books):
    """A whole runner in its own process, for the test that signals it."""
    import confirm
    import paired
    stand_ins(confirm)
    design = confirm.design_of(paired.load_plan(plan_path, plan_digest))
    fingerprint = confirm.verify(design, folder, Path(books), installed="1.0.4")
    out = confirm.run(design, fingerprint, log, Path(folder) / "w", folder, books, jobs=2, say=lambda *_: None,
                      command=[sys.executable, str(HERE / "test_confirm.py"), "fake-child"], builder=stand_in_kernel)
    print(json.dumps(out))


if __name__ == "__main__" and sys.argv[1:2] == ["fake-child"]:
    fake_child(sys.argv[2])
if __name__ == "__main__" and sys.argv[1:2] == ["faulty-bot"]:
    faulty_bot(sys.argv[2:])
    sys.exit(0)
if __name__ == "__main__" and sys.argv[1:2] == ["drive"]:
    drive(*sys.argv[2:])
    sys.exit(0)

import confirm                                                     # noqa: E402
import paired                                                      # noqa: E402
import screen                                                      # noqa: E402
import seeds as seed_lists                                         # noqa: E402
from confirm import Refusal                                        # noqa: E402

work = Path(tempfile.mkdtemp())
FAKE = [sys.executable, str(HERE / "test_confirm.py"), "fake-child"]


def fails(call, error=ValueError):
    try:
        call()
    except error:
        return True
    return False


def quiet(*_):
    pass


def rows_of(path):
    return [json.loads(line) for line in Path(path).read_text().splitlines()]


def matches_of(path):
    return [row for row in rows_of(path) if row["type"] == "match"]


def scenario(name, **content):
    path = work / f"{name}.scenario.json"
    path.write_text(json.dumps(content))
    os.environ["CONFIRM_FAKE"] = str(path)


# ---- Seeds -------------------------------------------------------------------------------

G = 20261231
confirmation = seed_lists.confirmation(G)
assert len(confirmation) == len(set(confirmation)) == 160 and confirmation == seed_lists.confirmation(G)
assert all(type(s) is int and 2 ** 32 <= s < 2 ** 48 for s in confirmation)
assert confirmation[0] == int.from_bytes(hashlib.sha256(f"riffle-seeds/1:{G}:confirmation:0".encode()).digest()[:6], "big")
assert seed_lists.confirmation(G + 1) != confirmation and seed_lists.confirmation(G, 200)[:160] == confirmation
development = seed_lists.development(G, 64)
assert len(set(development)) == 64 and development == seed_lists.development(G, 64)
assert seed_lists.development(G, 10, first=54) == development[54:]
# Disjoint whatever the counts: against the longest confirmation list a plan may hold.
for generator in (0, 1, G, 2 ** 40):
    longest = set(seed_lists.confirmation(generator, seed_lists.RESERVED))
    assert not longest & set(seed_lists.development(generator, 500)) and len(longest) == 4096
# The avoidance itself: a development stream told to avoid its own values yields others.
plain = seed_lists.take(G, "development", 5)
assert not set(plain) & set(seed_lists.take(G, "development", 5, avoid=plain))
assert fails(lambda: seed_lists.confirmation(G, 0)) and fails(lambda: seed_lists.confirmation(G, 4097))
assert fails(lambda: seed_lists.development(G, 3, first=-1)) and fails(lambda: seed_lists.take("7", "x", 1))
# Archived panels used small seed numbers; none can recur.
assert min(confirmation + development) > 10 ** 9
out = work / "seedfiles"
out.mkdir()
with redirect_stdout(io.StringIO()) as printed:
    assert seed_lists.main(["--generator-seed", str(G), "--out-dir", str(out)]) == 0
listed = json.loads((out / "confirmation-seeds.json").read_text())
assert listed["seeds"] == confirmation and listed["count"] == 160 and listed["generator_seed"] == G
assert json.loads((out / "development-seeds.json").read_text())["seeds"] == development
assert hashlib.sha256((out / "confirmation-seeds.json").read_bytes()).hexdigest() in printed.getvalue()
with redirect_stderr(io.StringIO()):
    assert fails(lambda: seed_lists.main(["--generator-seed", str(G), "--out-dir", str(out)]), SystemExit)

# ---- The plan ----------------------------------------------------------------------------

book = work / "books" / "q0.h4.bin"
book.parent.mkdir()
# A stand-in book with a valid header: magic, version 2301, feature mode 0, two rows.
import struct                                                      # noqa: E402
book.write_bytes(struct.pack("<12Q", 0x334b434150464952, 2301, 1, 2, 3, 0, 0, 2, 0, 0, 0, 0) + bytes(24))
BOOK = hashlib.sha256(book.read_bytes()).hexdigest()
plan_path = work / "plan.json"
digest = confirm.new_plan(plan_path, "confirmation", G, "candidate", 20261230,
                          books={"RIFFLE_CANDIDATE": book}, code=CODE)
assert digest == hashlib.sha256(plan_path.read_bytes()).hexdigest()
assert fails(lambda: confirm.new_plan(plan_path, "again", G, "candidate", 1, code=CODE), FileExistsError)
plan = paired.load_plan(plan_path, digest)
assert fails(lambda: paired.load_plan(plan_path, "0" * 64))        # the hash on the command line decides
assert plan["seeds"] == confirmation and plan["opponents"] == ["4", "5"] and plan["hands"] == 1000
assert plan["policies"]["candidate"] == dict(mode="candidate", env={"RIFFLE_LEAD_PROTECTION": "1"}, books={
    "RIFFLE_CANDIDATE": dict(file="q0.h4.bin", sha256=BOOK, feature_mode=0)})
assert plan["policies"]["match"] == dict(mode="match", env={}, books={}) and plan["incumbent"] == "match"
assert plan["thresholds"] == paired.THRESHOLDS == dict(
    score_gain_points=5, score_lower_bound_above=0, chip_lower_bound_above_bb100=-3,
    chip_superiority_lower_bound_above_bb100=0, opponent_drop_points=5, candidate_failures=0, other_failure_rows=0)
assert plan["bootstrap_draws"] == 20000 and plan["harness"]["pkrbot"] == "1.0.4"
assert plan["harness"]["pins_sha256"] == hashlib.sha256((HERE / "pins.json").read_bytes()).hexdigest()
assert paired.conformance(plan) == []
raw = json.loads(plan_path.read_text())
# Every way of loosening the design is a stated departure, and a departure can never pass.
for change, word in [(dict(thresholds=dict(raw["thresholds"], score_gain_points=4)), "thresholds"),
                     (dict(thresholds=dict(raw["thresholds"], chip_lower_bound_above_bb100=-5)), "thresholds"),
                     (dict(thresholds=dict(raw["thresholds"], candidate_failures=1)), "thresholds"),
                     (dict(hands=500), "hands"), (dict(stage="smoke"), "stage"),
                     (dict(seeds=raw["seeds"][:159] + [raw["seeds"][0] + 1]), "generator"),
                     (dict(seeds=raw["seeds"][:150]), "150 seeds"),
                     (dict(code=dict(revision=None, tree=None)), "code revision"),
                     (dict(bootstrap_draws=10000), "bootstrap draws"),
                     (dict(generator=dict(method="other", seed=G)), "generator"),
                     (dict(policies=dict(raw["policies"], match=dict(mode="match", env={"X": "1"}, books={}))),
                      "incumbent"),
                     (dict(policies=dict(raw["policies"], match=dict(mode="finish", env={}, books={}))), "incumbent"),
                     (dict(policies=dict(raw["policies"], candidate=dict(raw["policies"]["candidate"], env={}))),
                      "RIFFLE_LEAD_PROTECTION")]:
    departures = paired.conformance(paired.check_plan({**raw, **change}))
    assert departures and any(word in d for d in departures), (change, departures)
# Malformed plans are refused outright.
for change in [dict(policies={"candidate": raw["policies"]["candidate"]}), dict(hands=0), dict(hands=1001),
               dict(thresholds=dict(score_gain_points=5)), dict(harness=dict(pkrbot="1.0.4")),
               dict(code=dict(revision=1, tree=None)), dict(generator=dict(seed=G)), dict(stage=""),
               dict(policies=dict(raw["policies"], candidate=dict(mode="candidate", env={}, books={
                   "RIFFLE_CANDIDATE": dict(file="../q0.h4.bin", sha256=BOOK, feature_mode=0)}))),
               dict(policies=dict(raw["policies"], candidate=dict(raw["policies"]["candidate"],
                                                                 env={"RIFFLE_LEAD_PROTECTION": "yes"}))),
               dict(policies=dict(raw["policies"], candidate=dict(mode="candidate", env={"RIFFLE_CANDIDATE": "x"},
                                                                 books=raw["policies"]["candidate"]["books"]))),
               dict(policies=dict(raw["policies"], candidate=dict(mode="candidate", env={}, books={
                   "RIFFLE_CANDIDATE": dict(file="q0.h4.bin", sha256="abc", feature_mode=0)})))]:
    assert fails(lambda: paired.check_plan({**raw, **change})), change
assert fails(lambda: paired.check_plan({k: v for k, v in raw.items() if k != "thresholds"}))
# An old-schema plan registers an analysis but freezes nothing the runner checks.
old = work / "old.json"
old_digest = paired.write_plan(old, "old", "candidate", "match", ["4", "5"], confirmation, 20261230)
assert any("freezes nothing" in d for d in paired.conformance(paired.load_plan(old, old_digest)))

# ---- Verification before play (the pinned files are stood in for; see --engine) ----------

design = confirm.design_of(plan)
order = confirm.keys(design)
assert len(order) == len(set(order)) == 1280 and {k[3] for k in order} == {"candidate", "match"}
assert order[:4] == [(confirmation[0], "4", 0, "candidate"), (confirmation[0], "4", 0, "match"),
                     (confirmation[0], "4", 1, "match"), (confirmation[0], "4", 1, "candidate")]
assert sum(order[i][3] == "candidate" for i in range(0, 1280, 2)) == 320      # each goes first in half the cells

real_prepare, real_facts, real_identity = confirm.prepare, confirm.engine_facts, confirm.code_identity
real_version = confirm.metadata.version
stand_ins(confirm)
kernel = stand_in_kernel


def verified(**change):
    return confirm.verify({**design, **change}, work / "cache", book.parent, installed="1.0.4")


fingerprint = verified()
assert fingerprint["books"] == {"candidate": {"RIFFLE_CANDIDATE": BOOK}, "match": {}}
assert fingerprint["strategy"] == dict.fromkeys(["candidate", "match"], dict(lead_protection=True, translate_bp=0))
assert fingerprint["opponents"] == {}
assert fingerprint["shipped"] == confirm.shipped_books() and "calibrated.bin" in fingerprint["shipped"]
assert all(len(digest) == 64 for digest in fingerprint["shipped"].values())
assert fingerprint["code"] == dict(CODE, dirty=False) and fingerprint["engine"]["hands"] == 1000


def refused(call, *words):
    try:
        call()
    except Refusal as refusal:
        assert all(word in str(refusal) for word in words), str(refusal)
        return True
    return False


# A wrong book digest, feature mode or file; other code; other pins; other pkrbot; an unknown mode.
wrong = json.loads(json.dumps(design["policies"]))
wrong["candidate"]["books"]["RIFFLE_CANDIDATE"]["sha256"] = "0" * 64
assert refused(lambda: verified(policies=wrong), "book candidate/RIFFLE_CANDIDATE", "the plan froze " + "0" * 64)
wrong["candidate"]["books"]["RIFFLE_CANDIDATE"] = dict(file="q0.h4.bin", sha256=BOOK, feature_mode=2)
assert refused(lambda: verified(policies=wrong), "feature mode 0")
wrong["candidate"]["books"]["RIFFLE_CANDIDATE"] = dict(file="absent.bin", sha256=BOOK, feature_mode=0)
assert refused(lambda: verified(policies=wrong), "missing policy")
assert refused(lambda: verified(code=dict(CODE, revision="e" * 40)), "code is revision " + "c" * 40)
assert refused(lambda: verified(code=dict(CODE, tree="e" * 64)), "the plan froze")
assert refused(lambda: verified(harness=dict(plan["harness"], pins_sha256="1" * 64)), "pins.json")
assert refused(lambda: confirm.verify(design, work / "cache", book.parent, installed="1.0.3"), "pkrbot 1.0.3")
wrong = json.loads(json.dumps(design["policies"]))
wrong["candidate"]["mode"] = "telepathy"
assert refused(lambda: verified(policies=wrong), "unknown mode")
wrong["candidate"] = dict(design["policies"]["candidate"], env={"RIFFLE_LIVE_LOG": "/dev/null"})
assert refused(lambda: verified(policies=wrong), "the runner owns")
wrong["candidate"] = dict(design["policies"]["candidate"], env={"RIFFLE_LEAD_PROTECTION": "maybe"})
assert refused(lambda: verified(policies=wrong), "RIFFLE_LEAD_PROTECTION must be 0 or 1")
wrong["candidate"] = dict(design["policies"]["candidate"], env={"RIFFLE_TRANSLATE_BP": "9000"})
assert refused(lambda: verified(policies=wrong), "RIFFLE_TRANSLATE_BP must be within 0..5000")
# Scripted development opponents never enter a plan's run, whatever the plan says.
assert refused(lambda: verified(opponents=["4", "dev-sizes"]), "dev-sizes", "stage development only")
assert refused(lambda: verified(opponents=["4", "dev-sizes"], stage="smoke"), "stage development only")
assert refused(lambda: verified(opponents=["dev-nobody"], stage="development"), "unknown development opponent")
dev_print = verified(opponents=["5", "dev-sizes", "dev-toss"], stage="development")
assert dev_print["opponents"] == {name: confirm.local.digest(name) for name in ("dev-sizes", "dev-toss")}
# new-plan states the candidate's lead-protection switch either way, and the header repeats it.
off_path = work / "off.json"
off_plan = paired.load_plan(off_path, confirm.new_plan(off_path, "off", G, "candidate", 5, code=CODE,
                                                       books={"RIFFLE_CANDIDATE": book}, lead_protection=False,
                                                       env={"RIFFLE_TRANSLATE_BP": "150"}))
assert off_plan["policies"]["candidate"]["env"] == {"RIFFLE_LEAD_PROTECTION": "0", "RIFFLE_TRANSLATE_BP": "150"}
assert paired.conformance(off_plan) == []
assert confirm.verify(confirm.design_of(off_plan), work / "cache", book.parent, installed="1.0.4")["strategy"] == dict(
    candidate=dict(lead_protection=False, translate_bp=150), match=dict(lead_protection=True, translate_bp=0))
confirm.code_identity = lambda root=None: dict(CODE, dirty=True)
assert refused(verified, "not a clean git revision")
assert confirm.verify(design, work / "cache", book.parent, allow_dirty=True, installed="1.0.4")["code"]["dirty"] is True
confirm.code_identity = lambda root=None: dict(CODE, dirty=False)
confirm.engine_facts = lambda cache: dict(FACTS, game_clock=120.0)
assert refused(verified, "clock is 120.0")
confirm.engine_facts = lambda cache: dict(FACTS, enforce_clock=False)
assert refused(verified, "enforced: False")
confirm.engine_facts = lambda cache: dict(FACTS)
confirm.prepare = lambda cache, ids, **_: (_ for _ in ()).throw(ValueError("source digest mismatch for 0/engine.py"))
assert refused(verified, "harness pins", "source digest mismatch")
confirm.prepare = lambda cache, ids, **_: None
# The real code identity: a stable digest of this directory that ignores caches, built files and records.
identity = real_identity()
assert identity["tree"] == confirm.tree_digest() and len(identity["tree"]) == 64
copy = work / "tree"
shutil.copytree(HERE / "replay24", copy)
before = confirm.tree_digest(copy)
(copy / "__pycache__").mkdir(exist_ok=True)
(copy / "__pycache__" / "x.pyc").write_bytes(b"1")
(copy / "equity.so").write_bytes(b"1")
(copy / "notes.md").write_text("1")
(copy / ".DS_Store").write_bytes(b"1")
assert confirm.tree_digest(copy) == before
(copy / "replay.py").write_text((copy / "replay.py").read_text() + "\n")
assert confirm.tree_digest(copy) != before
assert confirm.scrubbed({"RIFFLE_CANDIDATE": "x", "RIFFLE_TRANSLATE_BP": "9", "PATH": "/bin"}) == {"PATH": "/bin"}

# ---- The runner on a small design --------------------------------------------------------

small_path = work / "small.json"
small_digest = confirm.new_plan(small_path, "small", G, "candidate", 5, books={"RIFFLE_CANDIDATE": book},
                                count=3, stage="smoke", code=CODE)
small = confirm.design_of(paired.load_plan(small_path, small_digest))
small_keys = confirm.keys(small)
assert len(small_keys) == 24


def go(log, design=small, fingerprint=None, **options):
    options.setdefault("wall_limit", 30)
    return confirm.run(design, fingerprint or verified(policies=design["policies"]), log, work / "w", work / "cache",
                       book.parent, command=FAKE, say=quiet, builder=kernel, **options)


def name(key):
    return "-".join(map(str, key))


# One fault of every kind, in every seat it can come from, and three ways for the process itself to fail.
FAULTS = ["riffle-timeout", "riffle-illegal_action", "riffle-crash", "riffle-hidden_state", "riffle-policy_inactive",
          "opponent-timeout", "opponent-illegal_action", "opponent-crash", "harness-harness_error",
          "die", "garbage", "other"]
injected = dict(zip(map(name, small_keys[3:]), FAULTS))
scenario("faults", faults=injected)
log = work / "small.ndjson"
summary = go(log, jobs=2)
rows = rows_of(log)
assert rows[0]["type"] == "header" and rows[0]["plan"] == dict(name="small", sha256=small_digest)
assert rows[0]["schema"] == "riffle-confirm-log/1" and rows[0]["stage"] == "smoke"
assert rows[0]["fingerprint"]["kernel"]["sha256"] == hashlib.sha256(b"stand-in kernel").hexdigest()
assert [r["type"] for r in rows].count("session") == 1 and rows[-1]["type"] == "session_end"
played = matches_of(log)
# Exactly one row per planned match, failures included, and the runner carried on after each.
assert sorted((r["seed"], r["opponent"], r["seat"], r["mode"]) for r in played) == sorted(small_keys)
assert summary == dict(planned=24, finished=24, remaining=0, failed_rows=12, played=24, failed_now=12,
                       interrupted=False, cells_on_one_digest=summary["cells_on_one_digest"],
                       cells_apart=summary["cells_apart"], seconds=summary["seconds"])
by_key = {name((r["seed"], r["opponent"], r["seat"], r["mode"])): r for r in played}
for key, fault in injected.items():
    row = by_key[key]
    assert row["status"] == "failed" and len(row["failure"]) == 1, (fault, row)
    by, kind = row["failure"][0]["by"], row["failure"][0]["kind"]
    if fault in ("die", "garbage", "other"):
        assert (by, kind, row["chips"], row["hands"], row["deals"]) == ("harness", "harness_error", None, 0, None)
        assert {"die": "status 3", "garbage": "status 0 and no result", "other": "another match"}[fault] \
            in row["failure"][0]["detail"]
    else:
        assert f"{by}-{kind}" == fault, (fault, by, kind)
    assert row["attempt"] == 1 and row["wall"] >= 0 and row["started"] <= row["ended"]
assert all(r["status"] == "ok" and "failure" not in r for k, r in by_key.items() if k not in injected)
assert sum(r["type"] == "attempt" for r in rows) == 24
# The folder of a match process that left no result is kept for a person to read.
assert (work / "w" / "failed" / (next(k for k, f in injected.items() if f == "die") + "-a1") / "child.log").read_text() \
    .startswith("stand-in match process dying")
assert not list((work / "w" / "matches").iterdir())
# Nothing is left to play, and running again plays nothing and rewrites nothing.
before = log.read_bytes()
again = go(log)
assert again["played"] == 0 and again["finished"] == 24 and log.read_bytes().startswith(before)
assert [r["type"] for r in rows_of(log)[len(rows):]] == ["session", "session_end"]
assert len(matches_of(log)) == 24
text = confirm.status(small, rows_of(log))
assert "24 planned, 24 with a row, 0 remaining" in text and "12 clean, 12 failure rows" in text
assert "1 riffle timeout" in text and "4 harness harness_error" in text and "2 sessions" in text

# ---- Resume ------------------------------------------------------------------------------

scenario("clean")
log = work / "resume.ndjson"
first = go(log, limit=10)
assert (first["played"], first["finished"], first["remaining"]) == (10, 10, 14)
assert [(r["seed"], r["opponent"], r["seat"], r["mode"]) for r in matches_of(log)] == small_keys[:10]
second = go(log, jobs=2)
assert (second["played"], second["finished"], second["remaining"]) == (14, 24, 0)
done = matches_of(log)
assert sorted((r["seed"], r["opponent"], r["seat"], r["mode"]) for r in done) == sorted(small_keys)
assert len({(r["seed"], r["opponent"], r["seat"], r["mode"]) for r in done}) == 24
sessions = [r for r in rows_of(log) if r["type"] == "session"]
assert [s["finished"] for s in sessions] == [0, 10] and second["cells_on_one_digest"] == 12
assert sessions[0]["fingerprint_sha256"] == sessions[1]["fingerprint_sha256"] \
    == paired.fingerprint_digest(rows_of(log)[0]["fingerprint"])

# A runner that stopped with a match in flight left an attempt without a row. The restart says so
# in the log, then plays that match again as attempt 2.
log = work / "killed.ndjson"
go(log, limit=5)
with log.open("a") as file:
    file.write(json.dumps(dict(type="attempt", key=list(small_keys[5]), attempt=1, started="x")) + "\n")
resumed = go(log)
tail = rows_of(log)
abandoned = [r for r in tail if r["type"] == "abandoned"]
assert len(abandoned) == 1 and abandoned[0]["key"] == list(small_keys[5]) and abandoned[0]["attempt"] == 1
replayed = next(r for r in matches_of(log) if (r["seed"], r["opponent"], r["seat"], r["mode"]) == small_keys[5])
assert replayed["attempt"] == 2 and resumed["finished"] == 24 and len(matches_of(log)) == 24
assert [r for r in tail if r["type"] == "session"][1]["abandoned"] == 1

# A real interruption: the first signal lets the matches in flight finish and starts no more.
scenario("slow", sleep=0.6)
log = work / "signalled.ndjson"
driver = subprocess.Popen([sys.executable, str(HERE / "test_confirm.py"), "drive", str(small_path), small_digest,
                           str(log), str(work), str(book.parent)], stdout=subprocess.PIPE, text=True)
while not (log.exists() and len(matches_of(log)) >= 2):
    time.sleep(0.05)
driver.terminate()
reported = json.loads(driver.communicate(timeout=60)[0])
got = len(matches_of(log))
assert reported["interrupted"] and 2 <= got < 24 and reported["finished"] == got and driver.returncode == 0
attempts = sum(r["type"] == "attempt" for r in rows_of(log))
assert attempts == got and rows_of(log)[-1]["type"] == "session_end"       # every started match got its row
scenario("clean")
assert go(log)["finished"] == 24 and not [r for r in rows_of(log) if r["type"] == "abandoned"]

# ---- Refusals on restart -----------------------------------------------------------------

log = work / "refuse.ndjson"
go(log, limit=6)
frozen = log.read_bytes()
base = verified(policies=small["policies"])
other_path = work / "other.json"
other_digest = confirm.new_plan(other_path, "small", G, "candidate", 6, books={"RIFFLE_CANDIDATE": book},
                                count=3, stage="smoke", code=CODE)
other = confirm.design_of(paired.load_plan(other_path, other_digest))
assert refused(lambda: go(log, design=other), "plan", small_digest, other_digest)       # another plan hash
assert refused(lambda: go(log, fingerprint=dict(base, code=dict(CODE, revision="e" * 40, dirty=False))),
               "code revision " + "c" * 40, "e" * 40)
assert refused(lambda: go(log, fingerprint=dict(base, code=dict(CODE, tree="f" * 64, dirty=False))), "code revision")
assert refused(lambda: go(log, fingerprint=dict(base, books={"candidate": {"RIFFLE_CANDIDATE": "9" * 64},
                                                             "match": {}})),
               "book digest differs for candidate/RIFFLE_CANDIDATE")
assert refused(lambda: go(log, fingerprint=dict(base, harness=dict(base["harness"], pkrbot="1.0.5"))), "harness differs")
assert refused(lambda: go(log, fingerprint=dict(base, engine=dict(base["engine"], game_clock=30.0))), "engine differs")
assert refused(lambda: go(log, fingerprint=dict(base, strategy=dict(base["strategy"], candidate=dict(
    lead_protection=False, translate_bp=0)))), "strategy differs")
assert refused(lambda: go(log, fingerprint=dict(base, opponents={"dev-sizes": "0" * 64})), "opponents differs")
assert refused(lambda: go(log, fingerprint=dict(base, shipped={"calibrated.bin": "0" * 64})), "shipped differs")


def other_kernel(folder, modes):
    return dict(kernel(folder, modes), sha256="7" * 64)


assert refused(lambda: confirm.run(small, base, log, work / "w", work / "cache", book.parent, command=FAKE,
                                   say=quiet, builder=other_kernel), "kernel differs")
assert refused(lambda: go(log, design=dict(small, stage="confirmation")), "stage")
assert log.read_bytes() == frozen                                   # a refusal writes nothing
holder = confirm.Log(log)                                           # one runner per log
assert refused(lambda: go(log), "another runner holds")
holder.close()
for damage, word in [(b'{"type": "match", "seed": 1', "partial line"), (b"not json\n", "not a JSON object"),
                     (json.dumps(dict(type="mystery")).encode() + b"\n", "unknown type"),
                     (json.dumps(dict(matches_of(log)[0])).encode() + b"\n", "repeats a match"),
                     (json.dumps(dict(matches_of(log)[0], seed=5)).encode() + b"\n", "outside this plan"),
                     (json.dumps(rows_of(log)[0]).encode() + b"\n", "unknown type header")]:
    spoiled = work / "spoiled.ndjson"
    spoiled.write_bytes(frozen + damage)
    assert refused(lambda: go(spoiled), word), word
    assert spoiled.read_bytes() == frozen + damage
headless = work / "headless.ndjson"
headless.write_bytes(b"\n".join(frozen.split(b"\n")[1:]))
assert refused(lambda: go(headless), "not a runner header")
assert go(log)["finished"] == 24                                    # and the untouched log still resumes

# ---- A match process that overruns is ended, with its bots, and gets its row --------------

scenario("hang", faults={name(small_keys[1]): "hang"})
log = work / "hang.ndjson"
started = time.monotonic()
hung = go(log, limit=3, wall_limit=1.5)
assert hung["finished"] == 3 and hung["failed_now"] == 1 and time.monotonic() - started < 25
row = matches_of(log)[1]
assert row["failure"][0]["kind"] == "harness_error" and "wall limit" in row["failure"][0]["detail"]
assert row["wall"] >= 1.5 and matches_of(log)[2]["status"] == "ok"
time.sleep(0.3)
orphans = subprocess.run(["ps", "-eo", "command"], capture_output=True, text=True).stdout
assert "import time; time.sleep(600)" not in orphans                 # the stand-in's own child went with it

# ---- Development screening ---------------------------------------------------------------

dev_order = {str(seed): i for i, seed in enumerate(development)}
scenario("dev", order=dev_order)
dev_log = work / "dev.ndjson"
head = ["run", str(work / "cache"), "--books", str(book.parent), "--generator-seed", str(G), "--first", "4",
        "--count", "4"]
chosen = ["--policy", "match=match", "--policy", "q0=candidate", "--policy", "ens=ensemble",
          "--policy", "q0-t150-nolp=candidate", "--book", "q0:RIFFLE_CANDIDATE=q0.h4.bin",
          "--book", "q0-t150-nolp:RIFFLE_CANDIDATE=q0.h4.bin", "--env", "q0-t150-nolp:RIFFLE_LEAD_PROTECTION=0",
          "--env", "q0-t150-nolp:RIFFLE_TRANSLATE_BP=150", "--opponents", "4", "5", "dev-sizes", "dev-medley"]
tail = ["--log", str(dev_log), "--work", str(work / "wd")]
confirm.metadata.version = lambda name: "1.0.4"
real_run = confirm.run
confirm.run = lambda *a, **k: real_run(*a, **dict(k, command=FAKE, builder=kernel))
with redirect_stderr(io.StringIO()) as said:
    assert screen.main(head + chosen + tail + ["--jobs", "2", "--limit", "40"]) == 4
    partial = screen.summarise(*screen.load(dev_log))
    assert screen.main(head[1:] + chosen + tail + ["--jobs", "2"]) == 0            # "run" is the default command
assert "DEVELOPMENT" in said.getvalue() and "screen.py summary" in said.getvalue()
assert "--pair q0 match --pair ens match --pair q0-t150-nolp match" in said.getvalue()
dev_rows = rows_of(dev_log)
assert dev_rows[0]["stage"] == "development" and dev_rows[0]["design"]["seeds"] == development[4:8]
assert dev_rows[0]["design"]["opponents"] == ["4", "5", "dev-sizes", "dev-medley"]
assert dev_rows[0]["fingerprint"]["opponents"] == {n: confirm.local.digest(n) for n in ("dev-sizes", "dev-medley")}
assert dev_rows[0]["fingerprint"]["strategy"]["q0-t150-nolp"] == dict(lead_protection=False, translate_bp=150)
dev_matches = matches_of(dev_log)
assert len(dev_matches) == 4 * 4 * 2 * 4 and {r["stage"] for r in dev_matches} == {"development"}
assert {r["mode"] for r in dev_matches} == {"match", "q0", "ens", "q0-t150-nolp"}
assert {r["opponent"] for r in dev_matches} == {"4", "5", "dev-sizes", "dev-medley"}
assert all(("opponent_digest" in r) == r["opponent"].startswith("dev-") for r in dev_matches)
assert {(r["strategy"]["lead_protection"], r["strategy"]["translate_bp"]) for r in dev_matches
        if r["mode"] == "q0-t150-nolp"} == {(False, 150)}
assert not {r["seed"] for r in dev_matches} & set(seed_lists.confirmation(G, seed_lists.RESERVED))
# Resuming with a changed policy, switch or opponent is another design: refused. The same command resumes.
with redirect_stderr(io.StringIO()) as said:
    for change in (["--env", "q0:RIFFLE_TRANSLATE_BP=50"], ["--env", "ens:RIFFLE_LEAD_PROTECTION=0"]):
        assert screen.main(head + chosen[:-5] + change + chosen[-5:] + tail) == 3
    assert screen.main(head + chosen + ["dev-toss"] + tail) == 3
    assert said.getvalue().count("REFUSED") == 3
    assert screen.main(head + chosen + tail) == 0
    for bad in (["--policy", "a=match"], ["--book", "nobody:RIFFLE_CANDIDATE=q0.h4.bin"]):
        assert fails(lambda: screen.main(head + chosen[:-5] + bad + chosen[-5:] + tail), SystemExit), bad
    for bad in (chosen + ["dev-nobody"], chosen + ["4"], chosen[2:],                    # no incumbent
                chosen[:-5] + ["--env", "q0:RIFFLE_LEAD_PROTECTION=2"] + chosen[-5:]):
        assert fails(lambda: screen.main(head + bad + ["--log", str(work / "x"), "--work", str(work / "y")]),
                     SystemExit), bad
confirm.run = real_run

# The summary: every policy against every opponent, every policy against the incumbent, the selection.
summary = screen.summarise(*screen.load(dev_log))
assert (summary["incumbent"], summary["public"], summary["planned"], summary["played"]) == ("match", ["4", "5"], 128, 128)
assert set(summary["scripted"]) == {"dev-sizes", "dev-medley"} and summary["stage"] == "development"
cell = summary["cells"]["q0"]["5"]
assert (cell["matches"], cell["planned"], cell["record"], cell["score"]) == (8, 8, (8, 0, 0), 100)
assert (cell["lookups"], cell["off_tree"], cell["unvisited"], cell["decisions"]) == (8000, 3600, 400, 16000)
assert cell["chip_rate"] == 5 and cell["chip_interval"] == (5, 5) and cell["failures"] == {}
assert (cell["clock_mean"], cell["clock_max"], cell["peak_kib"]) == (4.0, 4.0, 30000) and cell["wall_mean"] > 0
plain = summary["cells"]["match"]["5"]                    # development seed 6 loses from seat 1
assert plain["record"] == (7, 0, 1) and plain["score"] == Fraction(175, 2) and plain["lookups"] == 0
assert plain["chip_rate"] == Fraction(60 * 7 - 40, 8 * 20) and plain["chip_interval"][0] < plain["chip_rate"]
assert summary["cells"]["q0-t150-nolp"]["dev-medley"]["locked_hands"] == 2 * (4 + 0 + 1 + 2)
versus = summary["comparisons"]["q0"]
assert versus["complete"] and list(versus["groups"]) == ["public", "scripted", "4", "5", "dev-sizes", "dev-medley"]
assert versus["groups"]["public"]["score"]["mean_exact"] == Fraction(25, 4)       # one match in sixteen
assert versus["groups"]["5"]["score"]["mean_exact"] == Fraction(25, 2) and versus["groups"]["4"]["score"]["mean_exact"] == 0
assert versus["groups"]["scripted"]["score"]["mean_exact"] == 0 and versus["groups"]["public"]["chips"]["low"] > 0
# Two candidates tie on gain and chips; the one without translation and with lead protection is simpler.
choice = summary["selection"]
assert choice == dict(rule="riffle-dev-select/1", incumbent="match", ranking=["q0", "q0-t150-nolp", "ens"],
                      excluded={}, selected="q0", final=True)
text = screen.render(summary)
assert text.startswith("# DEVELOPMENT screen") and text.count("DEVELOPMENT") == 5
assert "Rule 1 would select: q0. Not a selection: rule 2 decides." in text and "Selected for confirmation" not in text
# Rule 1 is shown for reference; the summary says twice which rule is in force.
assert text.count("RULE IN FORCE: riffle-dev-select/2") == 2 and "Rule riffle-dev-select/1, for reference only: NOT IN FORCE" in text
assert summary["rule_in_force"] == "riffle-dev-select/2" and summary["selection_is_reference_only"] is True
assert "| q0-t150-nolp | candidate | q0.h4.bin " + BOOK[:12] + " | off | 150 |" in text
assert "| match (incumbent) | match | none | on | 0 |" in text and summary["loaded"]["q0"] == [("q0.h4.bin", BOOK)]
assert "| q0 | 5 | 8/8 | 8/0/0 | 100.0 | +5.0 [+5.0, +5.0] | none | 8,000 | 3,600 | 400 |" in text
assert "dev-sizes (" + confirm.local.digest("dev-sizes")[:12] + ")" in text and "supports no claim" in text
# An unfinished log shows the working and selects nothing.
assert not partial["selection"]["final"] and partial["played"] == 40
assert all(reasons[0].startswith("a: ") for reasons in partial["selection"]["excluded"].values())
assert "NOT FINAL" in screen.render(partial) and "Not a selection." in screen.render(partial)
out = io.StringIO()
with redirect_stdout(out), redirect_stderr(io.StringIO()):
    assert screen.main(["summary", str(dev_log), "--json", str(work / "dev.json")]) == 0
    assert fails(lambda: screen.main(["summary", str(work / "small.ndjson")]), SystemExit)   # not a development log
assert out.getvalue().strip() == text
assert json.loads((work / "dev.json").read_text())["selection"]["selected"] == "q0"

# The same screen with faults: a failure of the policy excludes it, an unusable match leaves it incomplete.
fault_log = work / "dev-fault.ndjson"
seed6 = development[6]
scenario("dev-fault", order=dev_order, faults={f"{seed6}-dev-sizes-0-q0": "riffle-illegal_action",
                                               f"{seed6}-4-1-ens": "harness-harness_error",
                                               f"{seed6}-5-0-q0-t150-nolp": "opponent-timeout"})
confirm.run = lambda *a, **k: real_run(*a, **dict(k, command=FAKE, builder=kernel))
with redirect_stderr(io.StringIO()):
    assert screen.main(head + chosen + ["--log", str(fault_log), "--work", str(work / "wf"), "--jobs", "2"]) == 0
confirm.run = real_run
faulty = screen.summarise(*screen.load(fault_log))
# With four seeds one unusable seed is more than a tenth: nobody is eligible and the incumbent stays.
assert faulty["selection"]["final"] and faulty["selection"]["selected"] is None and not faulty["selection"]["ranking"]
assert faulty["selection"]["excluded"] == {
    "q0": ["a: 3 of 4 seeds usable, fewer than nine in ten (1 integrity issues)", "b: 1 illegal_action"],
    "ens": ["a: 3 of 4 seeds usable, fewer than nine in ten (2 integrity issues)"],
    "q0-t150-nolp": ["a: 3 of 4 seeds usable, fewer than nine in ten (1 integrity issues)"]}
assert faulty["cells"]["q0"]["dev-sizes"]["failures"] == {"riffle illegal_action": 1}
assert faulty["cells"]["ens"]["4"]["failures"] == {"harness harness_error": 1}
assert faulty["cells"]["q0-t150-nolp"]["5"]["failures"] == {"opponent timeout": 1}
assert [faulty["comparisons"][label]["other_failures"] for label in ("q0", "ens", "q0-t150-nolp")] == [0, 1, 1]
assert "Rule 1 would select none" in screen.render(faulty)

# The rule itself, boundary by boundary, on made-up comparisons.
def compared(gain, chip_low=-2, chips=0, each=None, **change):
    groups = {"public": dict(score=dict(mean_exact=Fraction(gain)),
                             chips=dict(mean_exact=Fraction(chips), low=Fraction(chip_low))),
              **{o: dict(score=dict(mean_exact=Fraction(v))) for o, v in (each or {}).items()}}
    return {**dict(groups=groups, complete=True, issues=[], clean=20, seeds=20, own_failures=[], other_failures=0),
            **change}


def entry(mode="candidate", **env):
    return dict(mode=mode, env={k: str(v) for k, v in env.items()}, books={})


def rule(comparisons, policies=None):
    policies = policies or {label: entry() for label in comparisons}
    return screen.select(policies, "match", comparisons, ["4", "5", "dev-sizes"])


assert rule({"a": compared(3), "b": compared(7), "c": compared(5)})["ranking"] == ["b", "c", "a"]
assert rule({"a": compared(3), "b": compared(7)})["selected"] == "b"
assert rule({"a": compared(0), "b": compared(-2)}) == dict(rule="riffle-dev-select/1", incumbent="match",
                                                             ranking=["a", "b"], excluded={}, selected=None, final=True)
assert rule({"a": compared(Fraction(1, 10 ** 9))})["selected"] == "a"
edge = rule({"a": compared(9, chip_low=-3), "b": compared(1, chip_low=Fraction(-2999, 1000))})
assert edge["selected"] == "b" and edge["excluded"] == {"a": ["c: chip-rate lower bound -3.00 bb/100 is not above -3"]}
edge = rule({"a": compared(9, each={"4": 30, "dev-sizes": Fraction(-5001, 1000)}), "b": compared(1, each={"5": -5})})
assert edge["selected"] == "b" and edge["excluded"]["a"] == ["d: fell by more than 5 points against dev-sizes -5.00"]
edge = rule({"a": compared(9, own_failures=[("timeout", "x"), ("timeout", "y"), ("crash", "z")]), "b": compared(1)})
assert edge["selected"] == "b" and edge["excluded"]["a"] == ["b: 1 crash, 2 timeout"]
edge = rule({"a": compared(9, complete=False, clean=17), "b": compared(1, clean=18)})
assert edge["selected"] == "b" and edge["excluded"] == {"a": ["a: 17 of 20 seeds usable, fewer than nine in ten "
                                                              "(0 integrity issues)"]}
assert screen.USABLE * 20 == 18 and 17 < screen.USABLE * 20
unfinished = screen.select({"a": entry()}, "match", {"a": compared(9)}, ["4", "5"], final=False)
assert unfinished["selected"] == "a" and not unfinished["final"]
edge = rule({"a": dict(compared(9), groups={})})
assert edge["selected"] is None and edge["excluded"]["a"] == ["c: no public opponent or fewer than two usable seeds"]
# Ties: chip rate, then mode, translation bound, lead protection, label.
assert rule({"a": compared(4, chips=1), "b": compared(4, chips=2)})["ranking"] == ["b", "a"]
tied = {label: compared(4) for label in "abcdefg"}
ranked = rule(tied, dict(a=entry("candidate-priced"), b=entry("candidate", RIFFLE_TRANSLATE_BP=50),
                         c=entry("candidate", RIFFLE_LEAD_PROTECTION=0), d=entry("candidate"), e=entry("ensemble"),
                         f=entry("candidate"), g=entry("ensemble", RIFFLE_TRANSLATE_BP=400)))["ranking"]
assert ranked == ["e", "g", "d", "f", "c", "b", "a"], ranked
assert screen.simplicity("x", entry("priced")) == (4, 0, False, "x")
assert screen.simplicity("m", entry("match", RIFFLE_LEAD_PROTECTION=0)) < screen.simplicity("e", entry("ensemble"))

# A development log reads as exploratory, and no confirmation plan will take it.
reading = paired.analyse(paired.read([dev_log]), "q0", "match")
assert not reading["registered"] and reading["issues"] == [] and reading["control"] > 0
assert reading["verdict"]["verdict"] == "inconclusive" and reading["verdict"]["decision"] == "not promoted"
taken = paired.analyse(paired.read([dev_log]), "candidate", "match", plan)
assert taken["verdict"]["verdict"] != "pass" and taken["verdict"]["decision"] == "incomplete"
assert any("stage is development" in p for p in taken["runner"]["problems"])

# ---- The full design, through the runner, and the verdict's response to each fault -------

order_of = {str(seed): i for i, seed in enumerate(confirmation)}
scenario("full", order=order_of)
base_log = work / "base.ndjson"
# The runner opens the log and plays the first cells itself. To keep this test short the rows of the
# middle are then appended in the runner's own format by the same stand-in, without a process each.
# The last cell's two matches stay open: the runner plays them below, once per injected fault, and
# on every such restart it reads all 1,278 earlier rows back against the plan.
go(base_log, design=design, fingerprint=fingerprint, jobs=2, limit=8)
writer = confirm.Log(base_log)
for key in order[8:1278]:
    seed, opponent, seat, label = key
    spec = dict(stage="confirmation", seed=seed, opponent=opponent, seat=seat, label=label, hands=1000,
                policy=design["policies"][label], index=order_of[str(seed)])
    writer.append(dict(type="attempt", key=list(key), attempt=1, started=confirm.now()))
    writer.append(dict(fake_row(spec), attempt=1, started=confirm.now(), ended=confirm.now(), wall=7.5, load=[1, 1]))
writer.close()
assert len(matches_of(base_log)) == 1278
last_match, last_candidate = order[-2], order[-1]
assert last_match[3] == "match" and last_candidate[3] == "candidate" and last_match[:3] == last_candidate[:3]


def finish(tag, faults=None):
    """Complete a copy of the base log with the last cell's matches behaving as told."""
    log = work / f"full-{tag}.ndjson"
    shutil.copyfile(base_log, log)
    scenario("full-" + tag, order=order_of, faults={name(k): v for k, v in (faults or {}).items()})
    out = go(log, design=design, fingerprint=fingerprint, jobs=2)
    assert out["finished"] == 1280 and out["remaining"] == 0
    return paired.analyse(paired.read([log]), "candidate", "match", plan), log


def checks(result):
    return {c["name"]: c["status"] for c in result["verdict"]["checks"]}


clean, clean_log = finish("clean")
assert clean["issues"] == [] and len(clean["clean"]) == 160 and clean["registered"]
assert clean["runner"]["problems"] == [], clean["runner"]["problems"]
assert checks(clean) == dict.fromkeys(["registration", "integrity", "match score", "chip rate", "each opponent",
                                       "reliability", "clean run", "runner log"], "pass")
assert clean["verdict"]["verdict"] == "pass" and clean["verdict"]["decision"] == "promote"
# W=1, D=0.5, L=0 per seed over both opponents and seats: 630 of 640 against 586 of 640.
pooled = clean["groups"]["4+5"]
assert pooled["record"] == ((620, 20, 0), (586, 0, 54)) and pooled["score"]["mean_exact"] == Fraction(55, 8)
assert clean["groups"]["4"]["score"]["mean_exact"] == 0 and clean["groups"]["5"]["score"]["mean_exact"] == Fraction(55, 4)
assert clean["bootstrap"]["draws"] == 20000 and clean["bootstrap"]["seed"] == 20261230
assert type(pooled["score"]["low"]) is Fraction and pooled["score"]["low"] > 0
text = paired.render(clean)
assert "Verdict: pass. Promote candidate." in text and "Decision: promote." in text
assert "1,280 matches, 1,280,000 hands" in text and "Runner log" in text and "640 matches without" not in text
assert "candidate: books " + BOOK[:12] in text and "0 matches without a lookup" in text
assert "Elapsed wall time per match process" in text

# Every kind of fault, by every party that can commit it: the verdict stops being a pass.
EXPECT = {  # fault -> (who it is injected on, the check that responds, its status, the decision)
    "riffle-timeout": ("reliability", "fail", "not promoted"),
    "riffle-illegal_action": ("reliability", "fail", "not promoted"),
    "riffle-crash": ("reliability", "fail", "not promoted"),
    "riffle-hidden_state": ("reliability", "fail", "not promoted"),
    "riffle-policy_inactive": ("reliability", "fail", "not promoted"),
    "opponent-timeout": ("clean run", "inconclusive", "not promoted"),
    "opponent-illegal_action": ("clean run", "inconclusive", "not promoted"),
    "opponent-crash": ("clean run", "inconclusive", "not promoted"),
    "harness-harness_error": ("integrity", "inconclusive", "incomplete"),
    "die": ("integrity", "inconclusive", "incomplete"),
    "garbage": ("integrity", "inconclusive", "incomplete"),
    "other": ("integrity", "inconclusive", "incomplete"),
}
for fault, (check, state, decision) in EXPECT.items():
    result, _ = finish("c-" + fault, {last_candidate: fault})
    assert checks(result)[check] == state, (fault, checks(result))
    assert result["verdict"]["verdict"] != "pass" and result["verdict"]["decision"] == decision, (fault, result["verdict"])
    kind = fault.partition("-")[2] or "harness_error"
    who = {"riffle": "candidate", "opponent": "opponent"}.get(fault.partition("-")[0], "harness")
    assert any(k == kind for k, _ in result["failures"][who]), (fault, result["failures"])
    assert "Promote candidate" not in paired.render(result)
# The same faults in the incumbent's match: never a pass either, and never held against the candidate.
for fault in ("riffle-timeout", "riffle-crash", "opponent-illegal_action", "harness-harness_error", "die"):
    result, _ = finish("i-" + fault, {last_match: fault})
    assert result["verdict"]["verdict"] != "pass" and result["verdict"]["decision"] != "promote", fault
    assert checks(result)["reliability"] == "pass" and checks(result)["clean run"] == "inconclusive", fault
    assert not result["failures"]["candidate"]
# A crashed candidate is a loss whatever the chips; the score moves by one match in 640.
crashed, _ = finish("score", {last_candidate: "riffle-crash"})
assert crashed["groups"]["4+5"]["record"][0] == (619, 20, 1)

# A match that is simply not there: incomplete, never a pass.
short = paired.analyse(paired.read([base_log]), "candidate", "match", plan)
assert "missing seed" in [i["kind"] for i in short["issues"]] or "missing match" in [i["kind"] for i in short["issues"]]
assert short["verdict"]["verdict"] != "pass" and short["verdict"]["decision"] == "incomplete"
assert "Decision: incomplete." in paired.render(short)
whole = paired.read([clean_log])
gone = [item for item in whole if not (item[1].get("type") == "match" and item[1]["seed"] == confirmation[80]
                                       and item[1]["mode"] == "match" and item[1]["seat"] == 0)]
assert len(whole) - len(gone) == 2
assert paired.analyse(gone, "candidate", "match", plan)["verdict"]["decision"] == "incomplete"


def changed(change):
    """The clean log's rows after an edit in memory. change(rows) edits the list of dicts."""
    rows = [dict(row) for _, row in paired.read([clean_log])]
    change(rows)
    return rows


def edited(change, plan=plan):
    return paired.analyse(changed(change), "candidate", "match", plan)


def some(rows, mode="candidate", nth=100):
    return [r for r in rows if r.get("type") == "match" and r["mode"] == mode][nth]


assert edited(lambda rows: None)["verdict"]["decision"] == "promote"
# Deal digests: candidate and incumbent apart, or a row that disagrees with the seed's expected deals.
apart = edited(lambda rows: some(rows).update(deals="0" * 64))
assert "deal mismatch" in [i["kind"] for i in apart["issues"]] and apart["verdict"]["decision"] == "incomplete"
# The log must be the runner's, for this plan, from the frozen code and books.
for label, change, word in [
        ("no header", lambda rows: rows.pop(0), "header rows"),
        ("two headers", lambda rows: rows.insert(5, dict(rows[0])), "header rows"),
        ("other plan", lambda rows: rows[0].update(plan=dict(name="x", sha256="0" * 64)), "another plan hash"),
        ("other stage", lambda rows: rows[0].update(stage="smoke"), "stage"),
        ("dirty code", lambda rows: rows[0].update(fingerprint=dict(rows[0]["fingerprint"], code=dict(CODE, dirty=True))),
         "not clean"),
        ("other code", lambda rows: rows[0].update(fingerprint=dict(rows[0]["fingerprint"],
                                                                    code=dict(CODE, revision="e" * 40, dirty=False))),
         "code revision"),
        ("other book", lambda rows: rows[0].update(fingerprint=dict(rows[0]["fingerprint"], books={
            "candidate": {"RIFFLE_CANDIDATE": "9" * 64}, "match": {}})), "book digests"),
        ("other pins", lambda rows: rows[0].update(fingerprint=dict(rows[0]["fingerprint"], harness=dict(
            rows[0]["fingerprint"]["harness"], pins_sha256="9" * 64))), "harness pins"),
        ("no kernel", lambda rows: rows[0].update(fingerprint=dict(rows[0]["fingerprint"], kernel=None)), "kernel"),
        ("no session", lambda rows: [rows.remove(r) for r in [r for r in rows if r["type"] == "session"]],
         "no session row"),
        ("foreign session", lambda rows: next(r for r in rows if r["type"] == "session").update(
            fingerprint_sha256="0" * 64), "another fingerprint"),
        ("bare row", lambda rows: some(rows).pop("type"), "not a runner match row"),
        ("other stage row", lambda rows: some(rows).update(stage="development"), "belongs to stage"),
        ("no live record", lambda rows: some(rows).pop("live"), "no live-policy record"),
        ("other book loaded", lambda rows: some(rows).update(live=dict(some(rows)["live"], policies=[
            dict(name="candidate", file="q0.h4.bin", sha256="9" * 64, feature_mode=0)])), "planned books"),
        ("other feature mode", lambda rows: some(rows).update(live=dict(some(rows)["live"], policies=[
            dict(name="candidate", file="q0.h4.bin", sha256=BOOK, feature_mode=2)])), "planned books"),
        ("no book loaded", lambda rows: some(rows).update(live=dict(some(rows)["live"], policies=[])), "planned books"),
        ("never consulted", lambda rows: some(rows).update(live=dict(some(rows)["live"], lookups=0)),
         "made no table lookup"),
        ("incumbent with a book", lambda rows: some(rows, "match").update(live=dict(some(rows, "match")["live"], policies=[
            dict(name="priced", file="priced.bin", sha256="8" * 64, feature_mode=0)])), "does not ship"),
        ("unreadable counts", lambda rows: some(rows).update(live=dict(some(rows)["live"], lookups="many")),
         "unreadable"),
        ("no strategy record", lambda rows: some(rows).pop("strategy"), "strategy switches"),
        ("lead protection off", lambda rows: some(rows).update(strategy=dict(lead_protection=False, translate_bp=0)),
         "strategy switches"),
        ("incumbent unprotected", lambda rows: some(rows, "match").update(
            strategy=dict(lead_protection=False, translate_bp=None)), "strategy switches"),
        ("translating", lambda rows: some(rows).update(strategy=dict(lead_protection=True, translate_bp=150)),
         "strategy switches"),
        ("other header switches", lambda rows: rows[0].update(fingerprint=dict(rows[0]["fingerprint"], strategy={})),
         "header's strategy switches")]:
    found = paired.provenance(changed(change), plan)["problems"]
    assert found and any(word in p for p in found), (label, found)
    if label in ("no header", "other book", "foreign session", "other book loaded", "never consulted",
                 "lead protection off"):
        result = edited(change)             # and end to end: any departure keeps the verdict from a pass
        assert result["verdict"]["verdict"] != "pass" and result["verdict"]["decision"] == "incomplete", label
        assert checks(result)["runner log"] == "inconclusive" and result["runner"]["problems"] == found, label
        assert "DEPARTURE" in paired.render(result), label
assert paired.provenance(changed(lambda rows: None), plan)["problems"] == []
assert paired.judge(Fraction(7), Fraction(1), Fraction(9), Fraction(1), Fraction(4), {"4": Fraction(0)}, 0,
                    runner=["anything"])["decision"] == "incomplete"
# The same clean log under a plan that states looser thresholds, fewer hands or no frozen code: never a pass.
for field, value in [("thresholds", dict(raw["thresholds"], score_gain_points=1)), ("hands", 999),
                     ("code", dict(revision=None, tree=None))]:
    loose = dict(paired.check_plan({**raw, field: value}), sha256=plan["sha256"])
    result = edited(lambda rows: None, loose)
    assert result["verdict"]["verdict"] != "pass" and checks(result)["registration"] == "inconclusive", field
# An old-schema plan over the same rows: registered, and still not a pass.
assert paired.analyse(paired.read([clean_log]), "candidate", "match",
                      paired.load_plan(old, old_digest))["verdict"]["verdict"] == "inconclusive"
# Without a plan the very same log is exploratory.
assert paired.analyse(paired.read([clean_log]), "candidate", "match")["verdict"]["decision"] == "not promoted"
# The numbers decide too: a candidate that only draws level is not promoted.
flat = edited(lambda rows: [r.update(chips=60) for r in rows if r.get("type") == "match"])
assert flat["verdict"]["verdict"] == "inconclusive" and flat["verdict"]["decision"] == "not promoted"
assert checks(flat)["match score"] == "inconclusive" and checks(flat)["runner log"] == "pass"

# The command line: the plan hash is required and checked, and the exit status tells a damaged log.
out, err = io.StringIO(), io.StringIO()
with redirect_stdout(out), redirect_stderr(err):
    assert paired.main([str(clean_log), "--plan", str(plan_path), "--plan-sha256", digest]) == 0
    assert fails(lambda: paired.main([str(clean_log), "--plan", str(plan_path), "--plan-sha256", "0" * 64]), SystemExit)
    assert paired.main([str(base_log), "--plan", str(plan_path), "--plan-sha256", digest]) == 1
assert "Decision: promote." in out.getvalue() and "Decision: incomplete." in out.getvalue()
with redirect_stdout(io.StringIO()), redirect_stderr(err):
    assert confirm.main(["status", "--plan", str(plan_path), "--plan-sha256", digest, "--log", str(base_log)]) == 0
    assert fails(lambda: confirm.main(["status", "--plan", str(plan_path), "--plan-sha256", "0" * 64,
                                       "--log", str(base_log)]), SystemExit)
    assert fails(lambda: confirm.main(["run", "--plan", str(old), "--plan-sha256", old_digest, str(work),
                                       "--books", str(work), "--log", str(work / "x"), "--work", str(work)]), SystemExit)
confirm.prepare, confirm.engine_facts, confirm.code_identity = real_prepare, real_facts, real_identity
confirm.metadata.version = real_version


# ---- Real matches in the pinned engine (--engine CACHE BOOKS) ----------------------------

def engine_tests(cache, books):
    import pkrbot
    import match
    q15 = hashlib.sha256((books / "q15.h4.bin").read_bytes()).hexdigest()
    path = work / "engine-plan.json"
    plan = paired.load_plan(path, confirm.new_plan(path, "engine", G, "candidate", 1, count=2, stage="smoke",
                                                   books={"RIFFLE_CANDIDATE": books / "q0.h4.bin"}))
    design = confirm.design_of(plan)
    candidate, incumbent = plan["policies"]["candidate"], plan["policies"]["match"]
    assert candidate["books"]["RIFFLE_CANDIDATE"] == dict(file="q0.h4.bin", sha256=Q0, feature_mode=0)

    # Verification against the real pinned files, and the refusals it must give.
    fingerprint = confirm.verify(design, cache, books, allow_dirty=True)
    assert fingerprint["engine"] == dict(game_clock=60.0, enforce_clock=True, response_timeout=10.0, rounds=1000,
                                         stack=400, blinds=[1, 2], hands=1000)
    assert fingerprint["harness"]["pkrbot"] == "1.0.4" and fingerprint["books"]["candidate"] == {"RIFFLE_CANDIDATE": Q0}
    spoiled = work / "cache"
    shutil.rmtree(spoiled, ignore_errors=True)
    shutil.copytree(cache, spoiled)
    with open(spoiled / "4/python_skeleton/player.py", "a") as file:
        file.write("\n# one line more\nprint()\n")
    assert refused(lambda: confirm.verify(design, spoiled, books, allow_dirty=True), "harness pins", "digest mismatch")
    swapped = work / "swapped"
    swapped.mkdir()
    shutil.copyfile(books / "q15.h4.bin", swapped / "q0.h4.bin")        # another book under the planned name
    assert refused(lambda: confirm.verify(design, cache, swapped, allow_dirty=True),
                   "book candidate/RIFFLE_CANDIDATE", q15, "the plan froze " + Q0)

    built = confirm.build_kernel(work / "kernel", ["candidate", "match"])
    assert built == confirm.build_kernel(work / "kernel", ["candidate", "match"])     # the same bytes again
    engine = None

    def stage():
        nonlocal engine
        root = Path(tempfile.mkdtemp(dir=work))
        confirm.prepare(cache, ["4"], stage=root)
        shutil.copyfile(work / "kernel" / "equity.so", root / "equity.so")
        (root / "measure").touch()
        if engine is None:
            sys.path.insert(0, str(root / "0"))
            import engine as pinned
            engine = pinned
        return root

    SEED = 990001

    def play(policy=candidate, hands=40, fault=None, side="riffle", seat=0, label=None, env=None):
        root = stage()
        spec = dict(stage="test", seed=SEED, opponent="4", seat=seat, label=label or policy["mode"], policy=policy,
                    hands=hands, cache=str(cache), books=str(books))
        commands, environments = [None, None], [None, None]
        if fault:
            which = side == "opponent"
            rest = (["4", "-", str(match.seed_for(SEED, "opponent"))] if which else
                    ["riffle", policy["mode"], str(match.seed_for(SEED, "hero"))])
            commands[which] = lambda fd: [sys.executable, str(HERE / "test_confirm.py"), "faulty-bot", str(root),
                                          str(fd), *rest]
            environments[which] = dict(confirm.scrubbed() if which else confirm.policy_env(spec, root / "live.ndjson"),
                                       CONFIRM_TEST_FAULT=fault)
        if env:                                                     # the bot's environment, behind the plan's back
            environments[0] = dict(confirm.policy_env(spec, root / "live.ndjson"), **env)
        row = confirm.run_match(engine, match, pkrbot, root, spec, commands, environments)
        json.dumps(row)                                             # a row must always be writable
        return row

    def failed(row):
        return sorted((f["by"], f["kind"]) for f in row.get("failure", []))

    # Clean short matches: candidate and incumbent on the same deals, from both seats.
    clean = play()
    assert clean["status"] == "ok" and "failure" not in clean and clean["hands"] == 40 and type(clean["chips"]) is int
    assert clean["deals"] == clean["deals_expected"] and clean["exits"] == [0, 0] and clean["forfeits"] == [0, 0]
    live = clean["live"]
    assert [p["sha256"] for p in live["policies"]] == [Q0] and live["policies"][0]["feature_mode"] == 0
    assert live["policies"][0]["pinned"] is True and live["hands"] == 40
    assert live["lookups"] > 0 and live["proposals"] > 0 and live["decisions"] >= live["lookups"]
    assert clean["metrics"]["book"]["sha256"] == Q0 and clean["metrics"]["peak_kib"] > 0
    assert 0 < clean["seconds"][0] < 60 and clean["queries"][0] == live["decisions"] + 40
    old = play(incumbent)
    assert old["status"] == "ok" and old["live"]["policies"] == [] and old["live"]["lookups"] == 0
    assert old["deals"] == clean["deals"] and play(seat=1)["deals"] == clean["deals"]
    # The whole 1,000 hands reproduce match.py's own result for the incumbent: the audit log only observes.
    root = stage()
    theirs = match.play(engine, root, "4", "match", SEED, 0)
    ours = play(incumbent, hands=1000)
    assert ours["status"] == "ok" and (ours["chips"], ours["deals"], ours["actions"]) == \
        (theirs["chips"], theirs["deals"], theirs["actions"]), (ours["chips"], theirs["chips"])
    assert ours["chips"] == 344                                      # match.py at 62b1839, same seed

    # Strategy switches. The row carries what the bot itself read; the plan's entry is all it is given.
    assert clean["strategy"] == dict(lead_protection=True, locked_hands=0, translate_bp=0)
    assert old["strategy"] == dict(lead_protection=True, locked_hands=0, translate_bp=None)
    assert ours["strategy"]["lead_protection"] is True and ours["strategy"]["locked_hands"] > 0
    switched = dict(candidate, env={"RIFFLE_LEAD_PROTECTION": "0", "RIFFLE_TRANSLATE_BP": "150"})
    row = play(switched)
    assert row["status"] == "ok" and row["deals"] == clean["deals"]
    assert row["strategy"] == dict(lead_protection=False, locked_hands=0, translate_bp=150)
    free = play(dict(incumbent, env={"RIFFLE_LEAD_PROTECTION": "0"}), hands=1000, label="match-nolp")
    assert free["status"] == "ok" and free["deals"] == ours["deals"]
    assert free["strategy"] == dict(lead_protection=False, locked_hands=0, translate_bp=None)
    assert (free["chips"], free["actions"]) != (ours["chips"], ours["actions"])     # it played the lead out
    # A bot that played with other switches than its entry sets: a failure row, whoever set them.
    for policy, env in [(candidate, {"RIFFLE_LEAD_PROTECTION": "0"}), (candidate, {"RIFFLE_TRANSLATE_BP": "150"}),
                        (incumbent, {"RIFFLE_LEAD_PROTECTION": "0"}), (switched, {"RIFFLE_LEAD_PROTECTION": "1"})]:
        row = play(policy, env=env)
        assert failed(row) == [("riffle", "policy_inactive")], (env, row.get("failure"))
        assert "strategy switches" in row["failure"][0]["detail"] and type(row["chips"]) is int
    # A policy without a planned book: ensemble loads the calibrated book the code ships, and must consult it.
    shipped = confirm.shipped_books()
    ensemble = dict(mode="ensemble", env={}, books={})
    row = play(ensemble)
    assert row["status"] == "ok" and row["deals"] == clean["deals"], row.get("failure")
    assert [(p["file"], p["sha256"], p["feature_mode"]) for p in row["live"]["policies"]] == [
        ("calibrated.bin", shipped["calibrated.bin"], 2)] and row["live"]["lookups"] > 0
    assert row["strategy"] == dict(lead_protection=True, locked_hands=0, translate_bp=0)
    real_shipped = confirm.shipped_books
    confirm.shipped_books = lambda root=None: dict(shipped, **{"calibrated.bin": "0" * 64})
    try:
        row = play(ensemble)
    finally:
        confirm.shipped_books = real_shipped
    assert failed(row) == [("harness", "harness_error")] and "does not ship" in row["failure"][0]["detail"]
    # A scripted development opponent in the same harness: its digest is in the row.
    root = stage()
    spec = dict(stage="development", seed=SEED, opponent="dev-medley", seat=1, label="candidate", policy=candidate,
                hands=40, cache=str(cache), books=str(books))
    row = confirm.run_match(engine, match, pkrbot, root, spec)
    assert row["status"] == "ok" and row["opponent_digest"] == confirm.local.digest("dev-medley"), row.get("failure")
    assert row["hands"] == 40 and row["deals"] == clean["deals"] and row["live"]["lookups"] > 0

    # Faulty bots. The match is played out under the engine's rules and the row names who and what.
    for fault, kind, word in [("bad-raise@5", "illegal_action", "R100000"), ("garble@5", "illegal_action", "X?"),
                              ("bad-ack@3", "illegal_action", "end of a hand")]:
        row = play(fault=fault)
        assert failed(row) == [("riffle", kind)] and word in row["failure"][0]["detail"], (fault, row["failure"])
        assert row["status"] == "failed" and row["hands"] == 40 and type(row["chips"]) is int and row["exits"] == [0, 0]
        assert row["deals"] == clean["deals"] and row["failure"][0]["hand"] is not None
    for fault, status, word in [("exit@7", 3, "exit status 3"), ("raise@7", 1, "injected failure inside the bot")]:
        row = play(fault=fault)
        assert failed(row) == [("riffle", "crash")] and word in row["failure"][0]["detail"], (fault, row["failure"])
        assert row["exits"] == [status, 0] and row["hands"] == 40 and type(row["chips"]) is int
        assert row["forfeits"][0] > 0 and row["seconds"][0] < 60 and "live" not in row
        assert row["failure"][0]["count"] == 1
    theirs = play(fault="exit@7", side="opponent")
    assert failed(theirs) == [("opponent", "crash")] and theirs["exits"] == [0, 3] and theirs["chips"] > 0
    assert theirs["live"]["lookups"] > 0
    assert failed(play(fault="bad-raise@5", side="opponent")) == [("opponent", "illegal_action")]
    assert failed(play(incumbent, fault="garble@2")) == [("riffle", "illegal_action")]
    # The engine's clock: one answer over its 10 s socket limit, and the whole 60 s used up.
    row = play(fault="slow@4", hands=12)
    assert failed(row) == [("riffle", "timeout")] and "10 s socket limit" in row["failure"][0]["detail"]
    assert 10 <= row["seconds"][0] < 60 and row["slowest"][0] >= 10 and row["hands"] == 12
    row = play(fault="drain@4", hands=12)
    assert failed(row) == [("riffle", "timeout")] and "60 s game clock ran out" in row["failure"][0]["detail"]
    assert row["seconds"][0] == 60.0 and row["forfeits"][0] > 0
    assert paired.failures_of(row) == [("riffle", "timeout")]
    # A candidate that is not the one named: wrong pin (the bot refuses to start), a mode that ignores
    # the candidate variable and loads its own book, and a mode that loads none.
    bad = dict(candidate, books={"RIFFLE_CANDIDATE": dict(file="q0.h4.bin", sha256="0" * 64, feature_mode=0)})
    row = play(bad)
    assert failed(row) == [("riffle", "crash")] and "pinned to SHA-256" in row["failure"][0]["detail"]
    assert row["exits"][0] == 1 and "live" not in row
    row = play(dict(candidate, mode="ensemble"), label="candidate")
    assert failed(row) == [("riffle", "policy_inactive")] and Q0 in row["failure"][0]["detail"]
    assert [p["feature_mode"] for p in row["live"]["policies"]] == [2] and row["live"]["lookups"] > 0
    row = play(dict(candidate, mode="match"), label="candidate")
    assert failed(row) == [("riffle", "policy_inactive")] and "no book" in row["failure"][0]["detail"]
    # A mode that loads a book the code ships needs no plan entry for it. That the incumbent is plain
    # match is the plan's business (paired.conformance), not the row's.
    row = play(dict(incumbent, mode="priced"), label="match")
    assert row["status"] == "ok" and [p["file"] for p in row["live"]["policies"]] == ["priced.bin"]
    assert row["live"]["policies"][0]["sha256"] == shipped["priced.bin"] and row["live"]["lookups"] > 0

    # A leaking engine: the opponent's cards sent after a fold. The wire check names the seat that got them.
    honest = engine.Game.log_terminal_state

    def leaking(self, players, round_state):
        honest(self, players, round_state)
        if not any(clause.startswith("O") for clause in self.player_messages[0]):
            cards = engine.CCARDS(round_state.previous_state.hands[1])
            self.player_messages[0].insert(len(self.player_messages[0]) - 1, "O" + cards)

    engine.Game.log_terminal_state = leaking
    try:
        row = play(hands=20)
    finally:
        engine.Game.log_terminal_state = honest
    assert set(failed(row)) <= {("riffle", "hidden_state"), ("opponent", "hidden_state")} and failed(row)
    assert ("riffle", "hidden_state") in failed(row) and row["status"] == "failed"
    assert sum(f["count"] for f in row["failure"]) > 2 and "may not see" in row["failure"][0]["detail"]

    # Harness errors end the match without a chip result.
    real_round, calls = engine.Game.run_round, [0]

    def breaking(self, players):
        calls[0] += 1
        if calls[0] == 6:
            raise AssertionError("injected engine failure")
        return real_round(self, players)

    engine.Game.run_round = breaking
    try:
        row = play(hands=20)
    finally:
        engine.Game.run_round = real_round
    assert failed(row) == [("harness", "harness_error")] and "injected engine failure" in row["failure"][0]["detail"]
    assert row["chips"] is None and row["hands"] == 5 and row["deals"] != row["deals_expected"]

    def uneven(self, players):
        real_round(self, players)
        players[0].bankroll += 1                                    # a chip from nowhere

    engine.Game.run_round = uneven
    try:
        row = play(hands=20)
    finally:
        engine.Game.run_round = real_round
    assert failed(row) == [("harness", "harness_error")] and "not zero-sum" in row["failure"][0]["detail"]
    assert row["chips"] is None and row["hands"] == 1
    real_deals = confirm.dry_deals
    confirm.dry_deals = lambda *args: "0" * 64
    try:
        row = play(hands=20)
    finally:
        confirm.dry_deals = real_deals
    assert failed(row) == [("harness", "harness_error")] and "expected digest" in row["failure"][0]["detail"]
    assert row["chips"] is None and row["hands"] == 20
    assert confirm.dry_deals(engine, match, pkrbot, SEED, 40) == clean["deals"]
    assert confirm.dry_deals(engine, match, pkrbot, SEED + 1, 40) != clean["deals"]
    assert pkrbot.Deck is not None and not list(Path(work).glob("**/metrics.json.tmp"))


if "--engine" in sys.argv:
    at = sys.argv.index("--engine")
    engine_tests(Path(sys.argv[at + 1]).resolve(), Path(sys.argv[at + 2]).resolve())
    print("runner, plan, seeds and verdict checks pass, with real matches and faulty bots in the pinned engine")
else:
    print("runner, plan, seeds and verdict checks pass (stand-in match process; --engine CACHE BOOKS adds real matches)")
