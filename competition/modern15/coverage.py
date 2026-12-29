"""Inspect the pinned Camello strategy and source without executing guest code."""
import argparse
import ast
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import struct

PINS = json.loads(Path(__file__).with_name("pins.json").read_text())["10"]["files"]


def read(cache, name):
    name = "Camello_cfr/" + name
    raw = (cache / "10" / name).read_bytes()
    if sha256(raw).hexdigest() != PINS[name]:
        raise ValueError(f"wrong upstream version for {name}")
    return raw


def inspect(cache):
    # See upstream cpp_cfr.py, _load_binary, version 2. Drop the two 4-double
    # vectors and padding without deserializing the full Python policy.
    raw = read(cache, "cfr_strategy.bin")
    signature, version, iterations, nodes = struct.unpack_from("<IIQQ", raw)
    if (signature, version, iterations, nodes) != (0x544F5353, 2, 10_000_064, 280_413):
        raise ValueError("unexpected strategy header")
    keys = Counter()
    for player, street, _, _, _, history, flags in struct.iter_unpack("<BBHHBBB66x", memoryview(raw)[24:]):
        keys[street, player, history, flags >> 6] += 1
    if sum(keys.values()) != nodes:
        raise ValueError("truncated binary")
    streets = Counter()
    for (street, _, _, flags), count in keys.items():
        streets[street, flags] += count
    print(f"{iterations:,} iterations, {nodes:,} keys")
    print("street, two-bit discard flags, keys")
    for (street, flags), count in sorted(streets.items()):
        print(street, format(flags, "02b"), count)
    if dict(streets) != {(0, 0): 208, (4, 3): 89_651, (5, 3): 105_135, (6, 3): 85_419}:
        raise ValueError("unexpected coverage")
    if any(player == 1 and street == 0 and history == 0 for street, player, history, _ in keys):
        raise ValueError("unexpected empty big-blind history")
    print("Big blind preflop keys with empty history: 0")
    # Show every assignment to a flag. Review them in context in the linked source.
    src = read(cache, "player.py").decode()
    attrs = {"bb_discarded", "sb_discarded"}
    changes = sorted(n.lineno for n in ast.walk(ast.parse(src))
                     if isinstance(n, ast.Attribute) and n.attr in attrs and isinstance(n.ctx, ast.Store))
    print("player.py flag assignments")
    for line in changes:
        print(line, src.splitlines()[line - 1].strip())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    inspect(parser.parse_args().cache)
