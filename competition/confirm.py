"""Play the section 6 competition test: one fresh process per match, one log row per match.

Commands
    new-plan   write a plan file (never over an existing one) and print its SHA-256
    verify     check pins, pkrbot, books, code and engine constants against a plan; play nothing
    run        play, or resume, the plan's matches into an append-only NDJSON log
    status     count a log's rows against its plan
    play-one   internal: one match in this process (the runner starts one per match)

The plan (schema riffle-confirm-plan/1, checked by paired.py) names the candidate
and incumbent policies with their mode, environment and books (file name, SHA-256,
feature mode), the opponents, the deal seeds and the generator seed they come from
(seeds.py), the hands per match, the harness pins, the code revision, the bootstrap
seed and draws and the promotion thresholds. `run` and `verify` take the plan's
SHA-256 on the command line and refuse a file that does not hash to it.

Before any match the runner verifies: the pinned engine and opponent files
(sources.py), the pkrbot version, every book's digest and feature mode, the code
revision and a digest of this directory's code, and the pinned engine's clock
constants. It builds the kernel once and records its digest. A difference is a
refusal: nothing is played and nothing is written.

The log. Line 1 is a header row with the plan hash and a fingerprint (code, books,
kernel, harness, engine constants). Each invocation adds a session row. Each match
adds an attempt row when it starts and exactly one match row when it ends, whatever
happened. On restart the runner refuses to continue if the plan hash or any part
of the fingerprint differs from the header, skips matches that have a row, and
plays the rest. A match that was in flight when a runner stopped has no row; the
restart writes an "abandoned" row for that attempt and plays it again, so nothing
is replayed without a trace. A match row is never rewritten and never replayed.

Each match runs in its own process, which starts two fresh bot processes and plays
the plan's hands through the pinned engine's own Game.run_round and Player.query.
The deck stream depends on the deal seed alone, so the expected deal digest is
computed before play, compared with what the engine dealt and both are recorded.
Riffle's audit log (RIFFLE_LIVE_LOG) is on for both policies: the row records the
SHA-256 and feature mode of every book the bot loaded and the table lookups,
proposals and switches it made. A policy with planned books must load exactly
those. A policy without one (match, or ensemble with its calibrated book) may
load only a book shipped in engine23, which the code revision freezes; the
header lists those files' digests under "shipped".

Strategy switches. A policy entry's env freezes them: RIFFLE_LEAD_PROTECTION (1 or
0; new-plan always writes it for the candidate) and RIFFLE_TRANSLATE_BP (0 is the
exact fallback). A bot gets no RIFFLE_ variable but those of its entry. Every row
records under "strategy" what the bot itself read: lead_protection, the number of
hands it began with its lead locked, and translate_bp. A bot that played with
other switches than its entry sets is a policy_inactive failure row.

Opponents are pinned ids from pins.json. Stage "development" (screen.py) may add
the scripted opponents of dev24/opponents.py; the header and each row then carry
their content digests. Any other stage refuses them.

Failures are rows, never exceptions. "failure" lists {by, kind, detail, hand, count}
with by in riffle | opponent | harness and kind one of

    timeout          the engine's 60 s game clock ran out, or one answer took longer
                     than the engine's own 10 s socket limit (config.CONNECT_TIMEOUT)
    illegal_action   an action the engine refused or quietly replaced, or a malformed answer
    crash            the bot closed its connection, exited non-zero or did not exit
    hidden_state     a message to a bot held a card that seat may not see
    policy_inactive  a policy with books did not load exactly those books, or made no table
                     lookup, or the bot played with other strategy switches than its entry sets
    harness_error    anything else: the engine raised, a hand was not zero-sum, the deals
                     differ from the seed's, the match process died or overran

After a bot's failure the match is played out under the engine's own rules (it
checks or folds for a bot it no longer asks) and its chip result is recorded.
A harness error ends the match with no chip result. paired.py scores a Riffle
failure as a loss and never passes a log that holds any failure row.
"""

import argparse
import ast
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import gzip
import hashlib
from importlib import metadata
import json
import os
from pathlib import Path
import platform
import queue
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time

from dev24 import opponents as local     # development-only scripted opponents; never in a confirmation
import paired
import seeds as seed_lists
from sources import prepare

HERE = Path(__file__).resolve().parent
PKRBOT = "1.0.4"              # the version match.py requires
WALL_LIMIT = 900.0            # seconds one match process may run before the runner ends it
EXIT_GRACE = 5                # seconds a bot has to exit after the final Q, as in match.py
OUTCOMES = ("exact", "unvisited", "off_tree", "translated", "translated_unvisited", "rejected")
CODE_SKIP_DIRS = {"__pycache__", "records"}
CODE_SKIP_SUFFIXES = {".pyc", ".so", ".o", ".md", ".ndjson"}
WIRE = "TPHGFCKRDBOAQ"        # clause letters of the engine's socket protocol


class Refusal(Exception):
    """Something differs from what was frozen. Nothing is played."""


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def clean(text, limit=400):
    """One line of detail without the home directory."""
    text = " ".join(str(text).split()).replace(str(Path.home()), "~")
    return text if len(text) <= limit else text[:limit - 3] + "..."


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as file:
        for block in iter(lambda: file.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def scrubbed(env=None):
    """The environment without any RIFFLE_ variable: a policy gets only what its plan entry sets."""
    return {k: v for k, v in (os.environ if env is None else env).items() if not k.startswith("RIFFLE_")}


# ---- What is frozen ----------------------------------------------------------------------

def tree_digest(root=HERE):
    """SHA-256 over the code and policy files of this directory: one 'digest  path' line each."""
    digest = hashlib.sha256()
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root)
        if (not path.is_file() or path.suffix in CODE_SKIP_SUFFIXES or CODE_SKIP_DIRS & set(relative.parts)
                or any(part.startswith(".") for part in relative.parts)):
            continue
        digest.update(f"{sha256_file(path)}  {relative.as_posix()}\n".encode())
    return digest.hexdigest()


def shipped_books(root=HERE):
    """{file name: SHA-256} of the books shipped with the code in engine23, such as the
    calibrated book of mode ensemble. The code revision and tree digest freeze them."""
    return {path.name: sha256_file(path) for path in sorted((root / "engine23").glob("*.bin"))}


