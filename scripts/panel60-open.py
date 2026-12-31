#!/usr/bin/env python3
"""OpenSolver arm of the solver panel (plan section 4). Linux only.

    python3 scripts/panel60-open.py audit TREES.json SOURCE --open-bin SOLVER --candidate-bin BIN
    python3 scripts/panel60-open.py run   TREES.json SOURCE --open-bin SOLVER --out DIR \\
        --base-root V300_SOURCE --base-bin V300_BINARY --candidate-bin BIN [--ids A,B] [--repeats 5]
        [--measure-panel] [--protocols fixed,timed]

SOURCE is a checkout of weston/OpenSolver at the pinned commit. Its commit
and source fingerprint are checked before anything runs; both constants are
read from scripts/open19.py. SOLVER is the unmodified binary built from it:

    make -C SOURCE -j4 CXX=g++ solver

audit  One update of uniform play on every OpenSolver tree, before any
       measurement. OpenSolver builds its tree from the cumulative wager
       lines; every child of every decision on a sample runout must match
       the tree derived from those lines, Riffle's street-menu tree must
       offer the same actions at every decision, the ranges must match hand
       by hand, and both seat values and both best-response values must
       agree with Riffle within 0.002 chips. A tree that fails goes to the
       reserve list; nothing else may replace a tree.
run    32 flop and 48 turn updates, then 3 s and 1 s clocks, four workers,
       five repeats with the order of the three solvers rotated. One NDJSON
       row per observation in DIR/raw.ndjson, same layout as the rows of
       scripts/panel60-run.mjs. Crashes, timeouts and kills are rows too.

OpenSolver stops itself: "go N steps" or "go T seconds", with the time left
after setup. Its strategy is exported and scored afterwards by
`panel60-run.mjs score --open-bin SOLVER`.

Node is started as $NODE_TS (default "node --import tsx").
"""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shlex
import subprocess
import sys
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
ORDERS = [[0, 1, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0], [1, 0, 2], [0, 2, 1]]
NAMES = ["v3.0.0", "candidate", "peer"]
NODE = shlex.split(os.environ.get("NODE_TS", "node --import tsx"))
ENV = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LC_ALL": "C"}


def pins():
    """The pinned commit, file list and fingerprint, read from scripts/open19.py without running it."""
    text = (ROOT / "scripts/open19.py").read_text()
    commit = re.search(r'^UPSTREAM = "([0-9a-f]{40})"', text, re.M)[1]
    names = re.search(r'for name in """(.*?)"""', text, re.S)[1].split()
    fingerprint = re.search(r'hexdigest\(\) != "([0-9a-f]{64})"', text)[1]
    return commit, ["Makefile", *("src/" + n for n in names), "tests/pio_compare/bench_flop.txt"], fingerprint


def source_check(directory):
    commit, files, fingerprint = pins()
    head = subprocess.run(["git", "-C", str(directory), "rev-parse", "HEAD"], text=True, stdout=subprocess.PIPE, check=True).stdout.strip()
    assert head == commit, f"OpenSolver is at {head}, expected {commit}"
    payload = "".join(hashlib.sha256((directory / f).read_bytes()).hexdigest() + "  " + f + "\n" for f in files)
    assert hashlib.sha256(payload.encode()).hexdigest() == fingerprint, "OpenSolver source fingerprint differs"
    return commit


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def cpu():
    lines = Path("/proc/cpuinfo").read_text().splitlines()
    name = next((s.split(":", 1)[1].strip() for s in lines if s.startswith("model name")), None)
    return name or platform.machine()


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


def commands(g, threads):
    return ["set_range OOP " + g["oop"], "set_range IP " + g["ip"], "set_board " + g["board"].replace(" ", ""),
            f"set_pot 0 0 {g['pot']}", f"set_eff_stack {g['stack']}",
            *["add_line " + " ".join(map(str, line)) for line in g["lines"]],
            f"set_threads {threads}", "build_tree", "node_count", "set_info_freq 1000000"]


