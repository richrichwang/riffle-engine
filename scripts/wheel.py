"""Build a deterministic pure Python wheel, including the same local JS CLI."""
import base64
import hashlib
import json
from pathlib import Path
import runpy
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
build = root / "build"
core = build / "river"
version = json.loads((root / "package.json").read_text())["version"]
if version != json.loads((core / "package.json").read_text())["version"]:
    raise SystemExit("Run npm run build before building the wheel.")
if version != runpy.run_path(str(root / "python/riffle_engine/__init__.py"))["__version__"]:
    raise SystemExit("Make the Python package version match package.json.")
name = "riffle_engine-" + version
info = name + ".dist-info/"
entries = {
    info + "METADATA": f"""Metadata-Version: 2.2
Name: riffle-engine
Version: {version}
Summary: Riffle offline heads-up Hold'em engine, requires Node.js 24.2+
Home-page: https://github.com/richrichwang/riffle-engine
License: See bundled LICENSE
Requires-Python: >=3.10
Provides-Extra: exact
Requires-Dist: scipy>=1.11; extra == 'exact'
Provides-Extra: verify
Requires-Dist: numpy; extra == 'verify'

Use riffle_engine.solve_river or riffle_engine.compress to analyze a spot.
""".encode(),
    info + "WHEEL": b"Wheel-Version: 1.0\nGenerator: riffle\nRoot-Is-Purelib: true\nTag: py3-none-any\n",
    info + "LICENSE": (root / "LICENSE").read_bytes(),
}
for path in sorted((root / "python/riffle_engine").glob("*.py")):
    entries["riffle_engine/" + path.name] = path.read_bytes()
# The independent playbook checker (riffle_engine/verify.py) runs the review's
# evaluator. It is packaged byte for byte from its reviewed location.
entries["riffle_engine/third.py"] = (root / "research/solver/review/third.py").read_bytes()
# The Python API wraps the portable CLI. Leave optional native entry points
# and benchmarks in the Node tarball and source distribution.
for pattern in ("package.json", "shared/*.js", "research/solver/*"):
    for path in sorted(core.glob(pattern)):
        if path.is_file() and path.suffix in (".js", ".json", ".html"):
            entries["riffle_engine/core/" + path.relative_to(core).as_posix()] = path.read_bytes()


def record(path, data):
    digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode()
    return f"{path},sha256={digest},{len(data)}\n"


records = "".join(record(path, data) for path, data in entries.items())
entries[info + "RECORD"] = (records + info + "RECORD,,\n").encode()
output = build / (name + "-py3-none-any.whl")
with ZipFile(output, "w") as archive:
    for path, data in entries.items():
        archive.writestr(ZipInfo(path), data, compress_type=ZIP_DEFLATED, compresslevel=9)
print(output.name)
