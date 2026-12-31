#!/usr/bin/env python3
"""OpenSolver arm of the solver panel (plan section 4). x86-64 Linux only.

This file has not been run: it was written on a machine that cannot build
OpenSolver. It reuses the archived, tested pieces of scripts/blind20.py
(peer build, command stream, VmHWM memory reading) and scripts/open19.py
(pinned commit and source fingerprint).

    src=/path/to/OpenSolver              # git checkout of open19.UPSTREAM, built with
                                         #   make -C "$src" -j1 CXX=g++ solver
    python3 scripts/blind20.py build "$src" "$work"          # makes $work/precise
    taskset -c 3   python3 scripts/panel60-open.py audit TREES.json "$src" "$work" --candidate-bin BIN
    taskset -c 4-7 python3 scripts/panel60-open.py run   TREES.json "$src" "$work" --out DIR \\
        --base-root V300_SOURCE --base-bin V300_BINARY --candidate-bin BIN [--measure-panel]

audit  One update of uniform play on every OpenSolver tree, before any
       measurement. OpenSolver builds its tree from the cumulative wager
       lines; every child of every decision must match the tree derived from
       those lines, Riffle's street-menu tree must offer the same actions at
       every decision, the ranges must match, and both seat values and both
       best-response floors must agree with Riffle on the street-menu form
       of the same tree within 0.002 chips. A tree that fails goes to the
       reserve list; nothing else may replace a tree.
run    32 flop and 48 turn updates, then 3 s and 1 s clocks, four workers,
       five repeats with the order of the three solvers rotated. One NDJSON
       row per observation in DIR/raw.ndjson, same layout as the rows of
       scripts/panel60-run.mjs. Crashes and timeouts are rows too.

OpenSolver's strategy cannot be exported by this harness, so its rows carry
only its own report. scripts/panel60-score.py then returns "unverified" for
the OpenSolver strength checks instead of scoring them. The two Riffle
builds on these trees are scored by `panel60-run.mjs score` as usual.
"""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
ORDERS = [[0, 1, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0], [1, 0, 2], [0, 2, 1]]
NAMES = ["v3.0.0", "candidate", "peer"]


def harness():
    cpuinfo = Path("/proc/cpuinfo")
    if platform.system() != "Linux" or platform.machine() != "x86_64" or "model name" not in cpuinfo.read_text():
        sys.exit("The OpenSolver arm needs x86-64 Linux.")
    sys.path.insert(0, str(ROOT / "scripts"))
    import blind20
    return blind20


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def trim(lines):
    """End every line at its last bet or raise, as the archived games do.

    The panel file lists one line per showdown, closing checks and calls
    included. Those add nothing: checking, calling and folding are always
    available. The one-update audit checks the resulting tree node by node.
    """
    out = []
    for line in lines:
        last = max((i for i, v in enumerate(line) if v > (line[i - 1] if i else 0)), default=-1)
        if last >= 0 and line[:last + 1] not in out:
            out.append(line[:last + 1])
    return out


def game(tree):
    """The tree as OpenSolver takes it: ranges, board, pot, stack and wager lines."""
    c = tree["config"]
    return {"id": tree["id"], "board": c["board"], "pot": c["pot"], "stack": c["stack"], "oop": c["oop"], "ip": c["ip"],
            "lines": trim(tree["lines"]), "iterations": tree["iterations"], "budgetMs": tree["budgetMs"]}


def derive(g):
    """Every decision of the tree the lines describe, keyed as OpenSolver names its nodes.

    This is blind20.tree with one change: the cards dealt on the sample
    runout are the lowest cards not on the board, where the original always
    dealt 2c then 3c and so could not take a board holding either.
    """
    sizes = {}
    for line in g["lines"]:
        for i, value in enumerate(line):
            if value > (line[i - 1] if i else 0):
                sizes.setdefault(tuple(line[:i]), set()).add(value)
    board = g["board"].split()
    sample = [c for c in (r + s for s in "cdhs" for r in "23456") if c not in board][:5 - len(board)]
    decisions, paths, menus = {}, [], []
    counts = [0, 0, 0]

    def walk(key, history, depth, player, paid, owed, base, actions):
        counts[2 - len(sample) + depth] += 1
        targets = sorted(sizes.pop(history, []))
        facing = owed > paid
        riffle = ["fold", "call"] if facing else ["check"]
        for total in targets:
            assert owed < total <= g["stack"]
            assert total - owed >= owed - paid or total == g["stack"]
            riffle.append(("raise to " if facing else "bet ") + str(total - base))
        paths.append(actions)
        menus.append([player, riffle])
        children = {}
        decisions[key] = children

        def decision(tag, label, total):
            children[tag] = ["IP_DEC", "OOP_DEC"][player]
            walk(key + ":" + tag, history + (total,), depth, 1 - player, owed, total, base, actions + [label])

        for total, label in reversed(list(zip(targets, riffle[2 if facing else 1:]))):
            decision("b" + str(total), label, total)
        if not facing and player == 0:
            decision("c", "check", owed)
        elif depth < len(sample) and owed < g["stack"]:
            children["c"] = "SPLIT_NODE"
            card = sample[depth]
            walk(key + ":c:" + card, history + (owed,), depth + 1, 0, owed, owed, owed,
                 actions + ["call" if facing else "check", card])
        else:
            children["c"] = "END_NODE"
        if facing:
            children["f"] = "END_NODE"

    walk("r:0", (), 0, 0, 0, 0, 0, [])
    assert not sizes
    return decisions, paths, menus, counts


