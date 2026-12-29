"""Check sources, optionally retrieve them and build in a dedicated local cache."""

import argparse
import json
import subprocess
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path

HERE = Path(__file__).resolve().parent


def verify(cache, download=False):
    pins = json.loads((HERE / "pins.json").read_text())

    def check(job):
        name, path, digest = job
        dest = cache / name / path
        if not dest.is_file() and download:
            entry = pins[name]
            url = (
                f"https://raw.githubusercontent.com/{entry['repository']}/{entry['commit']}/{path}"
            )
            with urllib.request.urlopen(url, timeout=60) as source:
                data = source.read()
            if sha256(data).hexdigest() != digest:
                raise ValueError(f"Wrong downloaded hash for {path}")
            dest.parent.mkdir(exist_ok=True, parents=True)
            with dest.open("xb") as target:
                target.write(data)
        if sha256(dest.read_bytes()).hexdigest() != digest:
            raise ValueError(f"Wrong hash for {path}")

    jobs = [(n, p, d) for n, pin in pins.items() for p, d in pin["files"].items()]
    with ThreadPoolExecutor(max_workers=4) as workers:
        list(workers.map(check, jobs))
    return pins


def build(cache, pins):
    src = cache / "gtowiz/csrc"
    obj = cache / "obj"
    obj.mkdir(exist_ok=True)
    patched = src / "patched"
    patched.mkdir(exist_ok=True)
    # Boost 1.87 exposes TCP_NODELAY through socket(). No change to strategy logic.
    for file, old, new in [
        ("runner.h", b"stream.rdbuf()->set_option(option)", b"stream.socket().set_option(option)"),
        ("main.cpp", b'"../src/runner.h"', b'"runner.h"'),
    ]:
        original = (src / "src" / file).read_bytes()
        if original.count(old) != 1:
            raise ValueError("Unexpected Boost compatibility patch context")
        (patched / file).write_bytes(original.replace(old, new))

    includes = ["-Ilibs/fmt/include", "-Ilibs/pdqsort"]
    for path in sys.path:
        headers = Path(path).resolve() / "cmeel.prefix/include"
        if (headers / "boost/asio.hpp").exists():
            includes.append("-I" + str(headers))
            break
    flags = [
        "g++",
        "-std=c++17",
        "-O3",
        "-march=native",
        "-DNDEBUG",
        "-include",
        "cstdint",
        "-include",
        "algorithm",
    ]
    objects = []
    for file in pins["gtowiz"]["files"]:
        if file.endswith((".cpp", ".cc")) and file != "csrc/src/main.cpp":
            out = obj / (Path(file).name + ".o")
            subprocess.run(flags + includes[:2] + ["-c", file[5:], "-o", out], cwd=src, check=True)
            objects.append(out)
    subprocess.run(
        flags
        + ["-Isrc"]
        + includes
        + ["patched/main.cpp"]
        + sorted(objects)
        + ["-o", cache / "wizard", "-pthread"],
        cwd=src,
        check=True,
    )
    subprocess.run(
        ["g++", "-std=c++17", "-O3", "-fPIC", "-shared", "auction.cpp", "-o", cache / "auction.so"],
        cwd=HERE,
        check=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--build", action="store_true")
    args = parser.parse_args()
    root = args.cache.resolve()
    inputs = verify(root, args.download)
    if args.build:
        build(root, inputs)
