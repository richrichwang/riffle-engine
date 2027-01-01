"""DEVELOPMENT tool: what a river solve costs and how close it gets, by iteration count.

    python3 competition/search25/profile.py KERNEL.so [--spots 40] [--seed 1] [--iterations 20 40 60 100 200]

Random river spots on the stand-in rules: six public cards, a pot drawn from
small to all-in sized, the default tree, uniform ranges with the first
discarder's model off. For each iteration count it prints the mean and worst
exploitability inside the abstract game, as a share of the pot at the start of
the river, and the kernel time. Timings depend on the machine and its load.
"""

import argparse
import ctypes as ct
import os
from pathlib import Path
import random
import statistics as stats
import sys

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parent / "replay24")]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("kernel", type=Path)
    parser.add_argument("--spots", type=int, default=40)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--iterations", type=int, nargs="+", default=[20, 40, 60, 100, 200])
    args = parser.parse_args(argv)
    import replay
    player, _, _ = replay.setup(HERE.parent, args.kernel, HERE.parent / "replay24" / "standin")
    from search25 import model
    model.Search(player.kernel, player.IDS, 1)
    rng = random.Random(args.seed)
    spots = []
    for _ in range(args.spots):
        cards = rng.sample(sorted(player.IDS.values()), 8)
        paid = rng.choice((2, 4, 8, 15, 30, 60, 100, 160, 250, 330))
        spots.append((cards[:6], cards[6:], paid, model.Tree(paid, 400 - paid)))
    print(f"{len(spots)} spots, nodes per tree: mean {stats.mean(len(s[3].rows) for s in spots):.1f}, "
          f"most {max(len(s[3].rows) for s in spots)}")
    print("iterations  exploitability % of pot (mean, median, worst)   kernel ms (mean, worst)   us per iteration-node")
    for count in args.iterations:
        found, clock, unit = [], [], []
        for board, hero, paid, tree in spots:
            flat = tree.flat()
            out = (ct.c_double * (model.HEADER + len(tree.rows) * model.MAX_ACTIONS))()
            for flags in (0, 1):        # time it without the measurement, then measure
                code = player.kernel.search_river(
                    (ct.c_int * 6)(*board), (ct.c_int * 2)(*hero), 1, (ct.c_double * 4)(0., 0., .1, .1),
                    (ct.c_double * 40)(*[1.] * 40), (ct.c_int * len(flat))(*flat), len(tree.rows), count, 6e4,
                    flags, out)
                if code != count:
                    raise SystemExit(f"kernel answered {code}")
                if not flags:
                    clock.append(out[1])
                    unit.append(out[1] * 1000 / count / len(tree.rows))
            found.append(100 * out[2] / (2 * paid))
        print(f"{count:10d}  {stats.mean(found):8.3f} {stats.median(found):8.3f} {max(found):8.3f}"
              f"   {stats.mean(clock):8.2f} {max(clock):8.2f}   {stats.mean(unit):6.2f}")


if __name__ == "__main__":
    for name in list(os.environ):
        if name.startswith("RIFFLE_"):
            del os.environ[name]
    main()