def code_identity(root=HERE):
    """The git revision of the checkout, whether this directory differs from it, and the tree digest."""
    def git(*args):
        return subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, check=True,
                              timeout=60).stdout.strip()
    try:
        revision = git("rev-parse", "HEAD")
        dirty = bool(git("status", "--porcelain", "--untracked-files=all", "--", "."))
    except (OSError, subprocess.SubprocessError):
        revision, dirty = None, None
    return dict(revision=revision, dirty=dirty, tree=tree_digest(root))


def pins_digest():
    return sha256_file(HERE / "pins.json")


def engine_facts(cache):
    """The pinned engine's constants, read from config.py without running it."""
    values = {}
    for node in ast.parse((Path(cache) / "0" / "config.py").read_text()).body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            try:
                values[node.targets[0].id] = ast.literal_eval(node.value)
            except ValueError:
                pass
    return dict(game_clock=values["STARTING_GAME_CLOCK"], enforce_clock=values["ENFORCE_GAME_CLOCK"],
                response_timeout=values["CONNECT_TIMEOUT"], rounds=values["NUM_ROUNDS"],
                stack=values["STARTING_STACK"], blinds=[values["SMALL_BLIND"], values["BIG_BLIND"]])


def book_entry(path):
    from engine23.books import inspect
    meta = inspect(path)
    return dict(file=Path(path).name, sha256=meta["sha256"], feature_mode=meta["feature_mode"])


def new_plan(path, name, generator_seed, mode, bootstrap_seed, *, books=None, env=None, label=None,
             count=seed_lists.CONFIRMATION, hands=paired.HANDS, stage="confirmation", opponents=("4", "5"),
             draws=paired.DRAWS, note=None, code=None, lead_protection=True):
    """Write a plan, never over an existing file, and return its SHA-256.

    `books` maps an environment variable to a book file; its name, digest and feature
    mode go into the plan. `code` is {revision, tree}; pass None values to leave the
    code unfrozen, which can never support a pass. The candidate's entry always
    states RIFFLE_LEAD_PROTECTION, from `lead_protection` unless `env` sets it.
    """
    label = label or mode
    env = {"RIFFLE_LEAD_PROTECTION": "1" if lead_protection else "0", **(env or {})}
    plan = dict(schema=paired.CONFIRM_SCHEMA, name=name, stage=stage, candidate=label, incumbent="match",
                opponents=list(opponents), seeds=seed_lists.confirmation(generator_seed, count), hands=hands,
                bootstrap_seed=bootstrap_seed, bootstrap_draws=draws,
                policies={label: dict(mode=mode, env=dict(env),
                                      books={v: book_entry(p) for v, p in (books or {}).items()}),
                          "match": dict(mode="match", env={}, books={})},
                generator=dict(method=seed_lists.METHOD, seed=generator_seed),
                harness=dict(pins_sha256=pins_digest(), pkrbot=PKRBOT),
                code=dict(code or dict(revision=None, tree=None)), thresholds=dict(paired.THRESHOLDS))
    if note:
        plan["note"] = note
    data = (json.dumps(paired.check_plan(plan), indent=1) + "\n").encode()
    with open(path, "xb") as file:
        file.write(data)
    return hashlib.sha256(data).hexdigest()


def design_of(plan):
    """What the runner needs from a registered plan."""
    return dict(stage=plan["stage"], name=plan["name"], sha256=plan["sha256"], registered=True,
                labels=[plan["candidate"], plan["incumbent"]], policies=plan["policies"],
                opponents=plan["opponents"], seeds=plan["seeds"], hands=plan["hands"],
                code=plan["code"], harness=plan["harness"])


