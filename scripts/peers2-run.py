#!/usr/bin/env python3
"""Riffle against postflop-solver and TexasSolver on identical trees. Linux only.

    python3 scripts/peers2-run.py audit  TREES.json --prep DIR --out DIR ENGINES
    python3 scripts/peers2-run.py run    TREES.json --prep DIR --out DIR ENGINES [--repeats 5] [--protocols fixed,timed]
    python3 scripts/peers2-run.py ladder TREES.json --prep DIR --out DIR ENGINES [--max-updates 2048]
    python3 scripts/peers2-run.py values TREES.json --out DIR

    ENGINES: --riffle-root SOURCE --candidate-bin BINARY
             [--pfs-bin ADAPTER --pfs-commit ID] [--texas-bin DRIVER --texas-commit ID --texas-resources DIR]
    Common:  [--ids A,B] [--measure-panel]

See research/solver/peers2.md. DIR/prep/ID.json comes from scripts/peers2-tree.mjs.
Every tree is run with four workers, 32 flop or 48 turn updates for fixed work
and a 3 s flop or 1 s turn clock, whatever protocol the tree file names.

audit   Before any measurement. Each peer builds the tree and lists every
        decision and every end of it; the listing and both ranges must equal
        Riffle's, line for line and hand for hand. Then one comparison that
        needs no convergence: with both seats playing every action equally
        often, each seat's value and each seat's best-response value must agree
        with Riffle's within 0.002 chips. A tree that fails is not measured for
        that peer. TexasSolver's suit isomorphism is kept for a tree only if
        that comparison holds with it on and its report after four updates
        is the same with it on and off. Rows go to DIR/audit.ndjson.
run     Fixed work and equal time, repeats with the order of the solvers
        rotated, one fresh process per observation, one row per observation in
        DIR/raw.ndjson in the layout of scripts/panel60-run.mjs. Crashes,
        timeouts and kills are rows too. Rerun to resume.
ladder  Fixed-work runs at doubling update counts from 8 until a solver's own
        report is at or below 0.1% of the pot. DIR/ladder.ndjson.
values  From the ladder: at each solver's best rung, do the root values of
        both seats agree between solvers within the sum of the two
        exploitabilities, and do their brackets of the game value overlap?
        DIR/values.json.

Clocks follow panel60: the clock starts before the tree is built and stops
when the last update ends (setup + training); scoring is outside it.
Riffle stops on its own clock. postflop-solver is stepped by its adapter,
which uses the panel's `within` rule plus a hold at that solver's averaging
resets (see the adapter). TexasSolver cannot stop on a clock: before every timed
observation its update count is re-sized, in unmeasured solves, to fill 95% of
the budget, and the clock the measured run really took is recorded.
"""
import argparse
import datetime
import importlib.util
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
WORKERS = 4
ORDERS = [[0, 1, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0], [1, 0, 2], [0, 2, 1]]
PEERS = ["postflop-solver", "texassolver"]
TOLERANCE = 0.002  # chips, for the uniform-play comparison
DRIFT_UPDATES = 4  # TexasSolver: updates after which its report must not depend on its isomorphism setting
HOLD = 1.25        # postflop-solver: see the adapter
CALIBRATE = 0.95   # TexasSolver: share of the budget its calibrated update count aims at
TARGET = 0.001     # ladder: 0.1% of the pot


