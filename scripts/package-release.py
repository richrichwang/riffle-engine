"""Build and verify the Riffle 3.0.0 GitHub release from a clean checkout.

Usage: python3 scripts/package-release.py /path/to/training-zips /empty/output
The input folder holds the four archives in downloads/manifest-3.0.0.json.
"""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

VERSION = "3.0.0"
ROOT = Path(__file__).resolve().parents[1]


def digest(stream):
    result = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        result.update(block)
    return result.hexdigest()


def sha(path):
    with path.open("rb") as stream:
        return digest(stream)


def verify(path, expected):
    if sha(path) != expected:
        raise ValueError(f"SHA-256 mismatch for {path}")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def build(inputs, dest):
    if git("status", "--porcelain", "--untracked-files=no"):
        raise ValueError("Commit or restore tracked changes before packaging")
    dest.mkdir(parents=True, exist_ok=True)
    if any(dest.iterdir()):
        raise ValueError("Use an empty output folder")
    downloads = ROOT / "downloads"
    manifest = downloads / f"manifest-{VERSION}.json"
    data = json.loads(manifest.read_text())
    if data["version"] != VERSION or len(data["archives"]) != 4:
        raise ValueError("Unexpected training manifest")
    shutil.copyfile(manifest, dest / manifest.name)
    for archive in data["archives"]:
        path = inputs / archive["name"]
        verify(path, archive["sha256"])
        with zipfile.ZipFile(path) as z:
            expected = set(archive["files"]) | {"SHA256SUMS", "README.txt", "LICENSE"}
            if set(z.namelist()) != expected or len(z.namelist()) != len(expected):
                raise ValueError(f"Wrong file inventory in {path}")
            if z.read("LICENSE") != (ROOT / "LICENSE").read_bytes():
                raise ValueError(f"License mismatch in {path}")
            for name, meta in archive["files"].items():
                with z.open(name) as stream:
                    if digest(stream) != meta["sha256"] or z.getinfo(name).file_size != meta["bytes"]:
                        raise ValueError(f"Bad model or checkpoint in {path}: {name}")
                if name.startswith(("competition/", "research/")):
                    verify(ROOT / name, meta["sha256"])
        shutil.copyfile(path, dest / path.name)
    for line in (downloads / "SHA256SUMS").read_text().splitlines():
        checksum, name = line.split()
        verify(downloads / name, checksum)
        shutil.copyfile(downloads / name, dest / name)

    prefix = f"riffle-engine-{VERSION}/"
    full = dest / f"Riffle-{VERSION}.zip"
    git("archive", "--format=zip", "--prefix=" + prefix, "--output=" + str(full), "HEAD")
    bench = dest / f"Riffle-Benchmarks-{VERSION}.zip"
    reports = {"LICENSE", "BENCHMARKS.md", "POST-2.0.md", "TRAINING.md", "UPGRADES.md"}
    with zipfile.ZipFile(full) as source, zipfile.ZipFile(bench, "w") as bundle:
        if source.testzip():
            raise ValueError("Invalid source ZIP")
        for item in source.infolist():
            name = item.filename.removeprefix(prefix)
            if item.is_dir() or name.endswith((".bin", ".rfl", ".npz")):
                continue
            if name in reports or name.startswith(("competition/", "research/", "scripts/")):
                bundle.writestr(item, source.read(item))
    with zipfile.ZipFile(bench) as bundle:
        if bundle.testzip() or prefix + "competition/engine23/records/confirmation.ndjson" not in bundle.namelist():
            raise ValueError("Invalid benchmark ZIP")
    with (dest / "SHA256SUMS").open("w", encoding="ascii") as out:
        for path in sorted(dest.iterdir()):
            if path.name != "SHA256SUMS":
                print(f"{sha(path)}  {path.name}", file=out)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    build(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())
