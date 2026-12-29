"""Offline paired Discard Hold'em benchmark against Fro116's published player.

Read README.md before using. External files are only fetched with --fetch-only.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import urllib.request
import zipfile

SOURCE = Path(__file__).resolve().parent
PINS = {
    "Player.java": (
        "https://raw.githubusercontent.com/Fro116/Pokerbots/dca4164f64aedc99954c1122bd651829a1cdcaef/player/javabot_1/src/pokerbots/player/Player.java",
        "cd411885aa2903f1249c6473e3fb2ca3d05888286c79f5aad49308c6008fc2eb",
    ),
    "Card.java": (
        "https://raw.githubusercontent.com/Fro116/Pokerbots/dca4164f64aedc99954c1122bd651829a1cdcaef/player/javabot_1/src/pokerbots/player/Card.java",
        "44a199f5b13416ad85bbe2e84c82b6b008ba006a84e0ee2b2098b0feedae21da",
    ),
    "engine.jar": (
        "https://raw.githubusercontent.com/ereide/Pokerbots2017/d1d7eac49972bc2d56835d0a075e5ba5c2821829/Engine/engine_2017.jar",
        "7742ae7832d03cdb38057242456eb1cf523ec0580fafedea68978a1c5f3b2357",
    ),
    "data.zip": (
        "https://raw.githubusercontent.com/Fro116/Pokerbots/dca4164f64aedc99954c1122bd651829a1cdcaef/player/javabot_1/data.zip",
        "39bb0850180317943804a6a0d02935407bcade9d3290163edb47cd2f5173263d",
    ),
}
TABLES = ("FlopBucketsEncoded", "FlopDiscardsEncoded", "FlopHands",
          "results", "RiverCenters", "TurnDataEncoded")


def inputs(cache, work, download):
    for name, (url, digest) in PINS.items():
        path = cache / name
        if download and not path.exists():
            with urllib.request.urlopen(url, timeout=60) as response:
                blob = response.read(25_000_000)
        else:
            blob = path.read_bytes()
        if hashlib.sha256(blob).hexdigest() != digest:
            raise ValueError(f"Wrong SHA-256 for {name}")
        if download and not path.exists():
            with path.open("xb") as stream:
                stream.write(blob)
        (work / name).write_bytes(blob)


def compile_player(work):
    (work / "data").mkdir()
    with zipfile.ZipFile(work / "data.zip") as tables:
        for name in TABLES:
            member = f"data/{name}.txt"
            with tables.open(member) as src, (work / member).open("xb") as dst:
                shutil.copyfileobj(src, dst)
    (work / "build").mkdir()
    for name in ("Calculator.java", "Duel.java", "Riffle.java"):
        shutil.copyfile(SOURCE / name, work / name)
    subprocess.run(["java", "-m", "jdk.compiler/com.sun.tools.javac.Main",
                    "-proc:none", "-sourcepath", "build", "-classpath", "engine.jar",
                    "-d", "build", *sorted(p.name for p in work.glob("*.java"))],
                   check=True, cwd=work, timeout=60)
    subprocess.run(["java", "-cp", "engine.jar:build", "pokerbots.player.Calculator"],
                   check=True, cwd=work, timeout=30)


def play(work, args, seed, seat):
    command = ["java", "-Xmx950m", "-XX:+UseSerialGC", f"-Dplayer.seed={282812347 ^ seed}",
               f"-Driffle.legacy={str(not args.adjusted).lower()}",
               f"-Dtrace={str(bool(args.logs)).lower()}", "-cp", "engine.jar:build",
               "Duel", str(seed), str(seat), str(args.hands)]
    game = subprocess.run(command, cwd=work, text=True, check=True, timeout=120,
                          capture_output=True)
    if args.logs:
        with (args.logs / f"log.{seed}.{seat}").open("x") as trace:
            trace.write(game.stderr)
    elif game.stderr:
        raise RuntimeError(game.stderr[-2000:])
    row = json.loads(game.stdout)
    if (row["seed"], row["seat"], row["hands"]) != (seed, seat, args.hands):
        raise ValueError("Match mismatch")
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--fetch-only", action="store_true")
    parser.add_argument("--adjusted", action="store_true")
    parser.add_argument("--seed", type=int, default=17001)
    parser.add_argument("--pairs", type=int, default=12)
    parser.add_argument("--hands", type=int, default=1000)
    parser.add_argument("--logs", type=Path, help="New directory for local packet traces")
    args = parser.parse_args()
    if args.pairs <= 0 or args.hands <= 0 or not 0 <= args.seed < 2**31 - args.pairs:
        parser.error("Invalid seed or match size")
    if args.fetch_only:
        args.cache.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        inputs(args.cache, work, args.fetch_only)
        if args.fetch_only:
            return
        if args.logs:
            args.logs.mkdir(parents=True)
        compile_player(work)
        for seed in range(args.seed, args.seed + args.pairs):
            pair = [play(work, args, seed, seat) for seat in range(2)]
            if pair[0]["deals"] != pair[1]["deals"]:
                raise ValueError("Mismatched decks")
            for row in pair:
                print(json.dumps(row, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