def borrow(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / "scripts" / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


panel = borrow("panel60-open")  # riffle(), digest(), cpu(): the Riffle side exactly as the panel runs it


def protocol_of(tree):
    flop = len(tree["config"]["board"].split()) == 3
    return {"threads": WORKERS, "iterations": 32 if flop else 48, "budgetMs": 3000 if flop else 1000}


def load(path, ids, measure_panel):
    data = json.loads(Path(path).read_text())
    assert data["format"] == 1
    if data.get("purpose") != "development" and not measure_panel:
        sys.exit("This is not a development file. Pass --measure-panel to run solvers on it.")
    trees = [dict(t, **protocol_of(t)) for t in data["panel"] + data.get("reserve", []) if not ids or t["id"] in ids]
    assert trees, "no trees selected"
    return data, trees


def request_text(prep, *, iterations=0, budget=0, want_tree=False, hold=0, export="-", states=(), tree_file="-"):
    out = [prep["board"], " ".join(map(str, [prep["pot"], prep["stack"], iterations, budget, WORKERS, 0, int(want_tree), hold])),
           export, prep["oop"], prep["ip"], tree_file]
    for seat in prep["hands"]:
        out.append(str(len(seat)))
        out += [f"{name} {weight}" for name, weight in seat]
    out.append(str(len(prep["lines"])))
    out += [",".join(line) for line in prep["lines"]]
    out.append(str(len(states)))
    out += [",".join(path) for path in states]
    return "\n".join(out) + "\n"


def adapter(command, text, limit, env=None):
    """One peer solve in a fresh process. The adapter prints one line starting with `PEERS2 `. Never raises."""
    start = time.monotonic_ns()
    took = lambda: (time.monotonic_ns() - start) / 1e6
    try:
        child = subprocess.run(command, input=text, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=limit,
                               env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LC_ALL": "C", **(env or {})})
    except subprocess.TimeoutExpired:
        return {"status": "timeout", "endToEndMs": took()}
    end = took()
    line = next((x for x in reversed(child.stdout.splitlines()) if x.startswith("PEERS2 ")), None)
    if child.returncode or line is None:
        memory = child.returncode in (-9, 137) or any(x in child.stderr for x in ("bad_alloc", "memory allocation", "Cannot allocate", "out of memory"))
        text = " | ".join(x for x in child.stderr.splitlines() if x.strip())[-400:]
        return {"status": "oom" if memory else "crash", "endToEndMs": end, "error": text or f"exit {child.returncode}"}
    try:
        return {"status": "ok", "endToEndMs": end, **json.loads(line[7:]), "log": child.stdout}
    except ValueError:
        return {"status": "crash", "endToEndMs": end, "error": "unreadable output"}


class Engines:
    def __init__(self, args):
        self.args = args
        self.names = ["candidate"] + [n for n in PEERS if self.binary(n)]
        self.hashes = {"candidate": panel.digest(args.candidate_bin)}
        if self.binary("postflop-solver"):
            self.hashes["postflop-solver"] = f"postflop-solver@{args.pfs_commit} adapter {panel.digest(args.pfs_bin)}"
        if self.binary("texassolver"):
            self.hashes["texassolver"] = f"TexasSolver@{args.texas_commit} driver {panel.digest(args.texas_bin)}"
        self.calibrated = {}
        self.isomorphism = {}
        path = args.out / "calibration.ndjson"
        for line in path.read_text().splitlines() if path.exists() else []:
            row = json.loads(line)
            self.calibrated[row["tree"]] = row

    def binary(self, name):
        return {"postflop-solver": self.args.pfs_bin, "texassolver": self.args.texas_bin}.get(name)

    def prep(self, tree):
        prep = json.loads((self.args.prep / "prep" / (tree["id"] + ".json")).read_text())
        assert prep["board"] == " ".join(tree["config"]["board"].split()) and prep["pot"] == tree["config"]["pot"] and prep["stack"] == tree["config"]["stack"]
        assert (prep["oop"], prep["ip"]) == (tree["config"]["oop"], tree["config"]["ip"])
        return prep

    def riffle(self, tree, iterations, budget, limit, **extra):
        return panel.riffle({"engine": "riffle", "root": str(self.args.riffle_root.resolve()), "binary": str(self.args.candidate_bin.resolve()),
                             "config": tree["config"], "iterations": iterations, "budgetMs": budget, "threads": WORKERS, **extra}, limit)

    def peer(self, name, tree, iterations, budget, limit, isomorphism=None, **extra):
        prep = self.prep(tree)
        if name == "postflop-solver":
            text = request_text(prep, iterations=iterations, budget=budget, hold=HOLD if budget else 0, **extra)
            return adapter([str(self.args.pfs_bin.resolve())], text, limit)
        tree_file = self.args.prep / "prep" / (tree["id"] + ".texas.json")
        text = request_text(prep, iterations=iterations, budget=0, tree_file=str(tree_file.resolve()), **extra)
        if isomorphism is None:  # as the audit accepted this tree
            isomorphism = self.isomorphism.get(tree["id"], True)
        command = [str(self.args.texas_bin.resolve()), str(self.args.texas_resources.resolve())]
        command += ([] if isomorphism else ["no-isomorphism"]) + (["plain"] if self.args.texas_plain else [])
        return adapter(command, text, limit, {"OMP_NUM_THREADS": str(WORKERS)})

    def solve(self, name, tree, protocol, limit):
        """One measured observation. `protocol` is fixed, timed or an update count (ladder)."""
        timed = protocol == "timed"
        iterations = protocol if isinstance(protocol, int) else tree["iterations"]
        if name == "candidate":
            return self.riffle(tree, iterations, tree["budgetMs"] if timed else 0, limit)
        if name == "texassolver" and timed:
            iterations = self.calibrated[tree["id"]]["iterations"]
        result = self.peer(name, tree, iterations, tree["budgetMs"] if timed else 0, limit)
        if name == "texassolver" and timed and result["status"] == "ok":
            result["stop"] = f"calibrated count {iterations}"
        return result

    def calibrate(self, tree, log, repeat):
        """TexasSolver's update count for one timed observation.

        It cannot stop on a clock, so it is given the count that fills 95% of the budget at its own pace on this
        tree. Before every measured timed run it is solved unmeasured at the current count, and the count is
        re-sized from the pace of that solve, until a solve ends between 90% and 100% of the budget: up to four
        solves the first time a tree is met, up to two before later repeats, so that the count follows the
        machine's speed at that moment. The measured run uses the count and records the clock it really took.
        """
        known = self.calibrated.get(tree["id"])
        budget, count, steps = tree["budgetMs"], known["iterations"] if known else tree["iterations"], []
        for _ in range(2 if known else 4):
            r = self.peer("texassolver", tree, count, 0, 600)
            if r["status"] != "ok":
                steps.append({"iterations": count, "status": r["status"]})
                break
            pace = (r["clock"] - r["setup"]) / r["iterations"]
            steps.append({"iterations": count, "setupMs": r["setup"], "clockMs": r["clock"], "msPerUpdate": pace})
            if 0.90 * budget <= r["clock"] <= budget:
                break
            count = max(2, int((CALIBRATE * budget - r["setup"]) / pace))
        row = {"kind": "calibration", "tree": tree["id"], "engine": "texassolver", "repeat": repeat, "budgetMs": budget, "share": CALIBRATE,
               "iterations": count, "steps": steps, "at": now()}
        self.calibrated[tree["id"]] = row
        print(json.dumps(row), file=log, flush=True)


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def finish(tree, protocol, result):
    if result["status"] != "ok":
        return {k: result[k] for k in ("status", "endToEndMs", "error") if k in result}
    own = {"ev": result.get("ev"), "floorEV": result["floorEV"], "exploitability": result["exploitability"]}
    return {"status": "ok", "iterations": result["iterations"], "setupMs": result["setup"], "clockMs": result["clock"],
            "elapsedMs": result["elapsed"], "endToEndMs": result["endToEndMs"], "peakKiB": result["peakKiB"],
            "overrun": result["clock"] / tree["budgetMs"] - 1 if protocol == "timed" else None,
            "workers": result.get("threads", WORKERS), **({"stop": result["stop"]} if "stop" in result else {}),
            **({"loadMs": result["load"]} if "load" in result else {}), "self": own}


def host():
    quota = Path("/sys/fs/cgroup/cpu.max")
    return {"cpu": panel.cpu(), "cpus": sorted(os.sched_getaffinity(0)), "cpuQuota": quota.read_text().strip() if quota.exists() else None,
            "platform": "linux", "arch": platform.machine()}


def passed(out, engines):
    """(tree, engine) pairs the audit accepted, and for TexasSolver the setting it accepted them at."""
    ok = set()
    path = out / "audit.ndjson"
    for line in path.read_text().splitlines() if path.exists() else []:
        row = json.loads(line)
        if row["audit"] == "ok" and row.get("binarySha256") == engines.hashes.get(row["engine"]):
            ok.add((row["id"], row["engine"]))
            if row["engine"] == "texassolver":
                engines.isomorphism[row["id"]] = row["isomorphism"]
    return ok


def audit(args, data, trees, engines):
    args.out.mkdir(parents=True, exist_ok=True)
    done = passed(args.out, engines)
    failed = 0

    def check(name, tree, prep, reference, **mode):
        # postflop-solver is read after one update, TexasSolver from the report it prints before its first.
        peer = engines.peer(name, tree, 1 if name == "postflop-solver" else 2, 0, 600, want_tree=True, **mode)
        assert peer["status"] == "ok", {k: peer.get(k) for k in ("status", "error")}
        assert peer["tree"] == prep["listing"], first_difference(peer["tree"], prep["listing"])
        mine = [{"".join(sorted((h[:2], h[2:]))): float(w) for h, w in seat} for seat in prep["hands"]]
        theirs = [{"".join(sorted((h[:2], h[2:]))): float(w) for h, w in seat.items()} for seat in peer["ranges"]]
        assert [set(x) for x in mine] == [set(x) for x in theirs], "the ranges hold different hands"
        assert all(abs(a[h] - b[h]) < 1e-6 for a, b in zip(mine, theirs) for h in a), "range weights differ"
        assert [len(x) for x in theirs] == reference["hands"] == tree["shape"]["hands"], "live hands"
        if name == "postflop-solver":
            assert peer["uniform"] is True, "peer is not uniform after one update"
            uniform = {k: peer[k] for k in ("ev", "floorEV")}
        else:
            uniform = {"floorEV": peer["start"]["floorEV"]}
        pairs = [(a, b) for key in uniform for a, b in zip(reference[key], uniform[key])]
        delta = max(abs(a - b) for a, b in pairs)
        fields = dict(listingLines=len(prep["listing"]), decisions=prep["decisions"], ends=prep["ends"], hands=reference["hands"],
                      comparedValues=len(pairs), maxAbsDelta=delta, riffle={k: reference[k] for k in ("ev", "floorEV")},
                      peer=uniform, treeBuiltFrom=peer.get("treeFrom", "wager lines"),
                      **({"isomorphism": peer["isomorphism"], "compensated": peer["compensated"]} if "isomorphism" in peer else {}))
        return delta, fields

    with (args.out / "audit.ndjson").open("a") as log:
        for tree in trees:
            prep = engines.prep(tree)
            paths = [[t for t in row.split("|")[0].split(",") if t] for row in prep["listing"] if re.match(r"[^|]*\|[01]\|", row)]
            reference = None
            for name in engines.names[1:]:
                if (tree["id"], name) in done:
                    continue
                row = {"id": tree["id"], "engine": name, "binarySha256": engines.hashes[name], "at": now()}
                try:
                    if reference is None:
                        # Riffle after one update from the uniform start: every average strategy is still uniform.
                        sample = sample_paths(tree, paths)
                        reference = engines.riffle(dict(tree, config=dict(tree["config"], openingPrior="uniform")), 1, 0, 600, inspect=sample, audit=True)
                        assert reference["status"] == "ok", reference
                        assert reference["uniform"], "Riffle is not uniform after one update"
                        assert reference["decisions"][-len(prep["decisions"]):] == prep["decisions"], "Riffle's decision counts"
                    delta, fields = check(name, tree, prep, reference)
                    if name == "texassolver" and fields["isomorphism"]:
                        # Its suit isomorphism changes its own figures on some boards (research/solver/peers2.md). It is
                        # kept only where it does not: the uniform-play values must match with it on, and after four
                        # updates its report must be the same with it on and off. Otherwise the tree is run without.
                        refused = {"maxAbsDelta": delta, "peer": fields["peer"]}
                        if delta < TOLERANCE:
                            on, off = (engines.peer(name, tree, DRIFT_UPDATES, 0, 600, isomorphism=x) for x in (True, False))
                            assert on["status"] == off["status"] == "ok", "the isomorphism check did not finish"
                            refused["driftChips"] = max(abs(a - b) for a, b in zip(on["floorEV"], off["floorEV"]))
                            refused["updates"] = DRIFT_UPDATES
                        if not delta < TOLERANCE or not refused["driftChips"] < TOLERANCE:
                            delta, fields = check(name, tree, prep, reference, isomorphism=False)
                            fields["withIsomorphism"] = refused
                        else:
                            fields["isomorphismDriftChips"] = refused["driftChips"]
                    assert delta < TOLERANCE, f"uniform play differs by {delta} chips: Riffle {fields['riffle']}, peer {fields['peer']}"
                    row.update(audit="ok", **fields)
                except Exception as error:  # an incompatible tree is a finding, not a reason to stop
                    failed += 1
                    row.update(audit="incompatible", reason=(str(error) or repr(error))[:400])
                print(json.dumps(row), file=log, flush=True)
                print(tree["id"], name, row["audit"], row.get("maxAbsDelta", row.get("reason", "")),
                      "" if row.get("isomorphism", True) else "(isomorphism off)", file=sys.stderr, flush=True)
    return 1 if failed else 0


def sample_paths(tree, paths):
    """Every abstract decision on one runout, for Riffle's uniformity check: the lowest unseen cards are dealt."""
    board = tree["config"]["board"].split()
    cards = [c for c in (r + s for r in "23456" for s in "cdhs") if c not in board]
    out = []
    for path in paths:
        deck = iter(cards)
        out.append([next(deck) if t == "/" else t for t in path])
    return out


def first_difference(a, b):
    for i, (x, y) in enumerate(zip(a, b)):
        if x != y:
            return f"tree differs at line {i}: peer `{x}`, Riffle `{y}`"
    return f"tree has {len(a)} lines, Riffle's has {len(b)}"


def observation(tree, data, engines, name, protocol, result, extra, digest, hostinfo):
    label = protocol if isinstance(protocol, str) else "ladder"
    return {"kind": "observation", "tree": tree["id"], "peer": tree["peer"], "street": tree["street"], "protocol": label, "engine": name,
            "pot": tree["config"]["pot"], "threads": WORKERS, "targetIterations": protocol if label == "ladder" else tree["iterations"],
            "budgetMs": tree["budgetMs"] if label == "timed" else 0, **extra, **finish(tree, label, result),
            "binarySha256": engines.hashes[name], "treesSha256": digest, "purpose": data["purpose"], "host": hostinfo, "at": now()}


def note(row):
    if row["status"] != "ok":
        return row.get("error", "")
    return f"{row['iterations']} updates, clock {row['clockMs']:.0f} ms, own report {100 * row['self']['exploitability'] / row['pot']:.4f}% of pot"


def run(args, data, trees, engines):
    assert len(os.sched_getaffinity(0)) >= WORKERS, "four workers need four CPUs"
    ok = passed(args.out, engines)
    raw = args.out / "raw.ndjson"
    done = set()
    for line in raw.read_text().splitlines() if raw.exists() else []:
        r = json.loads(line)
        done.add((r["tree"], r["protocol"], r["repeat"], r["engine"]))
    digest, hostinfo = panel.digest(args.trees), host()
    protocols = args.protocols.split(",")
    assert protocols and set(protocols) <= {"fixed", "timed"}, "protocols are fixed and timed"
    with (args.out / "calibration.ndjson").open("a") as cal, raw.open("a") as log:
        for repeat in range(1, args.repeats + 1):
            sequence = range(len(trees)) if repeat % 2 else reversed(range(len(trees)))
            for i in sequence:
                tree = trees[i]
                names = [n for n in engines.names if n == "candidate" or (tree["id"], n) in ok]
                for protocol in protocols if (i + repeat) % 2 else protocols[::-1]:
                    rotation = ORDERS[(i + repeat - 1 + (3 if protocol == "timed" else 0)) % 6]
                    order = [engines.names[k] for k in rotation if k < len(engines.names) and engines.names[k] in names]
                    for position, name in enumerate(order):
                        if (tree["id"], protocol, repeat, name) in done:
                            continue
                        if name == "texassolver" and protocol == "timed":
                            engines.calibrate(tree, cal, repeat)
                        result = engines.solve(name, tree, protocol, 120)
                        row = observation(tree, data, engines, name, protocol, result, {"repeat": repeat, "order": order, "position": position}, digest, hostinfo)
                        print(json.dumps(row), file=log, flush=True)
                        print(tree["id"], protocol, "repeat", repeat, name + ":", row["status"], note(row), file=sys.stderr, flush=True)
    return 0


def ladder(args, data, trees, engines):
    ok = passed(args.out, engines)
    path = args.out / "ladder.ndjson"
    done = {}
    for line in path.read_text().splitlines() if path.exists() else []:
        r = json.loads(line)
        done[(r["tree"], r["engine"], r["targetIterations"])] = r
    digest, hostinfo = panel.digest(args.trees), host()
    with path.open("a") as log:
        for tree in trees:
            for name in engines.names:
                if name != "candidate" and (tree["id"], name) not in ok:
                    continue
                updates = 8
                while updates <= args.max_updates:
                    row = done.get((tree["id"], name, updates))
                    if row is None:
                        row = observation(tree, data, engines, name, updates, engines.solve(name, tree, updates, 900), {}, digest, hostinfo)
                        print(json.dumps(row), file=log, flush=True)
                        print(tree["id"], name, updates, "updates:", row["status"], note(row), file=sys.stderr, flush=True)
                    if row["status"] != "ok" or row["self"]["exploitability"] <= TARGET * row["pot"]:
                        break
                    updates *= 2
    return 0


def values(args, data, trees):
    """Root values at each solver's best ladder rung: an equivalence check that shares no code between the solvers.

    A solver's report brackets the value of the game for a seat between what its strategy guarantees that seat
    (floorEV) and the pot less what it guarantees the other seat. The bracket is 2 x exploitability wide, the
    strategy's own value lies inside it, and if two solvers solve the same game the two brackets of a seat must
    overlap. Reported per tree and peer:
      agree     the brackets overlap, and the values of both seats differ by no more than the sum of the two
                exploitabilities (the strategies' own values where the peer prints them, else the guaranteed values);
      loose     the brackets overlap but the values differ by more than that sum; same-game values can differ
                by up to twice the sum, so this is weaker agreement, not disagreement;
      DISAGREE  the brackets do not overlap, or the values differ by more than twice the sum.
    """
    rows = [json.loads(x) for x in (args.out / "ladder.ndjson").read_text().splitlines()]
    best = {}
    for r in rows:
        key = (r["tree"], r["engine"])
        if r["status"] == "ok" and (key not in best or r["self"]["exploitability"] < best[key]["self"]["exploitability"]):
            best[key] = r
    out, bad = [], 0
    for tree in trees:
        mine = best.get((tree["id"], "candidate"))
        for name in PEERS:
            theirs = best.get((tree["id"], name))
            if not mine or not theirs:
                continue
            pot = tree["config"]["pot"]
            a, b = mine["self"], theirs["self"]
            allowed = a["exploitability"] + b["exploitability"]
            brackets = [[(s["floorEV"][p], pot - s["floorEV"][1 - p]) for s in (a, b)] for p in (0, 1)]
            overlap = all(max(x[0] for x in seat) <= min(x[1] for x in seat) + TOLERANCE for seat in brackets)
            compared = "ev" if b.get("ev") else "floorEV"
            gaps = [abs(x - y) for x, y in zip(a[compared], b[compared])]
            verdict = "DISAGREE" if not overlap or max(gaps) > 2 * allowed + TOLERANCE else "agree" if max(gaps) <= allowed + TOLERANCE else "loose"
            bad += verdict == "DISAGREE"
            out.append({"tree": tree["id"], "engine": name, "pot": pot, "verdict": verdict, "compared": "strategy values" if compared == "ev" else "guaranteed values",
                        "gapChips": gaps, "allowedChips": allowed, "bracketsOverlap": overlap,
                        "riffle": {"updates": mine["iterations"], **a}, "peer": {"updates": theirs["iterations"], **b}})
    (args.out / "values.json").write_text(json.dumps(out, indent=1) + "\n")
    for e in out:
        print(f"{e['tree']} {e['engine']}: {e['verdict']}, {e['compared']} differ by {max(e['gapChips']):.5f} chips, sum of exploitabilities {e['allowedChips']:.5f} "
              f"(Riffle {100 * e['riffle']['exploitability'] / e['pot']:.4f}% of pot at {e['riffle']['updates']} updates, peer {100 * e['peer']['exploitability'] / e['pot']:.4f}% at {e['peer']['updates']})")
    print(f"{sum(e['verdict'] == 'agree' for e in out)} agree, {sum(e['verdict'] == 'loose' for e in out)} loose, {bad} disagree, of {len(out)}")
    return 1 if bad else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["audit", "run", "ladder", "values"])
    parser.add_argument("trees", type=Path)
    parser.add_argument("--prep", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--riffle-root", type=Path)
    parser.add_argument("--candidate-bin", type=Path)
    parser.add_argument("--pfs-bin", type=Path)
    parser.add_argument("--pfs-commit", default="unknown")
    parser.add_argument("--texas-bin", type=Path)
    parser.add_argument("--texas-commit", default="unknown")
    parser.add_argument("--texas-resources", type=Path)
    parser.add_argument("--texas-plain", action="store_true", help="the tree files were written without the runout-weight correction")
    parser.add_argument("--ids", type=lambda s: set(s.split(",")))
    parser.add_argument("--repeats", type=int, default=5)
    parser.add_argument("--protocols", default="fixed,timed")
    parser.add_argument("--max-updates", type=int, default=2048)
    parser.add_argument("--measure-panel", action="store_true")
    args = parser.parse_args()
    if platform.system() != "Linux":
        sys.exit("Linux only (peak memory is read from /proc, and the peers are built for the bench image).")
    data, trees = load(args.trees, args.ids, args.measure_panel)
    if args.command == "values":
        return values(args, data, trees)
    assert args.prep and args.riffle_root and args.candidate_bin, "needs --prep, --riffle-root and --candidate-bin"
    engines = Engines(args)
    args.out.mkdir(parents=True, exist_ok=True)
    return {"audit": audit, "run": run, "ladder": ladder}[args.command](args, data, trees, engines)


if __name__ == "__main__":
    sys.exit(main())