def run_open(binary, g, threads, mode, audit_keys=None, limit=600):
    """One OpenSolver solve in a fresh process. The clock starts before the tree is described."""
    with subprocess.Popen([str(binary)], text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=ENV, cwd=Path(binary).parent) as proc:
        watchdog = threading.Timer(limit, proc.kill)
        watchdog.start()

        def send(*lines):
            proc.stdin.write("\n".join(lines) + "\n")
            proc.stdin.flush()

        def until(marker):
            result = []
            for line in proc.stdout:
                row = line.rstrip()
                if row == marker:
                    return result
                if re.search("ERROR|failed|too long", row, re.I):
                    raise ValueError(row)
                result.append(row)
            raise EOFError(marker)

        try:
            send("show_version", "is_ready")
            assert until("is_ready ok!")[-1].startswith("OpenSolver")
            start = time.monotonic_ns()
            send(*commands(g, threads), "is_ready")
            ready = until("is_ready ok!")
            setup = (time.monotonic_ns() - start) / 1e6
            assert "build_tree ok!" in ready and "set_threads ok!" in ready
            if mode == "timed":
                left = g["budgetMs"] - setup
                go = f"go {max(left, 0) / 1000:.9f} seconds"
            else:
                go = f"go {1 if mode == 'audit' else g['iterations']} steps"
            send(go, "wait_for_solver", "show_iters", "is_ready")
            result = until("wait_for_solver ok!")
            elapsed = (time.monotonic_ns() - start) / 1e6
            iterations = int(until("is_ready ok!")[-1])
            stop = next((x for x in result if x.startswith("SOLVER: stopped")), "")
            if mode != "timed":
                assert iterations == (1 if mode == "audit" else g["iterations"]), f"stopped at {iterations} updates: {stop}"
            peak = int(re.search(r"VmHWM:\s+(\d+) kB", Path(f"/proc/{proc.pid}/status").read_text())[1])

            def value(key):
                return float(next(x for x in result if x.startswith(key + ": ")).split(": ")[1])

            out = {"iterations": iterations, "setup": setup, "clock": setup + 1000 * value("running time"), "elapsed": elapsed,
                   "peakKiB": peak, "ev": [value("EV OOP"), value("EV IP")],
                   "floorEV": [g["pot"] - value("IP's MES"), g["pot"] - value("OOP's MES")],
                   "exploitability": value("Exploitable for"), "stop": stop.removeprefix("SOLVER: stopped ").strip("()")}
            if audit_keys is not None:
                send("show_hand_order", "show_range OOP r:0", "show_range IP r:0", "is_ready")
                order, *ranges = until("is_ready ok!")
                order = ["".join(sorted((h[:2], h[2:]))) for h in order.split()]
                assert len(set(order)) == 1326 and len(ranges) == 2
                out["ranges"] = []
                for line in ranges:
                    weights = list(map(float, line.split()))
                    assert len(weights) == len(order)
                    out["ranges"].append({h: w for h, w in zip(order, weights) if w})
                for key, expected in audit_keys.items():
                    send("show_children " + key, "is_ready")
                    answer = "\n".join(until("is_ready ok!"))
                    children = re.findall(r"child \d+:\n(\S+)\n(\S+)", answer)
                    assert children == [(key + ":" + tag, kind) for tag, kind in expected.items()], key
            proc.stdin.close()
            assert proc.wait(timeout=30) == 0
            return out
        finally:
            watchdog.cancel()
            if proc.poll() is None:
                proc.kill()


def riffle(request, limit):
    """One Riffle solve in a fresh process, through the shared Node worker."""
    start = time.monotonic_ns()
    try:
        child = subprocess.run([*NODE, "scripts/panel60-run.mjs", "observe"], cwd=ROOT, text=True,
                               input=json.dumps(request), stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=limit,
                               env={**os.environ, "OMP_NUM_THREADS": str(request["threads"])})
    except subprocess.TimeoutExpired:
        return {"status": "timeout", "endToEndMs": (time.monotonic_ns() - start) / 1e6}
    end = (time.monotonic_ns() - start) / 1e6
    if child.returncode:
        memory = any(x in child.stderr for x in ("bad_alloc", "Cannot allocate", "out of memory")) or child.returncode == -9
        text = [x for x in child.stderr.splitlines() if re.match("[A-Za-z]", x) and not x.startswith(("Node.js", "node:"))][:3]
        return {"status": "oom" if memory else "crash", "endToEndMs": end, "error": " | ".join(text)[:400]}
    return {"status": "ok", "endToEndMs": end, **json.loads(child.stdout.strip().splitlines()[-1])}


def opensolver(binary, tree, mode, limit):
    start = time.monotonic_ns()
    took = lambda: (time.monotonic_ns() - start) / 1e6
    try:
        out = run_open(binary, game(tree), tree["threads"], mode, limit=limit)
    except EOFError as error:  # the process ended early: killed by the watchdog, by the kernel, or crashed
        late = took() >= 1000 * limit
        return {"status": "timeout" if late else "crash", "endToEndMs": took(), "error": "output ended before " + str(error)}
    except Exception as error:  # a peer failure is a result, not a reason to stop the panel
        return {"status": "crash", "endToEndMs": took(), "error": repr(error)[:400]}
    return {"status": "ok", "endToEndMs": took(), **out}


def finish(tree, protocol, result):
    if result["status"] != "ok":
        return {k: result[k] for k in ("status", "endToEndMs", "error") if k in result}
    return {"status": "ok", "iterations": result["iterations"], "setupMs": result["setup"], "clockMs": result["clock"],
            "elapsedMs": result["elapsed"], "endToEndMs": result["endToEndMs"], "peakKiB": result["peakKiB"],
            "overrun": result["clock"] / tree["budgetMs"] - 1 if protocol == "timed" else None,
            "workers": result.get("threads", tree["threads"]), **({"stop": result["stop"]} if "stop" in result else {}),
            "self": {"ev": result["ev"], "floorEV": result["floorEV"], "exploitability": result["exploitability"]}}


