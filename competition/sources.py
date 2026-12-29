"""Download or verify the third-party MIT fixtures. The stored hashes use LF and rstrip."""

import argparse
import hashlib
import json
from pathlib import Path
import urllib.request

PINS = json.loads(Path(__file__).with_name("pins.json").read_text())


def prepare(cache, ids, *, download=False, stage=None):
    for index in dict.fromkeys(["0", *ids]):
        info = PINS[index]
        for name, digest in info["files"].items():
            path = cache / index / name
            if not path.is_file() and download:
                url = f"https://raw.githubusercontent.com/{info['repo']}/{info['commit']}/{name}"
                print(url)
                with urllib.request.urlopen(url, timeout=45) as stream:
                    raw = stream.read()
            else:
                raw = path.read_bytes()
            normalized = raw.decode("utf8").replace("\r\n", "\n").rstrip().encode()
            if hashlib.sha256(normalized).hexdigest() != digest:
                raise ValueError(f"source digest mismatch for {path}")
            if download and not path.exists():
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("xb") as stream:
                    stream.write(raw)
            if stage:
                dest = stage / index / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(raw)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--ids", nargs="+", choices=list(PINS), default=list(PINS))
    args = parser.parse_args()
    prepare(args.cache, args.ids, download=True)
