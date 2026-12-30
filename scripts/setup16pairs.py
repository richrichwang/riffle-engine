"""Isolate setup changes with both solves using the 1.6 preview training code."""

import argparse
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path("research/solver")


def transplant(src, dest, old, new, end):
    original = dest.read_text()
    patch = src.read_text()
    dest.write_text(
        original[: original.index(old)]
        + patch[patch.index(new) : patch.index(end)]
        + original[original.index(end) :]
    )


def make_tree(tree, preview, prepared, compiled):
    shutil.copytree(preview / SOURCE, tree / SOURCE)
    shutil.copytree(preview / "shared", tree / "shared")
    shutil.copy(preview / "package.json", tree / "package.json")
    if prepared:
        wide = SOURCE / "wide.ts"
        river = SOURCE / "river.ts"
        transplant(
            ROOT / wide, tree / wide, "function makeFrames(",
            "// All public frames", "/** Compact alternating",
        )
        transplant(
            ROOT / river, tree / river, "type SortedHands =",
            "// Many private hands", "export type Solution =",
        )
        shutil.copy(ROOT / SOURCE / "symmetry.ts", tree / SOURCE / "symmetry.ts")
    if compiled:
        shutil.copy(preview / "tsconfig.json", tree / "tsconfig.json")
        subprocess.run(
            [ROOT / "node_modules/.bin/tsc", "-p", SOURCE], check=True, cwd=tree,
            stdout=subprocess.PIPE,
        )
        return tree / "build/river"
    return tree


def run(args):
    with tempfile.TemporaryDirectory(prefix="setup16-", dir=ROOT) as tmp:
        trees = {
            v: make_tree(Path(tmp) / v, args.preview, v == "prepared", args.compiled)
            for v in ("preview", "prepared")
        }
        command = ["node", "--expose-gc"]
        if not args.compiled:
            command.extend(["--import", "tsx"])
        command.append("scripts/setup16.mjs")
        for game in args.games:
            truth = None
            orders = [("preview", "prepared"), ("prepared", "preview")] * 2
            for i, order in enumerate(orders):
                for variant in order:
                    cmd = command + [trees[variant], game, variant, str(i)]
                    if args.compiled:
                        cmd.append("compiled")
                    row = json.loads(subprocess.check_output(cmd, cwd=ROOT))
                    actual = [row[k] for k in ("ev", "floor", "representatives")]
                    if truth is None:
                        truth = actual
                    if truth != actual:
                        raise RuntimeError(f"Numerical mismatch on {game} in {variant}")
                    print(json.dumps(row, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compiled", action="store_true")
    parser.add_argument("preview", type=Path)
    parser.add_argument("games", nargs="+")
    run(parser.parse_args())
