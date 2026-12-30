"""Offline Python bindings for the bundled Riffle engine. Requires Node.js 24.2+."""
import json
import os
from pathlib import Path
import shutil
import subprocess

__version__ = "3.0.0"
_MODES = {"solve", "exploit", "arena", "flop", "turn", "opponent", "compress", "playbook",
          "verify", "model", "preflop", "chart", "track", "wide", "wide-turn", "menu", "sizing", "river"}


def run(mode, config=None, *, timeout=None, example=False):
    """Run one synchronous analysis, passing private data through stdin."""
    if mode not in _MODES:
        raise ValueError("Unknown Riffle command")
    here = Path(__file__).resolve().parent
    core = here / "core"
    if not core.is_dir():
        core = here.parents[1] / "build" / "river"
    cli = core / "research" / "solver" / "cli.js"
    if not cli.exists():
        raise RuntimeError("Build Riffle with npm run build or install the release wheel")
    node = os.environ.get("RIFFLE_NODE") or shutil.which("node")
    if not node:
        raise RuntimeError("Node.js 24.2 or later is required. Set RIFFLE_NODE to its path.")
    args = [node, str(cli)]
    if mode != "river":
        args.append("--" + mode)
    payload = None
    if example:
        if config is not None:
            raise ValueError("Choose an example or a custom configuration")
        args.append("--example")
    else:
        if config is not None:
            args.append("-")
            payload = json.dumps(config, allow_nan=False)
        args.append("--json")
    proc = subprocess.run(args, input=payload, capture_output=True, encoding="utf-8",
                          timeout=timeout, check=False)
    if proc.returncode:
        raise ValueError(proc.stderr.strip() or "Riffle failed")
    return json.loads(proc.stdout)


def example(mode="solve"):
    return run(mode, example=True)


def solve_river(config, **kwargs):
    return run("solve", config, **kwargs)


def exploit_river(config, **kwargs):
    """Fit a constrained response to local action histories."""
    return run("exploit", config, **kwargs)


def solve_preflop(stack_bb, method="solve", **kwargs):
    return run("preflop", dict(stackBB=stack_bb, method=method, **kwargs))


def compress(config, **kwargs):
    return run("playbook", config, **kwargs)


def verify(config, book):
    return run("verify", {"config": config, "book": book})


def minimum_rules(config, *, time_limit=30):
    """Optional SciPy mixed-integer search for the smallest consecutive protected plan."""
    from .exact import search
    return search(config, time_limit)