def riffle(request, limit):
    """One Riffle solve in a fresh process, through the shared Node worker."""
    start = time.monotonic_ns()
    try:
        child = subprocess.run(["node", "--import", "tsx", "scripts/panel60-run.mjs", "observe"], cwd=ROOT, text=True,
                               input=json.dumps(request), stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=limit,
                               env={**os.environ, "OMP_NUM_THREADS": str(request["threads"])})
    except subprocess.TimeoutExpired:
        return {"status": "timeout", "endToEndMs": (time.monotonic_ns() - start) / 1e6}
    end = (time.monotonic_ns() - start) / 1e6
    if child.returncode:
        memory = any(x in child.stderr for x in ("bad_alloc", "Cannot allocate", "out of memory")) or child.returncode == -9
        return {"status": "oom" if memory else "crash", "endToEndMs": end, "error": child.stderr.strip()[-400:]}
    return {"status": "ok", "endToEndMs": end, **json.loads(child.stdout.strip().splitlines()[-1])}


def opensolver(b, peer, tree, mode):
    start = time.monotonic_ns()
    try:
        out = b.run_open(peer, game(tree), tree["threads"], mode)
    except subprocess.TimeoutExpired:
        return {"status": "timeout", "endToEndMs": (time.monotonic_ns() - start) / 1e6}
    except MemoryError as error:
        return {"status": "oom", "endToEndMs": (time.monotonic_ns() - start) / 1e6, "error": str(error)[:400]}
    except Exception as error:  # a peer failure is a result, not a reason to stop the panel
        return {"status": "crash", "endToEndMs": (time.monotonic_ns() - start) / 1e6, "error": repr(error)[:400]}
    return {"status": "ok", "endToEndMs": (time.monotonic_ns() - start) / 1e6, **out}


def finish(tree, protocol, result):
    if result["status"] != "ok":
        return {k: result[k] for k in ("status", "endToEndMs", "error") if k in result}
    return {"status": "ok", "iterations": result["iterations"], "setupMs": result["setup"], "clockMs": result["clock"],
            "elapsedMs": result["elapsed"], "endToEndMs": result["endToEndMs"], "peakKiB": result["peakKiB"],
            "overrun": result["clock"] / tree["budgetMs"] - 1 if protocol == "timed" else None,
            "workers": result.get("threads", tree["threads"]),
            "self": {"ev": result["ev"], "floorEV": result["floorEV"], "exploitability": result["exploitability"]}}


def load(path, ids):
    data = json.loads(Path(path).read_text())
    trees = [t for t in data["panel"] + data["reserve"] if t["peer"] == "opensolver" and (not ids or t["id"] in ids)]
    assert trees, "no OpenSolver trees selected"
    return data, trees


def audit(args, b):
    data, trees = load(args.trees, args.ids)
    assert len(os.sched_getaffinity(0)) == 1, "pin the audit to one CPU"
    peer = args.work.resolve() / "precise"
    failed = 0
    for tree in trees:
        try:
            g = game(tree)
            branches, paths, menus, counts = derive(g)
            assert counts[-len(tree["shape"]["decisions"]):] == tree["shape"]["decisions"], "decision counts"
            o = b.run_open(peer, g, 1, "audit", branches)
            b.check(g, o, "audit")
            config = dict(tree["config"], openingPrior="uniform")
            r = riffle({"engine": "riffle", "root": str(ROOT), "binary": str(args.candidate_bin.resolve()),
                        "config": config, "iterations": 1, "budgetMs": 0, "threads": 1, "inspect": paths, "audit": True}, 600)
            assert r["status"] == "ok", r
            assert r["menus"] == menus, "Riffle's menus differ from the wager lines"
            assert r["uniform"] and r["decisions"] == counts, "Riffle audit"
            weights = [{hand: float(w) for hand, w in seat.items()} for seat in r["ranges"]]
            assert weights == o["ranges"], "range weights differ"
            assert r["hands"] == [len(x) for x in weights] == tree["shape"]["hands"], "live hands"
            delta = max(abs(x - y) for k in ("ev", "floorEV") for x, y in zip(r[k], o[k]))
            assert delta < 0.002, delta
            print(json.dumps({"id": tree["id"], "audit": "ok", "decisions": counts, "maxAbsDelta": delta}), flush=True)
        except Exception as error:
            failed += 1
            print(json.dumps({"id": tree["id"], "audit": "incompatible", "reason": repr(error)[:300]}), flush=True)
    return 1 if failed else 0


