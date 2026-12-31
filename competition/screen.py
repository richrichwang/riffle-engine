"""DEVELOPMENT screening of competition policies. Not the confirmation, never evidence for promotion.

Plays any number of labelled policies against the public opponents on development
deal seeds, with the confirmation runner's machinery: one process per match, one
row per match including failures, resumable. Every row and the log's header carry
stage "development". paired.py reads such a log as EXPLORATORY and no registered
plan accepts it: a plan's seeds, stage and hash all differ.

The seeds are development seeds FIRST .. FIRST+COUNT-1 of one generator seed
(seeds.py). That stream cannot contain a confirmation seed of the same generator,
so use here the generator seed the confirmation plan will be written with.

    python3 competition/screen.py CACHE --books DIR --generator-seed G --first 0 --count 8 \\
        --policy match=match --policy ens=ensemble --policy q0=candidate \\
        --book q0:RIFFLE_CANDIDATE=q0.h4.bin --log dev.ndjson --work WORK --jobs 2
    python3 competition/paired.py dev.ndjson --pair q0 match --pair ens match

--policy LABEL=MODE names a policy, --book LABEL:VARIABLE=FILE gives it a book from
the --books directory (pinned by the digest found there on the first run) and
--env LABEL:NAME=VALUE any other variable. Rerun the same command to resume: a
changed policy, book, seed list or code revision is a refusal.
"""

import argparse
from pathlib import Path
import sys

import confirm
import paired
import seeds as seed_lists


def labelled(items, what):
    """LABEL:NAME=VALUE arguments as {label: {name: value}}."""
    out = {}
    for item in items or []:
        label, sep, rest = item.partition(":")
        name, eq, value = rest.partition("=")
        if not (sep and eq and label and name and value) or name in out.setdefault(label, {}):
            raise ValueError(f"{what} takes LABEL:NAME=VALUE once per name, not {item!r}")
        out[label][name] = value
    return out


def design(args):
    modes = confirm.pairs(args.policy, "--policy")
    books, env = labelled(args.book, "--book"), labelled(args.env, "--env")
    strangers = sorted((set(books) | set(env)) - set(modes))
    if strangers:
        raise ValueError(f"--book or --env names a label without a --policy: {', '.join(strangers)}")
    if len(modes) < 2:
        raise ValueError("screening compares at least two policies")
    policies = {label: dict(mode=mode, env=env.get(label, {}),
                            books={variable: confirm.book_entry(args.books / file)
                                   for variable, file in sorted(books.get(label, {}).items())})
                for label, mode in modes.items()}
    chosen = seed_lists.development(args.generator_seed, args.count, args.first)
    held_back = set(seed_lists.take(args.generator_seed, "confirmation", seed_lists.RESERVED))
    if set(chosen) & held_back:
        raise ValueError("a development seed equals a confirmation seed")   # seeds.py makes this impossible
    return confirm.screen_design(args.name, policies, args.opponents, chosen, args.hands)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("cache", type=Path, help="the verified MIT cache (sources.py)")
    parser.add_argument("--books", type=Path, required=True)
    parser.add_argument("--generator-seed", type=int, required=True)
    parser.add_argument("--first", type=int, default=0, help="index of the first development seed")
    parser.add_argument("--count", type=int, required=True, help="how many development seeds")
    parser.add_argument("--policy", action="append", metavar="LABEL=MODE", required=True)
    parser.add_argument("--book", action="append", metavar="LABEL:VARIABLE=FILE")
    parser.add_argument("--env", action="append", metavar="LABEL:NAME=VALUE")
    parser.add_argument("--opponents", nargs="+", default=["4", "5"])
    parser.add_argument("--hands", type=int, default=paired.HANDS)
    parser.add_argument("--name", default="development screen")
    parser.add_argument("--log", type=Path, required=True)
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--jobs", type=int, default=1)
    parser.add_argument("--limit", type=int)
    parser.add_argument("--live-dir", type=Path)
    parser.add_argument("--allow-dirty", action="store_true")
    args = parser.parse_args(argv)
    try:
        plan = design(args)
    except (ValueError, OSError) as error:
        parser.error(str(error))

    def say(text):
        print("DEVELOPMENT " + text, file=sys.stderr, flush=True)

    try:
        fingerprint = confirm.verify(plan, args.cache, args.books, args.allow_dirty)
        summary = confirm.run(plan, fingerprint, args.log, args.work, args.cache, args.books, args.jobs,
                              args.limit, args.live_dir, say=say)
    except confirm.Refusal as refusal:
        print(f"REFUSED: {refusal}", file=sys.stderr)
        return 3
    others = [label for label in plan["labels"] if label != "match"]
    if "match" in plan["labels"] and not summary["remaining"]:
        say("exploratory reading: python3 competition/paired.py " + str(args.log)
            + "".join(f" --pair {label} match" for label in others))
    return 0 if not summary["remaining"] else 4


if __name__ == "__main__":
    sys.exit(main())
