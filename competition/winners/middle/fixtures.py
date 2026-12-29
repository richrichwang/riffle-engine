"""Fetch or check pinned MIT 2023 engine and published player sources."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import urllib.request

PINS = json.loads(Path(__file__).with_name("pins.json").read_text())


def prepare(cache, *, fetch=False, stage=None):
    for key, info in PINS.items():
        for name, expected in info["files"].items():
            target = cache / key / name
            if fetch and not target.exists():
                url = f"https://raw.githubusercontent.com/{info['repo']}/{info['commit']}/{name}"
                with urllib.request.urlopen(url, timeout=40) as stream:
                    raw = stream.read()
            else:
                raw = target.read_bytes()
            if sha256(raw).hexdigest() != expected:
                raise RuntimeError(f"Unexpected contents in {target}")
            if fetch and not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                with target.open("xb") as f:
                    f.write(raw)
            if stage:
                dest = stage / key / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(raw)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("cache", type=Path)
    prepare(p.parse_args().cache, fetch=True)
