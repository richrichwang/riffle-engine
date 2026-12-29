"""Controlled discard-flag diagnostic on the public Camello CFR entrant."""
import argparse
from collections import Counter
from importlib import metadata
import json
from pathlib import Path
import random
import runpy
import socket
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from modern15 import match as guest

protocol = guest.protocol


def instrument(player, variant):
    # Change only the two flags the published player passes into its lookup.
    original = player.cfr.get_action_probs
    counts = {s: Counter() for s in (0, 2, 3, 4, 5, 6)}

    def lookup(**kwargs):
        street = kwargs["street"]
        record = counts[street]
        if street >= 4:
            if kwargs["bb_discarded"] == kwargs["sb_discarded"]:
                raise RuntimeError("unexpected original discard flags")
            if variant == "paired":
                kwargs["bb_discarded"] = kwargs["sb_discarded"] = True
        result = original(**kwargs)
        record["hits" if player.cfr._last_lookup_hit else "misses"] += 1
        return result

    player.cfr.get_action_probs = lookup
    return counts


def worker(root, fd, index, mode, seed):
    if index == "riffle":
        return protocol.worker(root, fd, index, mode, seed)
    if index != "10":
        raise ValueError(index)
    sys.path.insert(0, str(root / "0/python_skeleton"))
    from skeleton.runner import Runner
    random.seed(int(seed))
    protocol.seed_decks(protocol.seed_for(int(seed), "samples"))
    src = root / "10/Camello_cfr/player.py"
    sys.path.insert(0, str(src.parent))
    player = runpy.run_path(str(src))["Player"]()
    if (not player.preflop_table or player.cfr.iterations != 10_000_064 or
            player.cfr.num_nodes != 280_413 or len(player.cfr.nodes) != 280_413):
        raise RuntimeError("unexpected Camello strategy data")
    variant = (root / "variant").read_text()
    counts = instrument(player, variant)
    with socket.socket(fileno=int(fd)) as sock, sock.makefile("rw") as io:
        Runner(player, io).run()
    for key, counter in [("hits", player.cfr_hits), ("misses", player.cfr_misses)]:
        if counter != sum(c[key] for c in counts.values()):
            raise RuntimeError("instrumentation disagrees with Camello counters")
    (root / "counts.json").write_text(json.dumps(counts))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--seed", type=int, default=16001)
    parser.add_argument("--pairs", type=int, default=5)
    args = parser.parse_args()
    if metadata.version("pkrbot") != "1.0.4" or args.pairs < 1:
        parser.error("require pkrbot==1.0.4 and at least one seed pair")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        guest.prepare(args.cache, ["10"], stage=root)
        protocol.build(root)
        protocol.HERE = HERE
        sys.path.insert(0, str(root / "0"))
        import engine
        for seed in range(args.seed, args.seed + args.pairs):
            digest = None
            variants = ["published", "paired"]
            for variant in variants if seed % 2 else reversed(variants):
                (root / "variant").write_text(variant)
                for seat in (0, 1):
                    row = protocol.play(engine, root, "10", "match", seed, seat)
                    stats = root / "counts.json"
                    row.update(variant=variant, coverage=json.loads(stats.read_text()))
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