def load(path, ids):
    data = json.loads(Path(path).read_text())
    trees = [t for t in data["panel"] + data.get("reserve", []) if t["peer"] == "opensolver" and (not ids or t["id"] in ids)]
    assert trees, "no OpenSolver trees selected"
    return data, trees


def audit(args):
    data, trees = load(args.trees, args.ids)
    failed = 0
    for tree in trees:
        try:
            g = game(tree)
            branches, paths, menus, counts = derive(g)
            assert counts[-len(tree["shape"]["decisions"]):] == tree["shape"]["decisions"], "decision counts"
            o = run_open(args.open_bin.resolve(), g, 1, "audit", branches)
            assert abs(sum(o["ev"]) - g["pot"]) < 0.002 and o["iterations"] == 1
            assert abs((g["pot"] - sum(o["floorEV"])) / 2 - o["exploitability"]) < 0.002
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


def run(args, commit):
    data, trees = load(args.trees, args.ids)
    if data["purpose"] == "panel" and not args.measure_panel:
        sys.exit("This is the frozen panel. Pass --measure-panel to run solvers on it.")
    cpus = sorted(os.sched_getaffinity(0))
    assert len(cpus) >= 4, "four workers need four CPUs"
    quota = Path("/sys/fs/cgroup/cpu.max")
    peer = args.open_bin.resolve()
    engines = {"v3.0.0": {"engine": "riffle", "root": str(args.base_root.resolve()), "binary": str(args.base_bin.resolve())},
               "candidate": {"engine": "riffle", "root": str(ROOT), "binary": str(args.candidate_bin.resolve())}}
    hashes = {"v3.0.0": digest(args.base_bin), "candidate": digest(args.candidate_bin), "peer": "OpenSolver@" + commit + " " + digest(peer)}
    host = {"cpu": cpu(), "cpus": cpus, "cpuQuota": quota.read_text().strip() if quota.exists() else None,
            "platform": "linux", "arch": platform.machine()}
    args.out.mkdir(parents=True, exist_ok=True)
    raw = args.out / "raw.ndjson"
    done = set()
    if raw.exists():
        for line in raw.read_text().splitlines():
            r = json.loads(line)
            done.add((r["tree"], r["protocol"], r["repeat"], r["engine"]))
    trees_digest = digest(args.trees)
    protocols = args.protocols.split(",")
    assert protocols and set(protocols) <= {"fixed", "timed"}, "protocols are fixed and timed"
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
                        limit = max(120, 0.06 * tree["budgetMs"])
                        if name == "peer":
                            result = opensolver(peer, dict(tree, budgetMs=tree["budgetMs"]), protocol, limit)
                        else:
                            result = riffle({**engines[name], "config": tree["config"], "iterations": tree["iterations"],
                                             "budgetMs": budget, "threads": tree["threads"]}, limit)
                        row = {"kind": "observation", "tree": tree["id"], "peer": tree["peer"], "street": tree["street"],
                               "protocol": protocol, "engine": name, "pot": tree["config"]["pot"], "threads": tree["threads"],
                               "targetIterations": tree["iterations"], "budgetMs": budget, "repeat": repeat, "order": order,
                               "position": position, **finish(tree, protocol, result), "binarySha256": hashes[name],
                               "treesSha256": trees_digest, "purpose": data["purpose"], "host": host,
                               "at": datetime.datetime.now(datetime.timezone.utc).isoformat()}
                        print(json.dumps(row), file=log, flush=True)
                        note = f"{row['iterations']} updates, clock {row['clockMs']:.0f} ms" if row["status"] == "ok" else row.get("error", "")
                        print(tree["id"], protocol, "repeat", repeat, name + ":", row["status"], note, file=sys.stderr, flush=True)
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["audit", "run"])
    parser.add_argument("trees", type=Path)
    parser.add_argument("opensolver", type=Path, help="source checkout at the pinned commit")
    parser.add_argument("--open-bin", type=Path, required=True, help="the solver binary built from that checkout")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--base-root", type=Path)
    parser.add_argument("--base-bin", type=Path)
    parser.add_argument("--candidate-bin", type=Path, required=True)
    parser.add_argument("--ids", type=lambda s: set(s.split(",")))
    parser.add_argument("--repeats", type=int, default=5)
    parser.add_argument("--measure-panel", action="store_true")
    parser.add_argument("--protocols", default="fixed,timed", help="fixed, timed or both")
    args = parser.parse_args()
    if platform.system() != "Linux":
        sys.exit("The OpenSolver arm needs Linux (peak memory is read from /proc).")
    commit = source_check(args.opensolver.resolve())  # pinned revision and fingerprint, before anything runs
    if args.command == "audit":
        return audit(args)
    assert args.out and args.base_root and args.base_bin, "run needs --out, --base-root and --base-bin"
    return run(args, commit)


if __name__ == "__main__":
    sys.exit(main())
