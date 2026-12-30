"""One CPU, fresh process per game. See research/solver/open19.md."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

ROOT = Path(__file__).resolve().parent.parent
GAMES = json.loads((ROOT / "research/solver/open19-games.json").read_text())
UPSTREAM = "91580f6b6b0b536d4e92b95d886576ac9a35b680"
CPU = next(s.split(":", 1)[1].strip() for s in Path("/proc/cpuinfo").read_text().splitlines()
           if s.startswith("model name"))


def source_check(directory):
    # Hash just the files present in the source snapshot used for this build.
    files = ["Makefile", *("src/" + name for name in """
        action_tree.cpp action_tree.hpp average_sampling.hpp bfloat_regrets.hpp
        cards.cpp cards.hpp categories.cpp categories.hpp compact_rows.hpp cuda.cpp
        equity.cpp equity.hpp equity_prior.cpp eval.cpp eval.hpp flop_stability.cpp
        flop_stability.hpp flop_table.cl fp16_sums.hpp game.cpp game.hpp gpu.hpp
        gpu_backend.hpp gpu_cuda.h gpu_opencl.h gpu_pack.hpp gpu_solve.cpp main.cpp
        metal.hpp metal_layout.h opencl.cpp parallel.cpp parallel.hpp pfh2h.cpp
        pfh2h.hpp postflop.cl range.cpp range.hpp reach_digits.hpp solver.cpp solver.hpp
        state_transfer.hpp strength_order.hpp triangle_sums.hpp upi.cpp upi.hpp
        upi_nodes.cpp upi_save.cpp upi_smart.cpp version.hpp
    """.split()), "tests/pio_compare/bench_flop.txt"]
    payload = "".join(hashlib.sha256((directory / f).read_bytes()).hexdigest() + "  " + f + "\n"
                      for f in files)
    if hashlib.sha256(payload.encode()).hexdigest() != "820b97b3b07832dcbae97bb843659917cdb371188436852b206caa40ab6a21f5":
        raise ValueError(f"Unexpected source checkout. Use weston/OpenSolver at {UPSTREAM}")
    benchmark = (directory / "tests/pio_compare/bench_flop.txt").read_text().splitlines()
    expected = commands(GAMES[0]) + ["go 60 steps", "wait_for_solver", "solver_time", "calc_results"]
    assert expected == [l for l in benchmark if l and not l.startswith("#")]


def commands(game):
    return [
        "set_range OOP " + game["oop"], "set_range IP " + game["ip"],
        "set_board " + game["board"].replace(" ", ""), f"set_pot 0 0 {game['pot']}",
        f"set_eff_stack {game['stack']}",
        *["add_line " + " ".join(map(str, line)) for line in game["lines"]],
        "set_threads 1", "build_tree", "node_count", "set_info_freq 1000000",
    ]


def solve(binary, directory, game, mode, variant, trial, threads=1):
    build = commands(game)
    if threads != 1:
        build[build.index("set_threads 1")] = f"set_threads {threads}"
    if variant == "expanded":
        build.insert(0, "set_isomorphism 0 0")
    fixed = 1 if mode == "uniform" else game["iterations"]
    budget = game["budgetMs"] if mode == "timed" else None
    with subprocess.Popen([binary], cwd=directory, text=True, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, env={"PATH": "/usr/bin:/bin"}) as p:
        def send(*lines):
            p.stdin.write("\n".join(lines) + "\n")
            p.stdin.flush()

        def until(end):
            lines = []
            for line in p.stdout:
                line = line.rstrip()
                if line == end:
                    return lines
                if re.search(r"ERROR|failed", line, re.I):
                    raise ValueError(line)
                lines.append(line)
            raise ValueError(f"Stopped before {end} with messages {lines}")

        try:
            send("show_version", "is_ready")
            version = until("is_ready ok!")[-1]
            start = time.monotonic_ns()

            def elapsed():
                return (time.monotonic_ns() - start) / 1e6

            send(*build, "is_ready")
            ready = until("is_ready ok!")
            setup = elapsed()
            assert "build_tree ok!" in ready and "set_threads ok!" in ready
            assert budget is None or budget > setup
            go = f"go {(budget - setup) / 1000:.9f} seconds" if budget else f"go {fixed} steps"
            send(go, "wait_for_solver", "show_iters", "is_ready")
            report = until("wait_for_solver ok!")
            scored = elapsed()
            iters = int(until("is_ready ok!")[-1])
            assert iters > 0 and (budget or iters == fixed)
            peak = int(re.search(r"VmHWM:\s+(\d+) kB", Path(f"/proc/{p.pid}/status").read_text())[1])
            p.stdin.close()
            _, status, usage = os.wait4(p.pid, 0)
            p.returncode = os.waitstatus_to_exitcode(status)
            assert p.returncode == 0
        finally:
            if p.poll() is None:
                p.kill()

    def value(k):
        return float(next(s for s in report if s.startswith(k + ": ")).split(": ")[1])

    ev = [value("EV OOP"), value("EV IP")]
    best = [value("OOP's MES"), value("IP's MES")]
    gap = value("Exploitable for")
    clock = setup + 1000 * value("running time")
    assert abs(sum(ev) - game["pot"]) < 0.002
    assert abs((sum(best) - game["pot"]) / 2 - gap) < 0.002
    assert not budget or clock >= budget - 0.501
    assert clock < scored + 0.501
    nodes = ready[ready.index("build_tree ok!") + 1:ready.index("set_info_freq ok!")]
    return dict(engine="OpenSolver", upstream=UPSTREAM, version=version, cpu=CPU,
                binarySha256=hashlib.sha256(binary.read_bytes()).hexdigest(),
                id=game["id"], trial=trial, variant=variant, mode=mode,
                budgetMs=budget, iterations=iters, setupMs=setup, clockMs=clock, scoredMs=scored,
                peakKiB=max(peak, usage.ru_maxrss), processCpuMs=1000*(usage.ru_utime+usage.ru_stime),
                ev=ev, bestResponse=best, exploitability=gap, nodeCount=nodes, report=report)


def audit(directory, game):
    """Check the entire action menu on a representative sequence of public cards."""
    menus = {}
    for line in game["lines"]:
        for i, total in enumerate(line):
            if total > (line[i - 1] if i else 0):
                menus.setdefault(tuple(line[:i]), set()).add(total)
    sample = ["2c", "3c"][:5 - len(game["board"].split())]
    assert set(sample).isdisjoint(game["board"].split())
    decisions = {}

    def visit(key, path, depth, player, paid, owed):
        children = {}
        decisions[key] = children

        def decision(action, total):
            children[action] = ["OOP_DEC", "IP_DEC"][1 - player]
            visit(key + ":" + action, path + (total,), depth, 1 - player, owed, total)

        for total in sorted(menus.get(path, set()), reverse=True):
            decision(f"b{total}", total)
        if paid == owed and player == 0:
            decision("c", owed)
        elif depth < len(sample) and owed < game["stack"]:
            children["c"] = "SPLIT_NODE"
            visit(key + ":c:" + sample[depth], path + (owed,), depth + 1, 0, owed, owed)
        else:
            children["c"] = "END_NODE"
        if owed > paid:
            children["f"] = "END_NODE"

    visit("r:0", (), 0, 0, 0, 0)
    queries = commands(game) + ["show_hand_order", "show_range OOP r:0", "show_range IP r:0",
                                "calc_results", "is_ready"]
    for key in decisions:
        queries += ["show_children " + key, "is_ready"]
    output = subprocess.run([directory / "solver"], cwd=directory, timeout=30,
                            input="\n".join(queries) + "\n", text=True, capture_output=True,
                            env={"PATH": "/usr/bin:/bin"}, check=True).stdout
    header, *menus, trailer = output.split("is_ready ok!\n")
    assert not trailer.strip() and len(menus) == len(decisions)
    for (key, expected), response in zip(decisions.items(), menus):
        children = re.findall(r"child \d+:\n(\S+)\n(\S+)", response)
        assert children == [(key + ":" + action, kind) for action, kind in expected.items()], response
    order, oop, ip, *result = header.split("set_info_freq ok!\n")[1].splitlines()
    order = order.split()
    assert len(order) == 1326
    hashes, counts = [], []
    for line in [oop, ip]:
        weights = line.split()
        assert len(weights) == 1326 and set(weights) <= {"0", "1"}
        hands = sorted("".join(sorted([h[:2], h[2:]])) for h, w in zip(order, weights) if w == "1")
        counts.append(len(hands))
        hashes.append(hashlib.sha256(",".join(hands).encode()).hexdigest())
    return dict(id=game["id"], sample=sample, menus=len(decisions), hands=counts,
                sortedHandsSha256=hashes, beforeTraining=result)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("directory", type=Path, help="OpenSolver source root with built solver")
    ap.add_argument("mode", choices=["uniform", "fixed", "timed", "study", "profile", "audit"])
    ap.add_argument("--game", choices=[g["id"] for g in GAMES])
    ap.add_argument("--controls", type=Path, help="parent of nofast/ and novec/ for profile mode")
    ap.add_argument("--threads", type=int, choices=[1, 4], default=1)
    args = ap.parse_args()
    if len(os.sched_getaffinity(0)) != args.threads:
        ap.error("Use taskset to pin the runner to the requested number of logical CPUs")
    directory = args.directory.resolve()
    source_check(directory)
    games = [g for g in GAMES if not args.game or args.game == g["id"]]
    if args.mode == "audit":
        for game in games:
            print(json.dumps(audit(directory, game), separators=(",", ":")))
        raise SystemExit(0)
    if args.mode == "profile" and args.threads != 1:
        ap.error("profile requires one thread")
    variants = {"default" if args.threads == 1 else "threads4": directory / "solver"}
    if args.mode == "profile":
        if not args.controls:
            ap.error("profile needs --controls")
        games = [GAMES[0]]
        variants.update(expanded=directory / "solver", nofast=args.controls.resolve() / "nofast/solver",
                        novec=args.controls.resolve() / "novec/solver")
    modes = {"study": ["fixed", "timed"], "profile": ["fixed"]}.get(args.mode, [args.mode])
    jobs = [(g, mode, variant, binary) for g in games for mode in modes
            for variant, binary in variants.items()]
    for trial, plan in enumerate([jobs, jobs[::-1]] if args.mode in ("study", "profile") else [jobs], 1):
        for g, mode, variant, binary in plan:
            print(json.dumps(solve(binary, directory, g, mode, variant, trial, args.threads), separators=(",", ":")), flush=True)
