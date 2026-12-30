"""Play additional public 2026 policies in the official MIT engine."""

import argparse
from hashlib import sha256
from importlib import metadata
import json
from pathlib import Path
import pickletools
import random
import runpy
import socket
import sys
import tempfile
import urllib.request

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import match as protocol
import sources

PINS = json.loads((HERE / "pins.json").read_text())


def check_table(raw):
    allowed = set("FRAME MEMOIZE MARK LONG_BINGET EMPTY_LIST SHORT_BINUNICODE "
                  "BINFLOAT BININT2 BINGET PROTO STOP APPENDS SETITEMS TUPLE "
                  "EMPTY_DICT BININT1".split())
    for op, _, _ in pickletools.genops(raw):
        if op.name not in allowed:
            raise ValueError("unexpected table opcode " + op.name)


def prepare(cache, ids, stage=None, download=False):
    sources.prepare(cache, [], stage=stage, download=download)
    for key in ids:
        pin = PINS[key]
        for name, digest in pin["files"].items():
            path = cache / key / name
            if download and not path.exists():
                url = f"https://raw.githubusercontent.com/{pin['repo']}/{pin['commit']}/{name}"
                print(url)
                with urllib.request.urlopen(url, timeout=45) as f:
                    raw = f.read()
            else:
                raw = path.read_bytes()
            if sha256(raw).hexdigest() != digest:
                raise ValueError(f"source digest mismatch for {path}")
            if name.endswith(".pkl"):
                check_table(raw)
            if download and not path.exists():
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("xb") as f:
                    f.write(raw)
            if stage:
                dest = stage / key / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(raw)


def worker(root, fd, index, mode, seed):
    if index == "riffle":
        return protocol.worker(root, fd, index, mode, seed)
    seed = int(seed)
    sys.path.insert(0, str(root / "0/python_skeleton"))
    from skeleton.runner import Runner
    random.seed(seed)
    protocol.seed_decks(protocol.seed_for(seed, "samples"))
    filename = next(p for p in PINS[index]["files"] if p.endswith("player.py"))
    src = root / index / filename
    sys.path.insert(0, str(src.parent))
    player = runpy.run_path(str(src))["Player"]()
    if index == "9":
        player.rng.seed(seed)
    elif not player.preflop_table:
        raise RuntimeError("failed to load Camello's preflop table")
    if index == "10" and (player.cfr.iterations != 10_000_064 or player.cfr.num_nodes != 280_413
                          or len(player.cfr.nodes) != player.cfr.num_nodes):
        raise RuntimeError("unexpected Camello CFR training data")
    with socket.socket(fileno=int(fd)) as sock, sock.makefile("rw") as io:
        Runner(player, io).run()
    if index == "10":
        # Read the player's own counters only once the runner has exited.
        (root / "cfr-counts.json").write_text(json.dumps({
            "hits": player.cfr_hits,
            "misses": player.cfr_misses,
        }))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--ids", nargs="+", choices=list(PINS), default=list(PINS))
    parser.add_argument("--seed", type=int, default=15001)
    parser.add_argument("--pairs", type=int, default=1)
    parser.add_argument("--modes", nargs="+", choices=["match", "chips", "guard", "lowest", "uniform",
                                      "risk", "reply", "reply-chips", "risk-chips", "finish", "line", "horizon", "blend", "trained", "trained-chips", "hybrid", "selective"], default=["match"])
    parser.add_argument("--fetch", action="store_true")
    parser.add_argument("--metrics", action="store_true",
                        help="record Linux bot RSS and price counters after each match")
    args = parser.parse_args()
    if args.pairs < 1:
        parser.error("provide at least one pair")
    if metadata.version("pkrbot") != "1.0.4":
        parser.error("install pkrbot==1.0.4")
    if args.fetch:
        prepare(args.cache, args.ids, download=True)
        return
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        prepare(args.cache, args.ids, stage=root)
        protocol.build(root, args.modes)
        if args.metrics:
            if not Path("/proc/self/status").is_file():
                parser.error("--metrics requires Linux /proc/self/status")
            (root / "measure").touch()
        # Direct the existing runner's subprocess launcher to this worker.
        protocol.HERE = HERE
        sys.path.insert(0, str(root / "0"))
        import engine
        for seed in range(args.seed, args.seed + args.pairs):
            digest = None
            for mode in args.modes:
                for opponent in args.ids:
                    for seat in (0, 1):
                        row = protocol.play(engine, root, opponent, mode, seed, seat, True)
                        if args.metrics:
                            metrics = root / "metrics.json"
                            row["metrics"] = json.loads(metrics.read_text())
                            metrics.unlink()
                        if opponent == "10":
                            stats = root / "cfr-counts.json"
                            row["cfr"] = json.loads(stats.read_text())
                            stats.unlink()
                        if digest and row["deals"] != digest:
                            raise RuntimeError("duplicate hand sequence mismatch")
                        digest = row["deals"]
                        print(json.dumps(row, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    if sys.argv[1:2] == ["worker"]:
        worker(Path(sys.argv[2]), *sys.argv[3:])
    else:
        main()
