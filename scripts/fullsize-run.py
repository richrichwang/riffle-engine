#!/usr/bin/env python3
"""Riffle, postflop-solver and TexasSolver on full-size flop trees. Linux only.

    python3 scripts/fullsize-run.py audit      TREES.json --prep DIR --out DIR ENGINES
    python3 scripts/fullsize-run.py timed      TREES.json --prep DIR --out DIR ENGINES
    python3 scripts/fullsize-run.py trajectory TREES.json --prep DIR --out DIR ENGINES
    python3 scripts/fullsize-run.py values     TREES.json --out DIR

    ENGINES: --riffle-root SOURCE --riffle-bin BINARY [--riffle-memory-mib N]
             [--pfs-bin ADAPTER --pfs-commit ID] [--texas-bin DRIVER --texas-commit ID --texas-resources DIR]
    Common:  [--ids A,B] [--engines riffle,postflop-solver,postflop-solver-16,texassolver] [--measure-panel]

See research/solver/fullsize.md. TREES.json comes from scripts/fullsize-trees.mjs and
DIR/prep/ID.json from scripts/peers2-tree.mjs. Four workers everywhere. The engines:

    riffle              the native solver, compact storage, as shipped
    riffle-16           the same solver with its 16-bit river storage (compact16); only when --engines names it
    postflop-solver     32-bit floats
    postflop-solver-16  the same solver with its 16-bit compression
    texassolver         its discounted CFR, isomorphism as the audit accepted it

audit       Before any measurement, as scripts/peers2-run.py does it: each peer lists the
            tree it built and both ranges, and they must equal Riffle's line for line and hand
            for hand; then the values of uniform play must agree within 0.002 chips. Also
            recorded: what each solver allocates, its peak memory and the time of one update.
            A solver that cannot build or hold the tree gets a row saying so, and is then
            not measured on that tree.
timed       Each budget of the tree file (setup + training), one fresh process per
            observation, order rotated. Riffle stops on its own clock, given the budget less
            1.2 updates; postflop-solver is stepped with the panel's `within` rule and the hold
            at its averaging resets; TexasSolver gets the update count that fills 95% of the
            budget at the pace of its own earlier runs on this tree. Rows in DIR/raw.ndjson.
trajectory  Time to 1%, 0.5% and 0.3% of the pot. Each peer runs once and checks its own
            exploitability every tenth update, as its users do, until 0.3% or the tree's
            longer budget of training time; every check is recorded with the clock without
            and with the time the checks took. Riffle has no such check on a flop tree: it is
            run fresh at a ladder of update counts. Rows in DIR/trajectory.ndjson.
values      Root values: every pair of solvers must bracket the value of the game for each
            seat with overlapping brackets. DIR/values.json.

Every number here is the solver's own report. Exporting and re-scoring whole strategies is
not done at this size; fullsize.md says why and what stands in for it.
"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import platform
import re
import shlex
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
WORKERS = 4
ENGINES = ["riffle", "postflop-solver", "postflop-solver-16", "texassolver"]
RIFFLE16 = "riffle-16"
ORDERS = [[0, 1, 2, 3], [1, 2, 3, 0], [2, 3, 0, 1], [3, 0, 1, 2], [3, 2, 1, 0], [2, 1, 0, 3], [1, 0, 3, 2], [0, 3, 2, 1]]
TARGETS = [0.01, 0.005, 0.003]  # shares of the pot
CHECK_EVERY = 10                # both peers' own practice
RUNGS = [8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024, 1536, 2048]
MARGIN = 1.2                    # Riffle's timed budget is cut by this many updates at the pace of its longest run so far
NODE = shlex.split(os.environ.get("NODE_TS", "node --import tsx"))


def borrow(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / "scripts" / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


peers2 = borrow("peers2-run")  # adapter(), sample_paths(), first_difference(), now(), host(), the tolerances
panel = peers2.panel
TOLERANCE, DRIFT_UPDATES, HOLD, CALIBRATE = peers2.TOLERANCE, peers2.DRIFT_UPDATES, peers2.HOLD, peers2.CALIBRATE


def load(path, ids, measure_panel):
    data = json.loads(Path(path).read_text())
    assert data["format"] == 1 and data.get("generator") == "scripts/fullsize-trees.mjs", "not a file of scripts/fullsize-trees.mjs"
    if data.get("purpose") != "development" and not measure_panel:
        sys.exit("This is not a development file. Pass --measure-panel to run solvers on it.")
    trees = [t for t in data["panel"] if not ids or t["id"] in ids]
    assert trees, "no trees selected"
    for t in trees:
        assert len(t["config"]["board"].split()) == 3 and len(t["budgetsMs"]) >= 1
    return data, trees


def request_text(prep, *, iterations=0, budget=0, want_tree=False, hold=0, compress=False, check_every=0, target=0, tree_file="-"):
    numbers = [prep["pot"], prep["stack"], iterations, budget, WORKERS, int(compress), int(want_tree), hold, check_every, target]
    out = [prep["board"], " ".join(map(str, numbers)), "-", prep["oop"], prep["ip"], tree_file]
    for seat in prep["hands"]:
        out.append(str(len(seat)))
        out += [f"{name} {weight}" for name, weight in seat]
    out.append(str(len(prep["lines"])))
    out += [",".join(line) for line in prep["lines"]]
    out.append("0")
    return "\n".join(out) + "\n"


class Engines:
    def __init__(self, args):
        self.args = args
        have = {"riffle": True, "postflop-solver": bool(args.pfs_bin), "postflop-solver-16": bool(args.pfs_bin), "texassolver": bool(args.texas_bin)}
        self.names = [n for n in ENGINES if have[n] and (not args.engines or n in args.engines)]
        if args.engines and RIFFLE16 in args.engines:
            self.names.insert(1, RIFFLE16)
        assert "riffle" in self.names, "Riffle is the reference of the audit"
        self.hashes = {"riffle": panel.digest(args.riffle_bin)}
        self.hashes[RIFFLE16] = "compact16 " + self.hashes["riffle"]
        for name in ("postflop-solver", "postflop-solver-16"):
            if name in self.names:
                self.hashes[name] = f"postflop-solver@{args.pfs_commit} adapter {panel.digest(args.pfs_bin)}"
        if "texassolver" in self.names:
            self.hashes["texassolver"] = f"TexasSolver@{args.texas_commit} driver {panel.digest(args.texas_bin)}"
        self.isomorphism = {}
        self.pace = {}   # (tree, engine) -> ms per update and setup of the longest finished run so far
        self.preps = {}

    def prep(self, tree):
        if tree["id"] not in self.preps:
            prep = json.loads((self.args.prep / "prep" / (tree["id"] + ".json")).read_text())
            c = tree["config"]
            assert prep["board"] == " ".join(c["board"].split()) and (prep["pot"], prep["stack"], prep["oop"], prep["ip"]) == (c["pot"], c["stack"], c["oop"], c["ip"])
            self.preps = {tree["id"]: prep}  # one at a time: a listing is large
        return self.preps[tree["id"]]

    def order(self, index, names):
        """The engines' turn in the rotation. riffle-16 takes each place in turn and leaves the others' order alone."""
        order = [ENGINES[k] for k in ORDERS[index % len(ORDERS)] if ENGINES[k] in names]
        if RIFFLE16 in names:
            order.insert(index % (len(order) + 1), RIFFLE16)
        return order

    def riffle(self, tree, iterations, budget, limit, name="riffle", **extra):
        config = dict(tree["config"], storage="compact16") if name == RIFFLE16 else tree["config"]
        request = {"root": str(self.args.riffle_root.resolve()), "binary": str(self.args.riffle_bin.resolve()), "config": config,
                   "iterations": iterations, "budgetMs": budget, "threads": WORKERS, "memoryMiB": self.args.riffle_memory_mib, **extra}
        start = time.monotonic_ns()
        took = lambda: (time.monotonic_ns() - start) / 1e6
        try:
            child = subprocess.run([*NODE, "scripts/fullsize-riffle.mjs"], cwd=ROOT, text=True, input=json.dumps(request),
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=limit, env={**os.environ, "OMP_NUM_THREADS": str(WORKERS)})
        except subprocess.TimeoutExpired:
            return {"status": "timeout", "endToEndMs": took()}
        end = took()
        try:
            out = json.loads(child.stdout.strip().splitlines()[-1])
        except (ValueError, IndexError):
            killed = child.returncode in (-9, 137)
            return {"status": "oom" if killed else "crash", "endToEndMs": end, "error": " | ".join(x for x in child.stderr.splitlines() if x.strip())[-400:] or f"exit {child.returncode}"}
        if out.get("failed"):
            return {"status": out["reason"], "endToEndMs": end, "error": out.get("error", "")}
        return {"status": "ok", "endToEndMs": end, **out}

    def peer(self, name, tree, iterations, budget, limit, isomorphism=None, **extra):
        prep = self.prep(tree)
        if name.startswith("postflop-solver"):
            text = request_text(prep, iterations=iterations, budget=budget, compress=name.endswith("-16"), **extra)
            return peers2.adapter([str(self.args.pfs_bin.resolve())], text, limit)
        tree_file = self.args.prep / "prep" / (tree["id"] + ".texas.json")
        extra.pop("hold", None)
        text = request_text(prep, iterations=iterations, budget=0, tree_file=str(tree_file.resolve()), **extra)
        if isomorphism is None:  # as the audit accepted this tree
            isomorphism = self.isomorphism.get(tree["id"], True)
        command = [str(self.args.texas_bin.resolve()), str(self.args.texas_resources.resolve())] + ([] if isomorphism else ["no-isomorphism"])
        return peers2.adapter(command, text, limit, {"OMP_NUM_THREADS": str(WORKERS)})

    def seen(self, tree, name, result):
        """Remember the pace of a finished run: ms per update without setup."""
        if result.get("status") != "ok" or not result.get("iterations"):
            return
        pace = (result["clock"] - result["setup"]) / result["iterations"]
        known = self.pace.get((tree["id"], name))
        # The longest run so far is the best guide to the next one: first updates, which allocate, are slower.
        if not known or result["iterations"] >= known["iterations"]:
            self.pace[(tree["id"], name)] = {"iterations": result["iterations"], "msPerUpdate": pace, "setupMs": result["setup"]}

    def texas_count(self, tree, budget, log, share=CALIBRATE):
        """TexasSolver cannot stop on a clock: the update count that fills `share` of the budget at its own pace.

        The pace comes from its longest earlier run on this tree. If that run was shorter than a tenth of the
        count it implies, one unmeasured solve of a quarter of that count is made first, because its first
        updates (which allocate) are slower than the rest.
        """
        key, steps = (tree["id"], "texassolver"), []
        size = lambda k: max(2, int((share * budget - k["setupMs"]) / k["msPerUpdate"]))
        known = self.pace.get(key)
        if not known or known["iterations"] * 10 < size(known):
            pilot = max(4, size(known) // 4) if known else 4
            r = self.peer("texassolver", tree, pilot, 0, 3600)
            self.seen(tree, "texassolver", r)
            steps.append({"iterations": pilot, "status": r["status"], **({"setupMs": r["setup"], "clockMs": r["clock"]} if r["status"] == "ok" else {})})
            known = self.pace.get(key)
        count = size(known) if known else 2
        print(json.dumps({"kind": "calibration", "tree": tree["id"], "engine": "texassolver", "budgetMs": budget, "share": share,
                          "iterations": count, "pace": known, "steps": steps, "at": peers2.now()}), file=log, flush=True)
        return count

    def texas_filled(self, tree, budget, log, run, count, share=CALIBRATE, shape=lambda n: n, over=True):
        """Run TexasSolver for `count` updates; if that left more than a fifth of the budget unused or passed it,
        run once more with the count its own pace in that run gives. The first run is then a pilot and only the
        second is kept. `run(count)` makes one solve and returns its result; a run that met its target is kept.
        `shape` is what `run` makes of a count (a checked run only ends one update after a multiple of ten); with
        `over` false a run past the budget is kept, which suits a checked run, whose reports carry their own times."""
        result = run(count)
        if os.environ.get("TEXAS_CORRECTION") == "0":  # the behaviour of the first development run
            return result, count
        if result.get("status") != "ok" or result.get("stop") == "target" or 0.8 * budget <= result["clock"] <= budget or (result["clock"] > budget and not over):
            return result, count
        pace = {"iterations": result["iterations"], "msPerUpdate": (result["clock"] - result["setup"]) / result["iterations"], "setupMs": result["setup"]}
        again = max(2, int((share * budget - pace["setupMs"]) / pace["msPerUpdate"]))
        print(json.dumps({"kind": "correction", "tree": tree["id"], "engine": "texassolver", "budgetMs": budget, "share": share, "iterations": again,
                          "pace": pace, "pilot": {"iterations": result["iterations"], "clockMs": result["clock"]}, "at": peers2.now()}), file=log, flush=True)
        if shape(again) == result["iterations"]:
            return result, count
        self.pace[(tree["id"], "texassolver")] = pace
        return run(again), again


def finish(result, budget=None):
    if result["status"] != "ok":
        return {k: result[k] for k in ("status", "endToEndMs", "error") if k in result}
    own = {"ev": result.get("ev"), "floorEV": result["floorEV"], "exploitability": result["exploitability"]}
    keep = {k: result[k] for k in ("stop", "checkEvery", "checkMs", "trajectory", "wall", "memoryBytes", "memoryPlain", "memoryPacked", "compressed",
                                   "strategyBytes", "trackedBytes", "storage", "boards", "sharedRunouts", "isomorphism", "compensated") if k in result}
    return {"status": "ok", "iterations": result["iterations"], "setupMs": result["setup"], "clockMs": result["clock"], "elapsedMs": result["elapsed"],
            "endToEndMs": result["endToEndMs"], "peakKiB": result["peakKiB"], "overrun": result["clock"] / budget - 1 if budget else None,
            "workers": result.get("threads", WORKERS), **({"loadMs": result["load"]} if "load" in result else {}), **keep, "self": own}


def passed(out, engines):
    """(tree, engine) pairs the audit accepted; TexasSolver's setting and every pace the audit saw."""
    ok = set()
    path = out / "audit.ndjson"
    for line in path.read_text().splitlines() if path.exists() else []:
        row = json.loads(line)
        if row.get("binarySha256") != engines.hashes.get(row["engine"]):
            continue
        if row["audit"] == "ok":
            ok.add((row["id"], row["engine"]))
            if row["engine"] == "texassolver":
                engines.isomorphism[row["id"]] = row["isomorphism"]
            if row.get("pace"):
                engines.pace[(row["id"], row["engine"])] = row["pace"]
    return ok


