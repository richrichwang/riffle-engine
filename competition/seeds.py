"""Deal seeds for the competition test: one confirmation list, one development stream.

Both come from a single generator seed and never share a value.

    value(i) = first 6 bytes, big-endian, of SHA-256("riffle-seeds/1:<generator>:<stream>:<i>")

A stream is the values for i = 0, 1, 2, ... in order, leaving out any value below
2**32 (every archived log used small seed numbers), any value already taken in
the stream and, for the development stream, each of the first 4,096 values of
the confirmation stream. A confirmation list is a prefix of at most 4,096 values
of its stream, so no development seed can equal a confirmation seed of the same
generator, whatever the two counts are.

    python3 competition/seeds.py --generator-seed G --out-dir DIR [--development 64]

writes confirmation-seeds.json (160 seeds) and development-seeds.json and prints
their SHA-256. It refuses to overwrite either file.
"""

import argparse
import hashlib
import json
from pathlib import Path
import sys

METHOD = "riffle-seeds/1"
FLOOR = 2 ** 32          # smaller numbers are left to earlier, hand-numbered panels
RESERVED = 4096          # confirmation values no development stream may use
CONFIRMATION = 160       # section 6


def value(generator, stream, index):
    text = f"{METHOD}:{generator}:{stream}:{index}"
    return int.from_bytes(hashlib.sha256(text.encode()).digest()[:6], "big")


def take(generator, stream, count, avoid=()):
    """The first `count` values of a stream."""
    if type(generator) is not int or type(count) is not int or count < 0:
        raise ValueError("generator seed and count must be integers, count not negative")
    avoid, found, index = set(avoid), [], 0
    while len(found) < count:
        v = value(generator, stream, index)
        index += 1
        if v >= FLOOR and v not in avoid:
            avoid.add(v)
            found.append(v)
    return found


def confirmation(generator, count=CONFIRMATION):
    if not 0 < count <= RESERVED:
        raise ValueError(f"a confirmation list holds between 1 and {RESERVED} seeds")
    return take(generator, "confirmation", count)


def development(generator, count, first=0):
    """Development seeds first .. first + count - 1 of the generator's development stream."""
    if type(first) is not int or first < 0:
        raise ValueError("first must be a non-negative integer")
    reserved = take(generator, "confirmation", RESERVED)
    found = take(generator, "development", first + count, reserved)[first:]
    if set(found) & set(reserved):     # cannot happen; kept as the stated guarantee
        raise AssertionError("development and confirmation seeds overlap")
    return found


def document(generator, kind, seeds, first=0):
    return dict(schema="riffle-seed-list/1", method=METHOD, generator_seed=generator, stream=kind,
                first=first, count=len(seeds), seeds=seeds)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--generator-seed", type=int, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--confirmation", type=int, default=CONFIRMATION)
    parser.add_argument("--development", type=int, default=64)
    args = parser.parse_args(argv)
    try:
        lists = {"confirmation": confirmation(args.generator_seed, args.confirmation),
                 "development": development(args.generator_seed, args.development)}
    except ValueError as error:
        parser.error(str(error))
    paths = {kind: args.out_dir / f"{kind}-seeds.json" for kind in lists}
    present = [str(path) for path in paths.values() if path.exists()]
    if present:
        parser.error("refusing to overwrite " + ", ".join(present))
    for kind, seeds in lists.items():
        data = (json.dumps(document(args.generator_seed, kind, seeds), indent=1) + "\n").encode()
        with open(paths[kind], "xb") as file:
            file.write(data)
        print(f"{hashlib.sha256(data).hexdigest()}  {paths[kind].name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
