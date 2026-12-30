"""Build isolated experimental binaries from an unmodified 2.0.0 export."""
import argparse
import shutil
import subprocess
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

parser = argparse.ArgumentParser()
parser.add_argument("source", type=Path, help="root of an unmodified v2.0 checkout")
parser.add_argument("output", type=Path)
parser.add_argument("--half", action="store_true", help="retain half of the forecast")
parser.add_argument("--guard", action="store_true", help="check every 64 steps")
parser.add_argument("--taper", action="store_true", help="use known-horizon averaging")
args = parser.parse_args()
if args.output.exists():
    parser.error("choose a fresh executable path")
if args.taper and (args.half or args.guard):
    parser.error("the taper ablation uses the original forecast and no checkpoints")

src = args.source / "research" / "solver"
digest = "5a47fdb7a3aa006e88eef79ddcb12f7a2d591fa4c8c9fb37eb1580e9dd18f5dc"
with TemporaryDirectory() as tmp:
    root = Path(tmp)
    (root / "wasm").mkdir()
    for f in ("native.cpp", "wideNative.hpp", "fresh18.hpp", "nativeSimd.hpp", "wasm/river.cpp"):
        shutil.copyfile(src / f, root / f)
    header = root / "wideNative.hpp"
    if sha256(header.read_bytes()).hexdigest() != digest:
        raise SystemExit("This ablation is for v2.0.0 only.")
    s = header.read_text()
    if args.taper:
        s = s.replace("  int t = 0;", "  int t = 0, horizon = 0;")
        s = s.replace("  g.init(b);", "  g.horizon = steps;\n  g.init(b);")
        s = s.replace("avg = std::pow(double(t) / (t + 1), gamma);",
                      "avg = t == horizon ? 1.f : std::pow(double(t) / (t + 1), 2 * gamma + 1)"
                      " * (horizon + 1. - t) / (horizon - t);")
        assert "t == horizon" in s
    elif args.half or not args.guard:
        # g.t counts completed updates before g.step().
        factor = "std::clamp((127 - g.t) / 64.f, 0.f, 1.f)"
        if args.half:
            factor = "(.5f + .5f * " + factor + ")"
        s = s.replace("  do {\n    g.step();",
                      "  const float forecast = g.predict;\n  do {\n"
                      f"    g.predict = forecast * {factor};\n    g.step();")
        assert "forecast *" in s
    if args.guard:
        guard = Path(__file__).with_name("accuracy21-guard.hpp").read_text()
        start = "int run(bool compact = true) {"
        s = s.replace(start, guard + "\n" + start)
        s = s.replace("  double setup = ms();", "  double setup = ms();\n  AccuracyCheckpoints guard;")
        s = s.replace("    g.step();", "    g.step();\n"
                      "    if (g.t % 64 == 0 && g.t < steps) guard.checkpoint(g, false);")
        s = s.replace("  g.finalize();\n  double ev =", "  guard.checkpoint(g, true);\n  double ev =")
        s = s.replace(" << g.t << ", r' << g.t << ",\"selected\":[" << guard.selected[0]'
                      ' << "," << guard.selected[1] << "]" << ')
        assert s.count("guard.selected") == 2
    header.write_text(s)
    subprocess.run(["g++", "-std=c++17", "-O3", "-ffp-contract=off", "-march=native",
                    "-pthread", "-fopenmp", root / "native.cpp", "-o", args.output], check=True)