def run(args, b):
    data, trees = load(args.trees, args.ids)
    if data["purpose"] == "panel" and not args.measure_panel:
        sys.exit("This is the frozen panel. Pass --measure-panel to run solvers on it.")
    cpus = sorted(os.sched_getaffinity(0))
    assert len(cpus) == 4, "pin the run to four CPUs on distinct physical cores"
    peer = args.work.resolve() / "precise"
    engines = {"v3.0.0": {"engine": "riffle", "root": str(args.base_root.resolve()), "binary": str(args.base_bin.resolve())},
               "candidate": {"engine": "riffle", "root": str(ROOT), "binary": str(args.candidate_bin.resolve())}}
    hashes = {"v3.0.0": digest(args.base_bin), "candidate": digest(args.candidate_bin),
              "peer": "OpenSolver@" + b.open19.UPSTREAM + " " + digest(peer)}
    host = {"cpu": b.open19.CPU, "cpus": cpus, "platform": "linux", "arch": platform.machine()}
    args.out.mkdir(parents=True, exist_ok=True)
    raw = args.out / "raw.ndjson"
    done = set()
    if raw.exists():
        for line in raw.read_text().splitlines():
            r = json.loads(line)
            done.add((r["tree"], r["protocol"], r["repeat"], r["engine"]))
    trees_digest = digest(args.trees)
    protocols = ["fixed", "timed"]
    with raw.open("a") as log:
        for repeat in range(1, args.repeats + 1):
            sequence = range(len(trees)) if repeat % 2 else reversed(range(len(trees)))
            for i in sequence:
                tree = trees[i]
                for protocol in protocols if (i + repeat) % 2 else protocols[::-1]:
                    order = [NAMES[k] for k in ORDERS[(i + repeat - 1 + (3 if protocol == "timed" else 0)) % 6]]
                    for position, name in enumerate(order):
                        if (tree["id"], protocol, repeat, name) in done:
                            continue
                        budget = tree["budgetMs"] if protocol == "timed" else 0
                        if name == "peer":
                            result = opensolver(b, peer, tree, protocol)
                        else:
                            result = riffle({**engines[name], "config": tree["config"], "iterations": tree["iterations"],
                                             "budgetMs": budget, "threads": tree["threads"]}, max(120, 0.06 * tree["budgetMs"]))
                        row = {"kind": "observation", "tree": tree["id"], "peer": tree["peer"], "street": tree["street"],
                               "protocol": protocol, "engine": name, "pot": tree["config"]["pot"], "threads": tree["threads"],
                               "targetIterations": tree["iterations"], "budgetMs": budget, "repeat": repeat, "order": order,
                               "position": position, **finish(tree, protocol, result), "binarySha256": hashes[name],
                               "treesSha256": trees_digest, "purpose": data["purpose"], "host": host,
                               "at": datetime.datetime.now(datetime.timezone.utc).isoformat()}
                        if name == "peer":
                            row["evaluator"] = "self-reported only: no policy export"
                        print(json.dumps(row), file=log, flush=True)
                        print(tree["id"], protocol, repeat, name, row["status"], file=sys.stderr, flush=True)
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["audit", "run"])
    parser.add_argument("trees", type=Path)
    parser.add_argument("opensolver", type=Path, help="source checkout at the pinned commit, already built")
    parser.add_argument("work", type=Path, help="folder holding the precise build made by blind20.py build")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--base-root", type=Path)
    parser.add_argument("--base-bin", type=Path)
    parser.add_argument("--candidate-bin", type=Path, required=True)
    parser.add_argument("--ids", type=lambda s: set(s.split(",")))
    parser.add_argument("--repeats", type=int, default=5)
    parser.add_argument("--measure-panel", action="store_true")
    args = parser.parse_args()
    b = harness()
    # Pinned revision and source fingerprint, checked before anything runs.
    head = subprocess.run(["git", "-C", str(args.opensolver), "rev-parse", "HEAD"], text=True, stdout=subprocess.PIPE, check=True).stdout.strip()
    assert head == b.open19.UPSTREAM, f"OpenSolver is at {head}, expected {b.open19.UPSTREAM}"
    b.open19.source_check(args.opensolver.resolve())
    if args.command == "audit":
        return audit(args, b)
    assert args.out and args.base_root and args.base_bin, "run needs --out, --base-root and --base-bin"
    return run(args, b)


if __name__ == "__main__":
    sys.exit(main())
