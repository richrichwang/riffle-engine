"""The DEVELOPMENT screening matrix: the complete bots the development screen compares.

    python3 competition/dev24/matrix.py CACHE --books DIR --book q0.h4.bin --book q15.h4.bin \\
        --generator-seed G --log dev.ndjson --work WORK --jobs 4
    python3 competition/dev24/matrix.py ... --list      # print the policies and the match count, play nothing
    python3 competition/screen.py summary dev.ndjson    # the tables and the selection

Development only. It plays development deal seeds, never a confirmation seed of
the same generator seed, and its log supports no claim about playing strength.

The matrix is every combination of
  mode and book   ensemble with its shipped calibrated book; candidate and candidate-priced
                  with each --book (a signed feature-mode-0 book in --books);
  translation     RIFFLE_TRANSLATE_BP: 0, the exact fallback, and each bounded
                  translation in --bounds (default 50, 150 and 400 basis points);
  lead protection RIFFLE_LEAD_PROTECTION: on and off;
plus match, the incumbent, and match with lead protection off (match reads no table,
so translation does not apply to it). Two books give 42 policies.

Opponents: the pinned public opponents 4 and 5 and the four scripted development
opponents of opponents.py. Each policy plays each opponent from both seats on each
of --count development seeds (default 20): 42 x 6 x 2 x 20 = 10,080 matches.

Labels: match, ens, cand-<book>, candp-<book>, then -t<bound> for a translation
bound and -nolp for lead protection off. <book> is the file name up to its first dot.

The command is a thin front for screen.py: rerun it unchanged to resume, and a
changed book, bound, opponent, seed list or code revision is a refusal there.
"""
import argparse
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import opponents                                                   # noqa: E402

BOUNDS = (50, 150, 400)
PUBLIC = ("4", "5")
ARMS = (("candidate", "cand"), ("candidate-priced", "candp"))


def policies(books, bounds=BOUNDS):
    """[(label, mode, book file or None, env)] in a fixed order, the incumbent first."""
    bounds = [0, *bounds]
    if any(type(b) is not int or not 0 < b <= 5000 for b in bounds[1:]) or len(set(bounds)) != len(bounds):
        raise ValueError("translation bounds are distinct whole numbers within 1..5000")
    short = [Path(book).name.split(".")[0] for book in books]
    if len(set(short)) != len(short) or not all(name.isalnum() for name in short):
        raise ValueError("book file names must differ before their first dot")
    arms = [("match", "match", None, False), ("ensemble", "ens", None, True)]
    arms += [(mode, f"{tag}-{name}", book, True) for name, book in zip(short, books) for mode, tag in ARMS]
    out = []
    for mode, base, book, translates in arms:
        for bound in bounds if translates else [0]:
            for protected in (True, False):
                env = {}
                if bound:
                    env["RIFFLE_TRANSLATE_BP"] = str(bound)
                if not protected:
                    env["RIFFLE_LEAD_PROTECTION"] = "0"
                out.append((base + (f"-t{bound}" if bound else "") + ("" if protected else "-nolp"), mode, book, env))
    return out


def arguments(args):
    """The screen.py command line for this matrix."""
    out = ["run", str(args.cache), "--books", str(args.books), "--generator-seed", str(args.generator_seed),
           "--first", str(args.first), "--count", str(args.count), "--hands", str(args.hands), "--name", args.name]
    for label, mode, book, env in policies(args.book, args.bounds):
        out += ["--policy", f"{label}={mode}"]
        if book:
            out += ["--book", f"{label}:RIFFLE_CANDIDATE={Path(book).name}"]
        for name, value in env.items():
            out += ["--env", f"{label}:{name}={value}"]
    out += ["--opponents", *args.opponents, "--log", str(args.log), "--work", str(args.work), "--jobs", str(args.jobs)]
    if args.limit is not None:
        out += ["--limit", str(args.limit)]
    if args.live_dir:
        out += ["--live-dir", str(args.live_dir)]
    return out + ["--allow-dirty"] * args.allow_dirty


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("cache", type=Path, help="the verified MIT cache (sources.py)")
    parser.add_argument("--books", type=Path, required=True, help="the directory the books are in")
    parser.add_argument("--book", action="append", required=True, metavar="FILE",
                        help="a signed feature-mode-0 book in --books; repeat for each")
    parser.add_argument("--generator-seed", type=int, required=True,
                        help="the generator seed the confirmation plan will be written with")
    parser.add_argument("--first", type=int, default=0)
    parser.add_argument("--count", type=int, default=20, help="development seeds; default 20")
    parser.add_argument("--bounds", type=int, nargs="*", default=list(BOUNDS),
                        help="bounded-translation settings in basis points; default 50 150 400")
    parser.add_argument("--opponents", nargs="+", default=[*PUBLIC, *opponents.BOTS])
    parser.add_argument("--hands", type=int, default=1000)
    parser.add_argument("--name", default="development screening matrix")
    parser.add_argument("--log", type=Path, required=True)
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--limit", type=int)
    parser.add_argument("--live-dir", type=Path)
    parser.add_argument("--allow-dirty", action="store_true")
    parser.add_argument("--list", action="store_true", help="print the policies and the match count, play nothing")
    args = parser.parse_args(argv)
    try:
        chosen = policies(args.book, args.bounds)
        command = arguments(args)
    except ValueError as error:
        parser.error(str(error))
    matches = len(chosen) * len(args.opponents) * 2 * args.count
    if args.list:
        for label, mode, book, env in chosen:
            print(f"{label:24} {mode:17} {Path(book).name if book else '-':16} "
                  + " ".join(f"{k}={v}" for k, v in env.items()))
        print(f"DEVELOPMENT matrix: {len(chosen)} policies x {len(args.opponents)} opponents x 2 seats x "
              f"{args.count} seeds = {matches:,} matches of {args.hands:,} hands")
        return 0
    print(f"DEVELOPMENT matrix: {len(chosen)} policies, {matches:,} matches", file=sys.stderr, flush=True)
    import screen
    return screen.main(command)


if __name__ == "__main__":
    sys.exit(main())
