"""Compare fresh serial training runs with identical options and checkpoint bytes."""
from hashlib import sha256
import json
from pathlib import Path
from statistics import median
from subprocess import run
import sys
from tempfile import TemporaryDirectory


def digest(path):
    result = sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def compare(root, tmp, mode):
    times = {"train-direct": [], "train-lut": []}
    args = ["--hands", "16384", "--seed", "812994", "--cluster", str(mode),
            "--threads", "1", "--resolution", "1", "--population", "15"]
    expected = None
    for iteration in range(4):
        for name in list(times)[::1 if iteration % 2 == 0 else -1]:
            checkpoint = tmp / "test.ckpt"
            report = run([root / name, *args, "--out", checkpoint], check=True,
                         text=True, capture_output=True, timeout=180)
            result = json.loads(report.stdout)
            current = digest(checkpoint)
            if expected is None:
                expected = current
            if expected != current or result["hands"] != 16384 or result["learned"] != mode:
                raise RuntimeError((current, expected, result))
            times[name].append(result["seconds"])
    print(json.dumps(dict(mode=mode, hands=16384, seed=812994, threads=1, sha256=expected,
                          seconds=times, sameCheckpoint=True,
                          medianRatio=median(times["train-direct"]) / median(times["train-lut"]))),
          flush=True)


if __name__ == "__main__":
    root = Path(sys.argv[1]).resolve()
    with TemporaryDirectory(dir=root) as tmp:
        for mode in (1, 2):
            compare(root, Path(tmp), mode)
