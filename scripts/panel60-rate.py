#!/usr/bin/env python3
"""Time per update, Riffle against OpenSolver, on OpenSolver trees. Linux only.

    python3 scripts/panel60-rate.py TREES.json SOURCE --open-bin SOLVER --candidate-bin BIN --out FILE
        [--base-bin OLD] [--ids A,B] [--threads 1,2] [--repeats 3] [--factor 3]

For each tree and worker count, both solvers run the tree's fixed work N
and then factor x N updates, one fresh process each, in an order that
rotates every repeat. Two numbers per solver follow:

    first      clock for N updates, setup removed, divided by N
    marginal   (clock at factor x N  -  clock at N) / ((factor - 1) x N)

The marginal figure cancels setup and anything else paid once, and
describes the later updates, where a timed run spends most of its clock.
Each ratio compares two processes run back to back in one container, so a
slow machine slows both. It is still a ratio measured on that machine in
that state: record what else was running. Not part of the panel's evidence.
Refuses the frozen panel.

With --base-bin an earlier Riffle build runs in the same rotation as engine
"riffle-base", so one file holds new against old as well as each against
OpenSolver.
"""
import argparse
import importlib.util
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("arm", HERE / "panel60-open.py")
arm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(arm)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("trees", type=Path)
    parser.add_argument("opensolver", type=Path)
    parser.add_argument("--open-bin", type=Path, required=True)
    parser.add_argument("--candidate-bin", type=Path, required=True)
    parser.add_argument("--base-bin", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--ids", type=lambda s: set(s.split(",")))
    parser.add_argument("--threads", default="1,2")
    parser.add_argument("--repeats", type=int, default=3)
    parser.add_argument("--factor", type=int, default=3)
    args = parser.parse_args()
    arm.source_check(args.opensolver.resolve())
    data, trees = arm.load(args.trees, args.ids)
    if data["purpose"] == "panel":
        sys.exit("Not on the frozen panel.")
    done = set()
    if args.out.exists():
        for line in args.out.read_text().splitlines():
            r = json.loads(line)
            done.add((r["tree"], r["threads"], r["repeat"], r["engine"], r["updates"]))
    binaries = {"riffle": args.candidate_bin.resolve()}
    if args.base_bin:
        binaries["riffle-base"] = args.base_bin.resolve()
    cells = [(engine, k) for engine in (*binaries, "opensolver") for k in (1, args.factor)]
    with args.out.open("a") as log:
        for tree in trees:
            for threads in map(int, args.threads.split(",")):
                for repeat in range(1, args.repeats + 1):
                    shift = repeat % len(cells)
                    order = cells[shift:] + cells[:shift]
                    for engine, k in order:
                        updates = k * tree["iterations"]
                        if (tree["id"], threads, repeat, engine, updates) in done:
                            continue
                        if engine in binaries:
                            r = arm.riffle({"engine": "riffle", "root": str(arm.ROOT), "binary": str(binaries[engine]),
                                            "config": tree["config"], "iterations": updates, "budgetMs": 0, "threads": threads}, 1200)
                        else:
                            r = arm.opensolver(args.open_bin.resolve(), dict(tree, iterations=updates, threads=threads), "fixed", 1200)
                        row = {"tree": tree["id"], "street": tree["street"], "threads": threads, "repeat": repeat, "engine": engine,
                               "updates": updates, "status": r["status"],
                               **{k2: r[k2] for k2 in ("iterations", "setup", "clock", "elapsed", "exploitability", "peakKiB", "error") if k2 in r}}
                        print(json.dumps(row), file=log, flush=True)
                        print(tree["id"], threads, "workers", engine, updates, r["status"], round(r.get("clock", 0)), "ms", file=sys.stderr, flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