def audited(out, engines):
    done = set()
    path = out / "audit.ndjson"
    for line in path.read_text().splitlines() if path.exists() else []:
        row = json.loads(line)
        if row.get("binarySha256") == engines.hashes.get(row["engine"]):
            done.add((row["id"], row["engine"]))
    return done


def memory(result):
    return {k: result[k] for k in ("peakKiB", "strategyBytes", "trackedBytes", "memoryBytes", "memoryPlain", "memoryPacked", "boards", "sharedRunouts") if k in result}


def audit(args, data, trees, engines):
    args.out.mkdir(parents=True, exist_ok=True)
    done = audited(args.out, engines)
    failed = 0
    with (args.out / "audit.ndjson").open("a") as log:
        def write(tree, name, **fields):
            row = {"id": tree["id"], "engine": name, "binarySha256": engines.hashes[name], "at": peers2.now(), **fields}
            print(json.dumps(row), file=log, flush=True)
            print(tree["id"], name, row["audit"], row.get("maxAbsDelta", row.get("reason", "")), row.get("memory", ""), "" if row.get("isomorphism", True) else "(isomorphism off)", file=sys.stderr, flush=True)

        def check(name, tree, prep, reference, **mode):
            # postflop-solver is read after one update, TexasSolver from the report it prints before its first.
            texas = name == "texassolver"
            peer = engines.peer(name, tree, 2 if texas else 1, 0, 3600, want_tree=True, **mode)
            if peer["status"] != "ok":
                raise Failure(peer["status"], peer.get("error", ""))
            assert peer["tree"] == prep["listing"], peers2.first_difference(peer["tree"], prep["listing"])
            mine = [{"".join(sorted((h[:2], h[2:]))): float(w) for h, w in seat} for seat in prep["hands"]]
            theirs = [{"".join(sorted((h[:2], h[2:]))): float(w) for h, w in seat.items()} for seat in peer["ranges"]]
            assert [set(x) for x in mine] == [set(x) for x in theirs], "the ranges hold different hands"
            assert all(abs(a[h] - b[h]) < 1e-6 for a, b in zip(mine, theirs) for h in a), "range weights differ"
            assert [len(x) for x in theirs] == tree["shape"]["hands"], "live hands"
            if texas:
                uniform = {"floorEV": peer["start"]["floorEV"]}
            else:
                assert peer["uniform"] is True, "peer is not uniform after one update"
                uniform = {k: peer[k] for k in ("ev", "floorEV")}
            # Compared with Riffle; where Riffle could not hold the tree, with the first peer that could.
            pairs = [(a, b) for key in uniform if reference and key in reference for a, b in zip(reference[key], uniform[key])]
            delta = max((abs(a - b) for a, b in pairs), default=0.0)
            engines.seen(tree, name, peer)
            fields = dict(listingLines=len(prep["listing"]), decisions=prep["decisions"], ends=prep["ends"], hands=tree["shape"]["hands"],
                          comparedValues=len(pairs), maxAbsDelta=delta if pairs else None, comparedWith=reference["engine"] if reference else None,
                          reference={k: reference[k] for k in ("ev", "floorEV") if reference and k in reference},
                          peer=uniform, treeBuiltFrom=peer.get("treeFrom", "wager lines"), memory=memory(peer),
                          setupMs=peer["setup"], updateMs=(peer["clock"] - peer["setup"]) / peer["iterations"], pace=engines.pace.get((tree["id"], name)),
                          **({"isomorphism": peer["isomorphism"], "compensated": peer["compensated"], "loadMs": peer["load"]} if texas else {}))
            return delta, fields

        for tree in trees:
            names = [n for n in engines.names if (tree["id"], n) not in done]
            if not names:
                continue
            prep = engines.prep(tree)
            paths = [[t for t in row.split("|")[0].split(",") if t] for row in prep["listing"] if re.match(r"[^|]*\|[01]\|", row)]
            menus = [(int(row.split("|")[1]), row.split("|")[2].split(",")) for row in prep["listing"] if re.match(r"[^|]*\|[01]\|", row)]
            # Riffle after one update from the uniform start: every average strategy is still uniform. Its native
            # tree is checked against the listing at up to 400 decisions spread over the tree, on one runout.
            step = max(1, len(paths) // 400)
            picked = list(range(0, len(paths), step))
            sample = peers2.sample_paths(tree, [paths[i] for i in picked])
            mine = engines.riffle(dict(tree, config=dict(tree["config"], openingPrior="uniform")), 1, 0, 3600, inspect=sample, audit=True)
            reference = None
            if mine["status"] == "ok":
                try:
                    assert mine["uniform"], "Riffle is not uniform after one update"
                    assert mine["decisions"][-len(prep["decisions"]):] == prep["decisions"], f"Riffle's native tree has {mine['decisions']} decisions, its listing {prep['decisions']}"
                    assert mine["hands"] == tree["shape"]["hands"], "live hands"
                    for i, (player, actions) in zip(picked, mine["menus"]):
                        assert (player, sorted(actions)) == (menus[i][0], sorted(menus[i][1])), f"Riffle's native tree differs from its listing at {paths[i]}"
                    reference = {"engine": "riffle", "ev": mine["ev"], "floorEV": mine["floorEV"]}
                    engines.seen(tree, "riffle", mine)
                    if "riffle" in names:
                        write(tree, "riffle", audit="ok", decisions=prep["decisions"], ends=prep["ends"], hands=mine["hands"], listingLines=len(prep["listing"]),
                              menusChecked=len(picked), uniform={"ev": mine["ev"], "floorEV": mine["floorEV"]}, memory=memory(mine), setupMs=mine["setup"],
                              updateMs=mine["clock"] - mine["setup"], pace=engines.pace.get((tree["id"], "riffle")), storage=mine["storage"])
                except AssertionError as error:
                    failed += 1
                    write(tree, "riffle", audit="incompatible", reason=str(error)[:400])
            elif "riffle" in names:
                failed += 1
                write(tree, "riffle", audit=mine["status"], reason=mine.get("error", "")[:400])
            for name in names:
                if name == "riffle":
                    continue
                if name == RIFFLE16:
                    # The same tree in the same program: uniform play must be worth what it is in the other storage.
                    half = engines.riffle(dict(tree, config=dict(tree["config"], openingPrior="uniform")), 1, 0, 3600, name=name, audit=True)
                    delta = max((abs(a - b) for key in ("ev", "floorEV") for a, b in zip(half[key], reference[key])), default=None) if half["status"] == "ok" and reference else None
                    good = half["status"] == "ok" and half["storage"] == "compact16" and (delta is None or delta < TOLERANCE)
                    failed += not good
                    if good:
                        engines.seen(tree, name, half)
                        reference = reference or {"engine": name, "ev": half["ev"], "floorEV": half["floorEV"]}
                        write(tree, name, audit="ok", maxAbsDelta=delta, memory=memory(half), setupMs=half["setup"], updateMs=half["clock"] - half["setup"],
                              pace=engines.pace.get((tree["id"], name)), storage=half["storage"])
                    else:
                        write(tree, name, audit="incompatible" if half["status"] == "ok" else half["status"], maxAbsDelta=delta, reason=half.get("error", "values differ")[:400])
                    continue
                try:
                    delta, fields = check(name, tree, prep, reference)
                    if name == "texassolver" and fields["isomorphism"]:
                        # Its suit isomorphism changes its own figures on some boards (research/solver/peers2.md). It is
                        # kept only where it does not: the uniform-play values must match with it on, and after four
                        # updates its report must be the same with it on and off. Otherwise the tree is run without.
                        refused = {"maxAbsDelta": delta, "peer": fields["peer"], "updateMs": fields["updateMs"], "memory": fields["memory"]}
                        if delta < TOLERANCE:
                            on, off = (engines.peer(name, tree, DRIFT_UPDATES, 0, 3600, isomorphism=x) for x in (True, False))
                            if on["status"] != "ok" or off["status"] != "ok":
                                raise Failure(off["status"] if on["status"] == "ok" else on["status"], "the isomorphism check did not finish")
                            refused["driftChips"] = max(abs(a - b) for a, b in zip(on["floorEV"], off["floorEV"]))
                            refused["updates"] = DRIFT_UPDATES
                            refused["msPerUpdate"] = {"on": (on["clock"] - on["setup"]) / DRIFT_UPDATES, "off": (off["clock"] - off["setup"]) / DRIFT_UPDATES}
                            refused["peakKiB"] = {"on": on["peakKiB"], "off": off["peakKiB"]}
                            engines.seen(tree, name, on)
                        if not delta < TOLERANCE or not refused["driftChips"] < TOLERANCE:
                            engines.pace.pop((tree["id"], name), None)
                            delta, fields = check(name, tree, prep, reference, isomorphism=False)
                            fields["withIsomorphism"] = refused
                        else:
                            fields["isomorphismCheck"] = refused
                    assert delta < TOLERANCE, f"uniform play differs by {delta} chips: {reference}, peer {fields['peer']}"
                    write(tree, name, audit="ok", **fields)
                    if reference is None:
                        reference = {"engine": name, **fields["peer"]}
                except Failure as error:
                    failed += 1
                    write(tree, name, audit=error.status, reason=error.reason[:400])
                except Exception as error:  # an incompatible tree is a finding, not a reason to stop
                    failed += 1
                    write(tree, name, audit="incompatible", reason=(str(error) or repr(error))[:400])
    return 1 if failed else 0


class Failure(Exception):
    def __init__(self, status, reason):
        super().__init__(reason)
        self.status, self.reason = status, reason


def observation(tree, data, engines, name, protocol, result, extra, digest, hostinfo, budget=None):
    return {"kind": "observation", "tree": tree["id"], "shape": tree["shapeKey"], "size": tree["size"], "protocol": protocol, "engine": name,
            "pot": tree["config"]["pot"], "threads": WORKERS, "budgetMs": budget or 0, **extra, **finish(result, budget),
            "binarySha256": engines.hashes[name], "treesSha256": digest, "purpose": data["purpose"], "host": hostinfo, "at": peers2.now()}


def note(row):
    if row["status"] != "ok":
        return row.get("error", "")
    return f"{row['iterations']} updates, clock {row['clockMs'] / 1000:.1f} s, own report {100 * row['self']['exploitability'] / row['pot']:.4f}% of pot, peak {row['peakKiB'] / 1024:.0f} MiB"


def rows(path):
    return [json.loads(x) for x in path.read_text().splitlines()] if path.exists() else []


def learn(engines, out):
    """Paces from every finished row of an earlier start, so that a resumed run sizes its budgets the same way."""
    for r in rows(out / "raw.ndjson") + rows(out / "trajectory.ndjson"):
        if r["status"] == "ok" and r.get("iterations"):
            tree = {"id": r["tree"]}
            engines.seen(tree, r["engine"], {"status": "ok", "iterations": r["iterations"], "clock": r["clockMs"], "setup": r["setupMs"]})


def limit_for(budget):
    return 900 + 4 * budget / 1000


def timed(args, data, trees, engines):
    assert len(os.sched_getaffinity(0)) >= WORKERS, "four workers need four CPUs"
    ok = passed(args.out, engines)
    learn(engines, args.out)
    raw = args.out / "raw.ndjson"
    done = {(r["tree"], r["budgetMs"], r["repeat"], r["engine"]) for r in rows(raw)}
    digest, hostinfo = panel.digest(args.trees), peers2.host()
    with (args.out / "calibration.ndjson").open("a") as cal, raw.open("a") as log:
        for repeat in range(1, args.repeats + 1):
            for i, tree in enumerate(trees):
                names = [n for n in engines.names if (tree["id"], n) in ok]
                for b, budget in enumerate(tree["budgetsMs"]):
                    order = engines.order(i + b + repeat - 1, names)
                    for position, name in enumerate(order):
                        if (tree["id"], budget, repeat, name) in done:
                            continue
                        extra = {"repeat": repeat, "order": order, "position": position}
                        if name in ("riffle", RIFFLE16):
                            # Its own stop starts another update whenever the clock is short of the budget, so it is
                            # given the budget less one update at the pace of its longest run so far. The clock is
                            # judged against the full budget.
                            margin = MARGIN * engines.pace[(tree["id"], name)]["msPerUpdate"]
                            result = engines.riffle(tree, 0, max(1, budget - margin), limit_for(budget), name=name)
                            if result["status"] == "ok":
                                result["stop"] = f"own clock, budget less {margin:.0f} ms"
                        elif name == "texassolver":
                            result, count = engines.texas_filled(tree, budget, cal, lambda n: engines.peer(name, tree, n, 0, limit_for(budget)),
                                                                 engines.texas_count(tree, budget, cal))
                            if result["status"] == "ok":
                                result["stop"] = f"calibrated count {count}"
                        else:
                            result = engines.peer(name, tree, 0, budget, limit_for(budget), hold=HOLD)
                        engines.seen(tree, name, result)
                        row = observation(tree, data, engines, name, "timed", result, extra, digest, hostinfo, budget)
                        print(json.dumps(row), file=log, flush=True)
                        print(tree["id"], f"{budget / 1000:.0f} s", name + ":", row["status"], note(row), file=sys.stderr, flush=True)
    return 0


def trajectory(args, data, trees, engines):
    ok = passed(args.out, engines)
    learn(engines, args.out)
    path = args.out / "trajectory.ndjson"
    done = {(r["tree"], r["engine"], r.get("targetIterations", 0)): r for r in rows(path)}
    digest, hostinfo = panel.digest(args.trees), peers2.host()
    with (args.out / "calibration.ndjson").open("a") as cal, path.open("a") as log:
        def keep(tree, name, protocol, result, extra):
            engines.seen(tree, name, result)
            row = observation(tree, data, engines, name, protocol, result, extra, digest, hostinfo)
            print(json.dumps(row), file=log, flush=True)
            print(tree["id"], protocol, name + ":", row["status"], note(row), file=sys.stderr, flush=True)
            return row

        for i, tree in enumerate(trees):
            pot = tree["config"]["pot"]
            cap = max(tree["budgetsMs"])
            target = min(TARGETS) * pot
            names = [n for n in engines.names if (tree["id"], n) in ok]
            for name in engines.order(i, names):
                extra = {"capMs": cap, "targetChips": target}
                if name in ("riffle", RIFFLE16):
                    # No in-run check exists for a flop tree, so each rung is a fresh run to a fixed count. The
                    # ladder ends at the target, or when the next rung would pass the cap at the pace so far.
                    for updates in RUNGS:
                        row = done.get((tree["id"], name, updates))
                        if row is None:
                            known = engines.pace[(tree["id"], name)]
                            if known["setupMs"] + updates * known["msPerUpdate"] > cap:
                                break
                            row = keep(tree, name, "ladder", engines.riffle(tree, updates, 0, limit_for(cap), name=name), {**extra, "targetIterations": updates})
                        if row["status"] != "ok" or row["self"]["exploitability"] <= target:
                            break
                    continue
                if (tree["id"], name, 0) in done:
                    continue
                if name == "texassolver":
                    # It reports after update 1 + a multiple of ten: the largest such count inside the cap.
                    checked = lambda n: 1 + CHECK_EVERY * max(1, (n - 1) // CHECK_EVERY)
                    solve = lambda n: engines.peer(name, tree, checked(n), 0, limit_for(2 * cap), check_every=CHECK_EVERY, target=target)
                    result, _ = engines.texas_filled(tree, cap, cal, solve, engines.texas_count(tree, cap, cal, share=1.0), share=1.0, shape=checked, over=False)
                else:
                    result = engines.peer(name, tree, 0, cap, limit_for(2 * cap), check_every=CHECK_EVERY, target=target)
                keep(tree, name, "trajectory", result, extra)
    return 0


def points(row):
    """(updates, clock ms without checks, clock ms with checks, floors, exploitability) of every report in a row."""
    if row["status"] != "ok":
        return []
    out = [(row["iterations"], row["clockMs"], row.get("wall", row["clockMs"]), row["self"]["floorEV"], row["self"]["exploitability"])]
    out += [(p[0], p[1], p[2], [p[3], p[4]], p[5]) for p in row.get("trajectory", [])]
    return out


def values(args, data, trees):
    """Root values: an equivalence check that shares no code between the solvers.

    A solver's report brackets the value of the game for a seat between what its strategy guarantees that seat
    (floorEV) and the pot less what it guarantees the other seat. The bracket is 2 x exploitability wide. If two
    solvers solve the same game and both reports are right, the two brackets of each seat must overlap. Each solver
    is taken at its report of lowest exploitability on the tree, from any protocol. Per pair:
      agree     the brackets overlap, and their midpoints differ by no more than the sum of the two exploitabilities;
      loose     the brackets overlap but the midpoints differ by more than that sum (possible for the same game);
      DISAGREE  the brackets do not overlap.
    """
    best = {}
    for r in rows(args.out / "raw.ndjson") + rows(args.out / "trajectory.ndjson"):
        for updates, clock, wall, floors, exploitability in points(r):
            key = (r["tree"], r["engine"])
            if key not in best or exploitability < best[key]["exploitability"]:
                best[key] = {"updates": updates, "floorEV": floors, "exploitability": exploitability, "protocol": r["protocol"]}
    out, bad = [], 0
    for tree in trees:
        pot = tree["config"]["pot"]
        names = [n for n in ["riffle", RIFFLE16, *ENGINES[1:]] if (tree["id"], n) in best]
        for x in range(len(names)):
            for y in range(x + 1, len(names)):
                a, b = best[(tree["id"], names[x])], best[(tree["id"], names[y])]
                allowed = a["exploitability"] + b["exploitability"]
                brackets = [[(s["floorEV"][p], pot - s["floorEV"][1 - p]) for s in (a, b)] for p in (0, 1)]
                overlap = all(max(v[0] for v in seat) <= min(v[1] for v in seat) + TOLERANCE for seat in brackets)
                gaps = [abs(sum(seat[0]) / 2 - sum(seat[1]) / 2) for seat in brackets]
                verdict = "DISAGREE" if not overlap else "agree" if max(gaps) <= allowed + TOLERANCE else "loose"
                bad += verdict == "DISAGREE"
                out.append({"tree": tree["id"], "engines": [names[x], names[y]], "pot": pot, "verdict": verdict, "bracketsOverlap": overlap,
                            "midpointGapChips": gaps, "allowedChips": allowed, "a": a, "b": b})
    (args.out / "values.json").write_text(json.dumps(out, indent=1) + "\n")
    for e in out:
        print(f"{e['tree']} {e['engines'][0]} / {e['engines'][1]}: {e['verdict']}, bracket midpoints differ by {max(e['midpointGapChips']):.4f} chips "
              f"({100 * max(e['midpointGapChips']) / e['pot']:.3f}% of pot), sum of exploitabilities {e['allowedChips']:.4f} "
              f"({100 * e['a']['exploitability'] / e['pot']:.3f}% at {e['a']['updates']} updates, {100 * e['b']['exploitability'] / e['pot']:.3f}% at {e['b']['updates']})")
    print(f"{sum(e['verdict'] == 'agree' for e in out)} agree, {sum(e['verdict'] == 'loose' for e in out)} loose, {bad} disagree, of {len(out)} pairs")
    return 1 if bad else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["audit", "timed", "trajectory", "values"])
    parser.add_argument("trees", type=Path)
    parser.add_argument("--prep", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--riffle-root", type=Path)
    parser.add_argument("--riffle-bin", type=Path)
    parser.add_argument("--riffle-memory-mib", type=int, default=2048)
    parser.add_argument("--pfs-bin", type=Path)
    parser.add_argument("--pfs-commit", default="unknown")
    parser.add_argument("--texas-bin", type=Path)
    parser.add_argument("--texas-commit", default="unknown")
    parser.add_argument("--texas-resources", type=Path)
    parser.add_argument("--ids", type=lambda s: set(s.split(",")))
    parser.add_argument("--engines", type=lambda s: set(s.split(",")))
    parser.add_argument("--repeats", type=int, default=1)
    parser.add_argument("--measure-panel", action="store_true")
    args = parser.parse_args()
    if platform.system() != "Linux":
        sys.exit("Linux only (peak memory is read from /proc, and the peers are built for the bench image).")
    data, trees = load(args.trees, args.ids, args.measure_panel)
    if args.command == "values":
        return values(args, data, trees)
    assert args.prep and args.riffle_root and args.riffle_bin, "needs --prep, --riffle-root and --riffle-bin"
    engines = Engines(args)
    args.out.mkdir(parents=True, exist_ok=True)
    return {"audit": audit, "timed": timed, "trajectory": trajectory}[args.command](args, data, trees, engines)


if __name__ == "__main__":
    sys.exit(main())