def screen_design(name, policies, opponents, seeds, hands=paired.HANDS):
    """A development design. Its hash is the digest of its own canonical text; it is not a plan."""
    spec = dict(name=name, policies=policies, opponents=list(opponents), seeds=list(seeds), hands=hands)
    digest = hashlib.sha256(json.dumps(spec, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    return dict(stage="development", name=name, sha256=digest, registered=False, labels=list(policies),
                policies=policies, opponents=list(opponents), seeds=list(seeds), hands=hands, code=None,
                harness=None, spec=spec)


def keys(design):
    """Every planned match in play order: (seed, opponent, seat, label).

    The policies of one seed, opponent and seat are neighbours, and which goes first
    rotates, so drifting machine load falls on all of them alike.
    """
    labels, out = design["labels"], []
    for i, seed in enumerate(design["seeds"]):
        for j, opponent in enumerate(design["opponents"]):
            for seat in (0, 1):
                turn = (i + j + seat) % len(labels)
                out += [(seed, opponent, seat, label) for label in labels[turn:] + labels[:turn]]
    return out


def build_kernel(work, modes):
    """Build the kernel the way match.py does and put it at work/equity.so. Returns its record.

    The build goes to a scratch folder first, and an existing kernel with the same
    bytes is left alone, so matches in flight never see a half-written file.
    """
    import match
    work.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=work) as folder:
        command = match.build(Path(folder), modes, timeout=900)
        built, target = Path(folder) / "equity.so", work / "equity.so"
        digest = sha256_file(built)
        if not target.exists() or sha256_file(target) != digest:
            os.replace(built, target)
    version = subprocess.run([command[0], "--version"], capture_output=True, text=True).stdout.splitlines()
    return dict(sha256=digest, command=command[:-1], compiler=version[0] if version else None)


def verify(design, cache, books, allow_dirty=False, installed=None):
    """Check everything that is frozen and return the fingerprint, still without its kernel.

    Raises Refusal on any difference. run() builds the kernel once it holds the log.
    """
    from report import MODES
    cache, books = Path(cache), Path(books)
    for label, policy in design["policies"].items():
        if policy["mode"] not in MODES:
            raise Refusal(f"policy {label} names the unknown mode {policy['mode']}")
        if any(key == "RIFFLE_LIVE_LOG" or key == "RIFFLE_KERNEL" for key in policy["env"]):
            raise Refusal(f"policy {label} sets a variable the runner owns")
    strategy = {}
    for label, policy in design["policies"].items():
        try:
            strategy[label] = paired.strategy_of(policy)
        except ValueError as error:
            raise Refusal(f"policy {label}: {error}") from None
    if len(set(design["seeds"])) != len(design["seeds"]) or len(set(design["labels"])) != len(design["labels"]):
        raise Refusal("the design repeats a seed or a policy label")
    scripted = [name for name in design["opponents"] if local.is_local(name)]
    if scripted and design["stage"] != "development":
        raise Refusal(f"{', '.join(scripted)}: scripted opponents are for stage development only, "
                      f"this is stage {design['stage']}")
    try:
        guests = {name: local.digest(name) for name in scripted}
        prepare(cache, [name for name in design["opponents"] if name not in guests])
    except (OSError, ValueError, KeyError) as error:
        raise Refusal(f"harness pins: {clean(error)}") from None
    harness = dict(pins_sha256=pins_digest(), pkrbot=installed or metadata.version("pkrbot"),
                   python=platform.python_version(), machine=platform.machine())
    wanted = design["harness"] or dict(pins_sha256=harness["pins_sha256"], pkrbot=PKRBOT)
    if harness["pins_sha256"] != wanted["pins_sha256"]:
        raise Refusal(f"pins.json is {harness['pins_sha256']}, the plan froze {wanted['pins_sha256']}")
    if harness["pkrbot"] != wanted["pkrbot"] or harness["pkrbot"] != PKRBOT:
        raise Refusal(f"pkrbot {harness['pkrbot']} is installed, the plan and match.py need {wanted['pkrbot']}")
    loaded = {}
    for label, policy in design["policies"].items():
        loaded[label] = {}
        for variable, book in sorted(policy["books"].items()):
            try:
                found = book_entry(books / book["file"])
            except ValueError as error:
                raise Refusal(f"book {label}/{variable}: {clean(error)}") from None
            if found["sha256"] != book["sha256"]:
                raise Refusal(f"book {label}/{variable} ({book['file']}) has SHA-256 {found['sha256']}, "
                              f"the plan froze {book['sha256']}")
            if found["feature_mode"] != book["feature_mode"]:
                raise Refusal(f"book {label}/{variable} is feature mode {found['feature_mode']}, "
                              f"the plan froze {book['feature_mode']}")
            loaded[label][variable] = found["sha256"]
    code = code_identity()
    if code["dirty"] is not False and not allow_dirty:
        raise Refusal("the checkout is not a clean git revision (use --allow-dirty for a run that cannot pass)")
    frozen = design["code"]
    if frozen and (frozen["revision"] or frozen["tree"]) and \
            (frozen["revision"], frozen["tree"]) != (code["revision"], code["tree"]):
        raise Refusal(f"code is revision {code['revision']} tree {code['tree']}, the plan froze "
                      f"revision {frozen['revision']} tree {frozen['tree']}")
    engine = engine_facts(cache)
    if engine["enforce_clock"] is not True or engine["game_clock"] != paired.CLOCK:
        raise Refusal(f"the pinned engine's clock is {engine['game_clock']} s (enforced: {engine['enforce_clock']}); "
                      f"the analysis assumes an enforced {paired.CLOCK} s")
    if not 0 < design["hands"] <= engine["rounds"]:
        raise Refusal(f"{design['hands']} hands per match, the engine plays {engine['rounds']}")
    engine["hands"] = design["hands"]
    return dict(code=code, books=loaded, kernel=None, harness=harness, engine=engine, strategy=strategy,
                opponents=guests, shipped=shipped_books())


# ---- The log -----------------------------------------------------------------------------

class Log:
    """An append-only NDJSON file held under an exclusive lock for the life of one runner."""

    def __init__(self, path):
        self.path = Path(path)
        self.fd = os.open(self.path, os.O_RDWR | os.O_APPEND | os.O_CREAT, 0o644)
        self.mutex = threading.Lock()
        try:
            fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            os.close(self.fd)
            raise Refusal(f"another runner holds {self.path.name}") from None

    def rows(self):
        return read_rows(self.path)

    def append(self, row):
        line = (json.dumps(row, separators=(",", ":")) + "\n").encode()
        with self.mutex:
            if os.write(self.fd, line) != len(line):
                raise OSError("short write to the log")
            os.fsync(self.fd)

    def close(self):
        os.close(self.fd)


def read_rows(path, tolerant=False):
    """Every row of a log. A line that is not a JSON object is a refusal: nothing here repairs a log.

    `tolerant` drops a final partial line, for reading a log another runner is writing.
    """
    path = Path(path)
    data = path.read_bytes()
    if data and not data.endswith(b"\n"):
        if not tolerant:
            raise Refusal(f"{path.name} ends in a partial line; it needs a person's decision")
        data = data[:data.rfind(b"\n") + 1]
    rows = []
    for number, line in enumerate(data.decode().splitlines(), 1):
        try:
            row = json.loads(line)
        except ValueError:
            row = None
        if not isinstance(row, dict):
            raise Refusal(f"{path.name} line {number} is not a JSON object")
        rows.append(row)
    return rows


def differences(old, new):
    """Which frozen parts of two fingerprints differ, in words."""
    found = []
    for part in ("code", "books", "kernel", "harness", "engine", "strategy", "opponents", "shipped"):
        a, b = old.get(part), new.get(part)
        if a == b:
            continue
        if part == "code":
            found.append(f"code revision {a and a.get('revision')} tree {a and str(a.get('tree'))[:12]} in the log, "
                         f"{b['revision']} tree {b['tree'][:12]} now" + (" (dirty)" if b.get("dirty") else ""))
        elif part == "books":
            names = sorted({f"{label}/{v}" for side in (a or {}, b) for label, held in side.items() for v in held
                            if (a or {}).get(label, {}).get(v) != b.get(label, {}).get(v)})
            found.append("book digest differs for " + (", ".join(names) or "the set of policies"))
        else:
            found.append(f"{part} differs: {json.dumps(a, sort_keys=True)} in the log, "
                         f"{json.dumps(b, sort_keys=True)} now")
    return found


def replay(rows, design, fingerprint):
    """Read an existing log against this run. Returns (finished rows by key, attempts, open attempts)."""
    header = rows[0]
    if header.get("type") != "header" or header.get("schema") != paired.LOG_SCHEMA:
        raise Refusal("line 1 of the log is not a runner header")
    named = header.get("plan") or {}
    if named.get("sha256") != design["sha256"]:
        raise Refusal(f"the log was started under plan {named.get('sha256')}, this run has {design['sha256']}")
    if header.get("stage") != design["stage"]:
        raise Refusal(f"the log is stage {header.get('stage')}, this run is {design['stage']}")
    changed = differences(header.get("fingerprint") or {}, fingerprint)
    if changed:
        raise Refusal("the log's header records something else: " + "; ".join(changed))
    planned = set(keys(design))
    done, attempts, pending = {}, Counter(), {}
    for number, row in enumerate(rows[1:], 2):
        kind = row.get("type")
        if kind == "match":
            key = (row.get("seed"), row.get("opponent"), row.get("seat"), row.get("mode"))
            if key not in planned or row.get("stage") != design["stage"]:
                raise Refusal(f"log line {number} is a match outside this plan")
            if key in done:
                raise Refusal(f"log line {number} repeats a match")
            done[key] = row
            pending.pop(key, None)
        elif kind == "attempt":
            key = tuple(row.get("key") or ())
            attempts[key] = max(attempts[key], row.get("attempt") or 0)
            pending[key] = attempts[key]
        elif kind == "abandoned":
            pending.pop(tuple(row.get("key") or ()), None)
        elif kind not in ("session", "session_end"):
            raise Refusal(f"log line {number} has the unknown type {kind}")
    return done, attempts, pending


def cells(design, done):
    """How many seed x opponent x seat cells have every policy on one deal digest, and which do not."""
    agreed, apart = 0, []
    for seed in design["seeds"]:
        for opponent in design["opponents"]:
            for seat in (0, 1):
                rows = [done.get((seed, opponent, seat, label)) for label in design["labels"]]
                if all(rows):
                    same = len({row.get("deals") for row in rows}) == 1 and rows[0].get("deals")
                    agreed += bool(same)
                    if not same:
                        apart.append([seed, opponent, seat])
    return agreed, apart


def failure_row(design, key, attempt, detail):
    seed, opponent, seat, label = key
    return dict(type="match", stage=design["stage"], opponent=opponent, mode=label,
                riffle_mode=design["policies"][label]["mode"], seed=seed, seat=seat, chips=None, hands=0,
                deals=None, status="failed",
                failure=[dict(by="harness", kind="harness_error", detail=clean(detail), hand=None, count=1)])


def spawn(command, spec, folder, wall_limit, abort):
    """Run one match process. Returns (result dict or None, note on what went wrong, seconds)."""
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "spec.json").write_text(json.dumps(spec))
    started = time.monotonic()
    with open(folder / "child.log", "wb") as output:
        process = subprocess.Popen([*command, str(folder / "spec.json")], stdin=subprocess.PIPE, stdout=output,
                                   stderr=subprocess.STDOUT, start_new_session=True, env=scrubbed())
        note = None
        try:
            while True:
                try:
                    code = process.wait(timeout=0.5)
                    break
                except subprocess.TimeoutExpired:
                    if abort.is_set():
                        code, note = None, "aborted"
                        break
                    if time.monotonic() - started > wall_limit:
                        code, note = None, f"the match process exceeded the {wall_limit:.0f} s wall limit"
                        break
        finally:
            try:        # the match process leads its own group: this also ends its two bots
                os.killpg(process.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
            process.wait()
            process.stdin.close()
    elapsed = time.monotonic() - started
    if note:
        return None, note, elapsed
    try:
        result = json.loads((folder / "result.json").read_text())
    except (OSError, ValueError):
        result = None
    if code != 0 or not isinstance(result, dict):
        lines = (folder / "child.log").read_text(errors="replace").strip().splitlines()
        return None, f"the match process ended with status {code} and no result: {' | '.join(lines[-3:])}", elapsed
    return result, None, elapsed


def run(design, fingerprint, log_path, work, cache, books, jobs=1, limit=None, live_dir=None,
        command=None, wall_limit=WALL_LIMIT, say=print, builder=build_kernel):
    """Play every planned match that has no row yet. Returns a summary of the session.

    `fingerprint` comes from verify(). The kernel is built here, under the log's lock.
    """
    work = Path(work)
    work.mkdir(parents=True, exist_ok=True)
    command = command or [sys.executable, str(HERE / "confirm.py"), "play-one"]
    log = Log(log_path)
    try:
        modes = [design["policies"][label]["mode"] for label in design["labels"]]
        fingerprint = dict(fingerprint, kernel=builder(work / "kernel", modes))
        rows = log.rows()
        if rows:
            done, attempts, pending = replay(rows, design, fingerprint)
        else:
            done, attempts, pending = {}, Counter(), {}
            log.append(dict(type="header", schema=paired.LOG_SCHEMA, stage=design["stage"],
                            plan=dict(name=design["name"], sha256=design["sha256"]),
                            **({} if design["registered"] else dict(design=design["spec"])),
                            fingerprint=fingerprint, created=now()))
        for key, attempt in sorted(pending.items()):
            log.append(dict(type="abandoned", key=list(key), attempt=attempt, noted=now(),
                            reason="a runner stopped before this match produced a row; it is played again"))
        order = keys(design)
        todo = [key for key in order if key not in done]
        waiting = todo if limit is None else todo[:limit]
        log.append(dict(type="session", fingerprint_sha256=paired.fingerprint_digest(fingerprint), started=now(),
                        jobs=jobs, planned=len(order), finished=len(done), abandoned=len(pending),
                        cpus=os.cpu_count(), load=list(os.getloadavg()), wall_limit=wall_limit))
        say(f"{design['stage']} '{design['name']}': {len(order)} matches planned, {len(done)} already in the log, "
            f"{len(waiting)} to play now with {jobs} job(s)")
        stop, abort, lock = threading.Event(), threading.Event(), threading.Lock()
        tasks = queue.Queue()
        for key in waiting:
            tasks.put(key)
        played = Counter()

        def one(key):
            seed, opponent, seat, label = key
            attempt = attempts[key] + 1
            folder = work / "matches" / f"{seed}-{opponent}-{seat}-{label}-a{attempt}"
            keep = Path(live_dir) / f"{seed}-{opponent}-{seat}-{label}.live.ndjson.gz" if live_dir else None
            spec = dict(stage=design["stage"], seed=seed, opponent=opponent, seat=seat, label=label,
                        policy=design["policies"][label], hands=design["hands"], cache=str(cache),
                        books=str(books), kernel=str(work / "kernel" / "equity.so"),
                        kernel_sha256=fingerprint["kernel"]["sha256"], result=str(folder / "result.json"),
                        live_keep=str(keep) if keep else None)
            log.append(dict(type="attempt", key=list(key), attempt=attempt, started=now()))
            begun, load, clock = now(), os.getloadavg()[0], time.monotonic()
            try:
                result, note, _ = spawn(command, spec, folder, wall_limit, abort)
                if note == "aborted":
                    return None             # no row: the attempt stays open and is abandoned on restart
                if result is not None and (result.get("type") != "match" or result.get("status") not in
                                           ("ok", "failed") or (result.get("seed"), result.get("opponent"),
                                                                result.get("seat"), result.get("mode")) != key):
                    result, note = None, "the match process answered with another match or an unreadable row"
                if result is None:
                    kept = work / "failed" / folder.name
                    shutil.rmtree(kept, ignore_errors=True)
                    kept.parent.mkdir(exist_ok=True)
                    shutil.move(str(folder), str(kept))
                else:
                    shutil.rmtree(folder, ignore_errors=True)
            except Exception as error:      # the runner's own fault still leaves the match its row
                result, note = None, f"the runner failed around the match: {type(error).__name__}: {error}"
            if result is None:
                result = failure_row(design, key, attempt, note)
            result.update(attempt=attempt, started=begun, ended=now(), wall=round(time.monotonic() - clock, 3),
                          load=[round(load, 2), round(os.getloadavg()[0], 2)])
            log.append(result)
            return result

        def worker():
            while not stop.is_set():
                try:
                    key = tasks.get_nowait()
                except queue.Empty:
                    return
                row = one(key)
                if row is None:
                    return
                with lock:
                    done[key] = row
                    played["matches"] += 1
                    played["failed"] += row["status"] != "ok"
                    count = len(done)
                failed = "; ".join(f"{f['by']} {f['kind']}" for f in row.get("failure", []))
                say(f"[{count}/{len(order)}] seed {key[0]} vs {key[1]} seat {key[2]} {key[3]}: "
                    f"chips {row.get('chips')}, clock {row.get('seconds')}, wall {row['wall']:.1f} s"
                    + (f"  FAILED: {failed}" if failed else ""))

        def interrupt(number, frame):
            if stop.is_set():
                abort.set()
                say("second signal: ending the matches in flight; they will be played again")
            else:
                stop.set()
                say("signal: finishing the matches in flight, starting no more (signal again to end them)")

        previous = {}
        if threading.current_thread() is threading.main_thread():
            previous = {s: signal.signal(s, interrupt) for s in (signal.SIGINT, signal.SIGTERM)}
        threads = [threading.Thread(target=worker) for _ in range(max(1, jobs))]
        began = time.monotonic()
        try:
            for thread in threads:
                thread.start()
            while any(thread.is_alive() for thread in threads):
                time.sleep(0.2)
        finally:
            for number, handler in previous.items():
                signal.signal(number, handler)
        remaining = len(order) - len(done)
        agreed, apart = cells(design, done)
        failed = sum(row.get("status") != "ok" for row in done.values())
        summary = dict(planned=len(order), finished=len(done), remaining=remaining, failed_rows=failed,
                       played=played["matches"], failed_now=played["failed"], interrupted=stop.is_set(),
                       cells_on_one_digest=agreed, cells_apart=apart[:20], seconds=round(time.monotonic() - began, 1))
        if not abort.is_set():
            log.append(dict(type="session_end", ended=now(), **summary))
        say(f"session over: {len(done)} of {len(order)} matches have a row, {failed} of them failures, "
            f"{remaining} remain; {agreed} finished cells verified on one deal digest, {len(apart)} not")
        return summary
    finally:
        log.close()


# ---- One match (runs in the match process) -----------------------------------------------

class Table:
    """What one match's two auditors share: the failures, the hand number, the last action."""

    def __init__(self):
        self.failures, self.hand, self.last = [], None, None

    def fail(self, by, kind, detail):
        for item in self.failures:
            if (item["by"], item["kind"]) == (by, kind):
                item["count"] += kind != "crash"     # a crash is one event however often it shows
                return item
        item = dict(by=by, kind=kind, detail=clean(detail), hand=self.hand, count=1)
        self.failures.append(item)
        return item

    def has(self, by, kind=None):
        return any(item["by"] == by and kind in (None, item["kind"]) for item in self.failures)


def auditor(engine, table):
    """The engine's Player with every answer checked and nothing raised for what a bot does."""

    class Auditor(engine.Player):
        side = index = process = exit = None
        slowest = used = 0.0
        queries = forfeits = 0

        def inspect(self, state, message, terminal):
            """Hidden-state check on the clauses about to be sent to this seat."""
            folded = False
            if terminal:
                prior = state.previous_state
                shown = set(map(str, prior.hands[self.index])) | set(map(str, prior.board))
                folded = isinstance(table.last, engine.FoldAction)
                if not folded:
                    shown |= set(map(str, prior.hands[1 - self.index]))
            else:
                shown = set(map(str, state.hands[self.index])) | set(map(str, state.board))
            for clause in message[1:]:
                letter = clause[:1]
                if not letter or letter not in WIRE:
                    table.fail("harness", "harness_error", f"unknown clause {clause!r} for {self.name}")
                elif letter in "HBO":
                    cards = set(filter(None, clause[1:].split(",")))
                    if (letter == "O" and (not terminal or folded)) or not cards <= shown:
                        table.fail(self.side, "hidden_state", f"clause {letter} of a message to {self.name} "
                                   f"held cards that seat may not see")

        def query(self, state, message, log):
            terminal = not isinstance(state, engine.RoundState)
            asked = self.socketfile is not None and self.game_clock > 0.
            if asked:
                self.inspect(state, message, terminal)
            count, before = len(log), self.game_clock
            self.socketfile.raw = None
            started = time.perf_counter()
            try:
                result = super().query(state, message, log)
            except Exception as error:
                raw = self.socketfile.raw
                if terminal and raw is not None and raw.strip() != "K":
                    # A wrong acknowledgement makes the pinned engine raise. Its default is a check.
                    table.fail(self.side, "illegal_action", f"answered {raw.strip()!r} to the end of a hand "
                               f"and the engine raised {type(error).__name__}")
                    return engine.CheckAction()
                raise
            elapsed = time.perf_counter() - started
            if not asked:
                self.forfeits += 1          # the engine acted for a bot it no longer asks
            else:
                self.queries += 1
                self.used += elapsed
                self.slowest = max(self.slowest, elapsed)
                raw, new = self.socketfile.raw, log[count:]
                code = next(c for c, kind in engine.DECODE.items() if type(result) is kind)
                expected = code + (str(result[0]) if result else "")
                if self.game_clock <= 0:
                    if any(line.endswith(" disconnected") for line in new):
                        table.fail(self.side, "crash", "the engine could not reach the bot (disconnected)")
                    elif before - elapsed <= 0:
                        table.fail(self.side, "timeout", f"the {engine.STARTING_GAME_CLOCK:g} s game clock ran out")
                    else:
                        table.fail(self.side, "timeout", f"no answer within the engine's "
                                   f"{engine.CONNECT_TIMEOUT:g} s socket limit ({before:.3f} s of clock were left)")
                elif raw == "":
                    table.fail(self.side, "crash", "the bot closed its connection")
                elif new or raw is None or raw.strip() != expected:
                    table.fail(self.side, "illegal_action", f"answered {str(raw).strip()!r}; the engine played "
                               f"{expected!r}" + (f" and logged: {' / '.join(new)}" if new else " without a word"))
            if not terminal:
                if asked:
                    self.actions[code] += 1
                table.last = result
            return result

    return Auditor


def last_lines(path, count=2):
    try:
        lines = Path(path).read_text(errors="replace").strip().splitlines()
    except OSError:
        return ""
    return " | ".join(lines[-count:])


@contextmanager
def launch(engine, match, table, root, name, side, command, env):
    """Start one bot process on a socket pair and yield its auditor."""
    participant = auditor(engine, table)(name, str(root))
    participant.side, participant.actions = side, Counter()
    host, guest = socket.socketpair()
    with host, guest:
        # The pinned engine gives a bot's socket CONNECT_TIMEOUT per answer (Player.run).
        host.settimeout(engine.CONNECT_TIMEOUT)
        fd = guest.fileno()
        errors = root / f"{name}.stderr"
        with open(errors, "wb") as sink:
            process = subprocess.Popen(command(fd), cwd=root, pass_fds=(fd,), stdout=subprocess.DEVNULL,
                                       stderr=sink, env=env)
        guest.close()
        participant.process = process
        try:
            io = host.makefile("rw")
            participant.socketfile = match.RecordedIO(io)
            try:
                yield participant
            finally:
                try:
                    io.write("Q\n")
                    io.flush()
                    io.close()
                except (OSError, ValueError):
                    pass
                try:
                    participant.exit = process.wait(timeout=EXIT_GRACE)
                except subprocess.TimeoutExpired:
                    participant.exit = None
                if participant.exit is None and not table.has(side, "timeout"):
                    table.fail(side, "crash", f"the bot did not exit within {EXIT_GRACE} s of the end of the match")
                elif participant.exit:
                    item = table.fail(side, "crash", "the bot process failed")
                    item["detail"] = clean(f"{item['detail']}; exit status {participant.exit}; "
                                           f"stderr: {last_lines(errors)}")
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()


def dry_deals(engine, match, pkrbot, seed, hands):
    """The digest a match of this seed must produce, from the deck stream alone."""
    original = pkrbot.Deck
    match.seed_decks(match.seed_for(seed, "deals"))
    try:
        digest = hashlib.sha256()
        for _ in range(hands):
            deck = pkrbot.Deck()
            deck.shuffle()
            digest.update("|".join("dealt " + engine.PCARDS(deck.deal(3)) for _ in (0, 1)).encode())
        return digest.hexdigest()
    finally:
        pkrbot.Deck = original


def live_record(summary):
    """The per-match proof kept from the bot's audit-log summary."""
    streets = summary.get("streets") or {}

    def total(name):
        return sum(tally.get(name, 0) for tally in streets.values())

    return dict(policies=[{k: p.get(k) for k in ("name", "file", "sha256", "feature_mode", "pinned")}
                          for p in summary.get("policies") or []],
                hands=summary.get("hands"), decisions=total("decisions"), lookups=total("lookups"),
                proposals=total("proposals"), switches=total("switches"),
                outcomes={name: total(name) for name in OUTCOMES if total(name)},
                streets={s: {k: tally.get(k, 0) for k in ("decisions", "lookups", "proposals", "switches")}
                         for s, tally in streets.items()})


def prove(policy, live, table, strategy=None):
    """Record a failure unless the bot loaded exactly the planned books, consulted them and
    played with the strategy switches its entry sets.

    A policy without a planned book may load only books shipped with the code (mode
    ensemble loads engine23/calibrated.bin), and must consult what it loads.
    """
    if live is not None and not paired.played_as(dict(strategy=strategy), policy):
        table.fail("riffle", "policy_inactive", f"the bot played with the strategy switches {strategy}; "
                   f"its entry sets {paired.strategy_of(policy)}")
    wanted = sorted(book["sha256"] for book in policy["books"].values())
    modes = sorted(book["feature_mode"] for book in policy["books"].values())
    if live is None:
        if not table.has("riffle"):
            table.fail("harness", "harness_error", "the bot left no live-policy record")
        return
    loaded = sorted(str(p.get("sha256")) for p in live["policies"])
    if not wanted:
        shipped = shipped_books() if loaded else {}
        strange = sorted(str(p.get("sha256")) for p in live["policies"] if shipped.get(p.get("file")) != p.get("sha256"))
        if strange:
            table.fail("harness", "harness_error", f"a policy without planned books loaded {', '.join(strange)}, "
                       "which the code does not ship")
        elif loaded and not live["lookups"]:
            table.fail("riffle", "policy_inactive", "the shipped book was loaded and never consulted: zero table lookups")
    elif loaded != wanted or sorted(p.get("feature_mode") for p in live["policies"]) != modes:
        table.fail("riffle", "policy_inactive", f"the bot loaded {', '.join(loaded) or 'no book'}; the plan "
                   f"names {', '.join(wanted)} in feature mode {modes}")
    elif not live["lookups"]:
        table.fail("riffle", "policy_inactive", "the planned book was loaded and never consulted: zero table lookups")


def policy_env(spec, live_log):
    env = scrubbed()
    env.update(spec["policy"]["env"])
    for variable, book in spec["policy"]["books"].items():
        env[variable] = str(Path(spec["books"]) / book["file"])
        env[variable + "_SHA256"] = book["sha256"]
    env["RIFFLE_LIVE_LOG"] = str(live_log)
    return env


def run_match(engine, match, pkrbot, root, spec, commands=None, environments=None):
    """One match under the pinned engine's own rules. Returns its row; never raises for a bot's doing.

    `commands` and `environments` replace the two bots' command lines (functions of the
    socket fd) and environments, Riffle first. Tests use them to put a faulty bot in a seat.
    """
    seed, opponent, seat, hands, policy = (spec[k] for k in ("seed", "opponent", "seat", "hands", "policy"))
    table = Table()

    def worker(*rest):      # match.py's own bot process: worker <root> <fd> <index> <mode> <seed>
        return lambda fd: [sys.executable, str(HERE / "match.py"), "worker", str(root), str(fd), *rest]

    commands = commands or (None, None)
    environments = environments or (None, None)
    riffle = (commands[0] or worker("riffle", policy["mode"], str(match.seed_for(seed, "hero"))),
              environments[0] or policy_env(spec, root / "live.ndjson"))
    scripted = local.is_local(opponent)
    if scripted:    # a development opponent: its own process, the pinned skeleton's runner
        theirs = lambda fd: [sys.executable, str(HERE / "dev24" / "opponents.py"), "worker", str(root), str(fd),
                             opponent, str(match.seed_for(seed, "opponent"))]      # noqa: E731
    else:
        theirs = worker(opponent, "-", str(match.seed_for(seed, "opponent")))
    guest = (commands[1] or theirs, environments[1] or scrubbed())
    expected = dry_deals(engine, match, pkrbot, seed, hands)
    digest, played, us, them = hashlib.sha256(), 0, None, None
    original = pkrbot.Deck
    match.seed_decks(match.seed_for(seed, "deals"))
    try:
        game = engine.Game()
        with launch(engine, match, table, root, "A", "riffle", *riffle) as us, \
                launch(engine, match, table, root, "B", "opponent", *guest) as them:
            players = [us, them] if not seat else [them, us]
            for hand in range(hands):
                table.hand, table.last = hand, None
                game.log.clear()
                for index, player in enumerate(players):
                    player.index = index
                game.run_round(players)
                # The official deal records with the names stripped, as match.py digests them.
                digest.update("|".join(line[2:] for line in game.log[2:4]).encode())
                played += 1
                if us.bankroll + them.bankroll:
                    table.fail("harness", "harness_error", f"the hand was not zero-sum: {us.bankroll} and "
                               f"{them.bankroll}")
                    break
                players.reverse()
        table.hand = None
    except Exception as error:
        table.fail("harness", "harness_error", f"{type(error).__name__}: {error}")
    finally:
        pkrbot.Deck = original
    complete = played == hands and not table.has("harness")
    deals = digest.hexdigest()
    if played == hands and deals != expected:
        table.fail("harness", "harness_error", "the deals differ from the seed's expected digest")
        complete = False
    metrics = live = strategy = None
    try:
        metrics = json.loads((root / "metrics.json").read_text())
        summary, strategy = metrics.pop("live", None), metrics.pop("strategy", None)
        live = live_record(summary) if isinstance(summary, dict) else None
    except (OSError, ValueError):
        pass
    prove(policy, live, table, strategy)
    row = dict(type="match", stage=spec["stage"], opponent=opponent, mode=spec["label"], riffle_mode=policy["mode"],
               seed=seed, seat=seat, chips=us.bankroll if us and complete else None, hands=played, deals=deals,
               deals_expected=expected, status="failed" if table.failures else "ok")
    if scripted:
        row["opponent_digest"] = local.digest(opponent)
    if strategy is not None:
        row["strategy"] = strategy
    if us and them:
        clock = engine.STARTING_GAME_CLOCK
        # The engine's own charge. It zeroes the clock on a timeout and on a disconnect alike,
        # so for a zeroed clock the time actually spent waiting on the bot is given instead.
        row.update(actions=[dict(p.actions) for p in (us, them)],
                   seconds=[round(clock - p.game_clock if p.game_clock > 0 else min(p.used, clock), 4)
                            for p in (us, them)],
                   slowest=[round(p.slowest, 4) for p in (us, them)], queries=[p.queries for p in (us, them)],
                   forfeits=[p.forfeits for p in (us, them)], exits=[p.exit for p in (us, them)])
    if metrics is not None:
        row["metrics"] = metrics
    if live is not None:
        row["live"] = live
    if table.failures:
        row["failure"] = table.failures
    return row


def play_one(path, watch=True):
    """The match process: stage the pinned files, play one match, write its row."""
    spec = json.loads(Path(path).read_text())
    if watch:
        def gone():
            try:
                while os.read(0, 4096):     # ends when the runner closes the pipe or dies
                    pass
            except OSError:
                pass
            os.killpg(os.getpgrp(), signal.SIGKILL)
        threading.Thread(target=gone, daemon=True).start()
    import pkrbot
    import match
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        pinned = [] if local.is_local(spec["opponent"]) else [spec["opponent"]]
        prepare(Path(spec["cache"]), pinned, stage=root)                # verifies the pins again
        shutil.copyfile(spec["kernel"], root / "equity.so")
        if sha256_file(root / "equity.so") != spec["kernel_sha256"]:
            raise RuntimeError("the kernel is not the one this run recorded")
        (root / "measure").touch()          # match.py's worker then leaves its counters in metrics.json
        sys.path.insert(0, str(root / "0"))
        import engine
        row = run_match(engine, match, pkrbot, root, spec)
        live_log = root / "live.ndjson"
        if spec.get("live_keep") and live_log.exists():
            keep = Path(spec["live_keep"])
            keep.parent.mkdir(parents=True, exist_ok=True)
            data = live_log.read_bytes()
            with gzip.open(keep, "wb") as file:
                file.write(data)
            row["live_log_sha256"] = hashlib.sha256(data).hexdigest()
    result = Path(spec["result"])
    partial = result.with_suffix(".tmp")
    partial.write_text(json.dumps(row))
    os.replace(partial, result)
    return 0


# ---- Commands ----------------------------------------------------------------------------

def status(design, rows):
    """Counts of a log against its design, as text."""
    order = keys(design)
    matches = {(r.get("seed"), r.get("opponent"), r.get("seat"), r.get("mode")): r
               for r in rows if r.get("type") == "match"}
    kinds = Counter(f"{f['by']} {f['kind']}" for r in matches.values() for f in r.get("failure", []))
    walls = [r["wall"] for r in matches.values() if isinstance(r.get("wall"), (int, float))]
    agreed, apart = cells(design, matches)
    lines = [f"{len(order)} planned, {len(matches)} with a row, {len(order) - len(matches)} remaining",
             f"{sum(r.get('status') == 'ok' for r in matches.values())} clean, "
             f"{sum(r.get('status') != 'ok' for r in matches.values())} failure rows"
             + (": " + ", ".join(f"{n} {k}" for k, n in sorted(kinds.items())) if kinds else ""),
             f"{sum(r.get('type') == 'session' for r in rows)} sessions, "
             f"{sum(r.get('type') == 'abandoned' for r in rows)} abandoned attempts",
             f"{agreed} seed x opponent x seat cells on one deal digest, {len(apart)} apart"]
    if walls:
        mean = sum(walls) / len(walls)
        lines.append(f"wall time per match: mean {mean:.1f} s, longest {max(walls):.1f} s; "
                     f"about {mean * (len(order) - len(matches)) / 3600:.2f} h of single-job time remain")
    return "\n".join(lines)


def pairs(items, what):
    out = {}
    for item in items or []:
        name, sep, value = item.partition("=")
        if not sep or not name or not value or name in out:
            raise ValueError(f"{what} takes NAME=VALUE once per name, not {item!r}")
        out[name] = value
    return out


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv[:1] == ["play-one"]:
        return play_one(argv[1], watch="--no-watch" not in argv)
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)

    make = commands.add_parser("new-plan", help="write a plan and print its SHA-256")
    make.add_argument("out", type=Path)
    make.add_argument("--name", required=True)
    make.add_argument("--generator-seed", type=int, required=True)
    make.add_argument("--candidate", required=True, metavar="MODE", help="the candidate's Riffle mode")
    make.add_argument("--label", help="the candidate's name in the log; default: its mode")
    make.add_argument("--book", action="append", metavar="VARIABLE=FILE",
                      help="a book the candidate loads, e.g. RIFFLE_CANDIDATE=books/q0.h4.bin")
    make.add_argument("--env", action="append", metavar="NAME=VALUE", help="another variable of the candidate")
    make.add_argument("--lead-protection", choices=("on", "off"), default="on",
                      help="the candidate's RIFFLE_LEAD_PROTECTION switch, written into its entry; default on")
    make.add_argument("--bootstrap-seed", type=int, required=True)
    make.add_argument("--seeds", type=int, default=seed_lists.CONFIRMATION)
    make.add_argument("--hands", type=int, default=paired.HANDS)
    make.add_argument("--stage", default="confirmation")
    make.add_argument("--opponents", nargs="+", default=["4", "5"])
    make.add_argument("--note")
    make.add_argument("--unfrozen-code", action="store_true",
                      help="leave the code revision out; such a plan can never support a pass")

    for name in ("verify", "run", "status"):
        sub = commands.add_parser(name)
        sub.add_argument("--plan", type=Path, required=True)
        sub.add_argument("--plan-sha256", required=True, metavar="HEX")
        if name != "verify":
            sub.add_argument("--log", type=Path, required=True)
        if name != "status":
            sub.add_argument("cache", type=Path, help="the verified MIT cache (sources.py)")
            sub.add_argument("--books", type=Path, required=True, help="directory holding the plan's books")
            sub.add_argument("--work", type=Path, required=True, help="scratch: kernel build and per-match folders")
            sub.add_argument("--allow-dirty", action="store_true",
                             help="play from an uncommitted tree; the log can then never pass")
        if name == "run":
            sub.add_argument("--jobs", type=int, default=1, help="matches in flight; each is its own process")
            sub.add_argument("--limit", type=int, help="play at most this many matches now")
            sub.add_argument("--live-dir", type=Path, help="keep each match's raw audit log here, gzipped")
    args = parser.parse_args(argv)

    if args.command == "new-plan":
        try:
            code = None
            if not args.unfrozen_code:
                code = code_identity()
                if code.pop("dirty") is not False:
                    parser.error("the checkout is not a clean git revision; commit first or pass --unfrozen-code")
            digest = new_plan(args.out, args.name, args.generator_seed, args.candidate, args.bootstrap_seed,
                              books=pairs(args.book, "--book"), env=pairs(args.env, "--env"), label=args.label,
                              count=args.seeds, hands=args.hands, stage=args.stage, opponents=args.opponents,
                              note=args.note, code=code, lead_protection=args.lead_protection == "on")
        except (ValueError, OSError) as error:
            parser.error(str(error))
        print(f"{digest}  {args.out.name}")
        print("Record this SHA-256 in the campaign record before any match is played.", file=sys.stderr)
        return 0

    try:
        plan = paired.load_plan(args.plan, args.plan_sha256)
        if plan["schema"] != paired.CONFIRM_SCHEMA:
            raise ValueError(f"the runner needs a {paired.CONFIRM_SCHEMA} plan")
    except (ValueError, OSError) as error:
        parser.error(str(error))
    design = design_of(plan)
    departures = paired.conformance(plan)
    for line in departures:
        print(f"note: this plan cannot support a pass: {line}", file=sys.stderr)
    try:
        if args.command == "status":
            print(status(design, read_rows(args.log, tolerant=True)))
            return 0
        fingerprint = verify(design, args.cache, args.books, args.allow_dirty)
        if args.command == "verify":
            modes = [design["policies"][label]["mode"] for label in design["labels"]]
            fingerprint["kernel"] = build_kernel(args.work / "kernel", modes)
            print(json.dumps(fingerprint, indent=1))
            print("verified: pins, pkrbot, books, code and engine constants agree with the plan", file=sys.stderr)
            return 0
        summary = run(design, fingerprint, args.log, args.work, args.cache, args.books, args.jobs, args.limit,
                      args.live_dir, say=lambda text: print(text, file=sys.stderr, flush=True))
    except Refusal as refusal:
        print(f"REFUSED: {refusal}", file=sys.stderr)
        return 3
    return 0 if not summary["remaining"] else 4


if __name__ == "__main__":
    sys.exit(main())
