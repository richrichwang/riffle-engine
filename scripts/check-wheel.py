"""Offline smoke test of the built wheel, isolated from the source tree."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
version = json.loads((root / "package.json").read_text())["version"]
wheel = root / "build" / f"riffle_engine-{version}-py3-none-any.whl"
with tempfile.TemporaryDirectory(prefix="riffle-wheel-") as tmp:
    subprocess.run(
        [sys.executable, "-m", "pip", "install", "--no-index", "--no-deps",
         "--target", "installed", str(wheel)], cwd=tmp, check=True,
    )
    subprocess.run([sys.executable, "-I", "-c", """
import importlib.metadata as metadata
import math
import sys
from pathlib import Path
installed = Path("installed").resolve()
sys.path.insert(0, str(installed))
import riffle_engine as r
assert Path(r.__file__).is_relative_to(installed)
assert r.__version__ == metadata.version("riffle-engine") == sys.argv[1]
spot = r.example()
gap = r.solve_river(spot)["exploitability"]
assert math.isfinite(gap)
assert r.verify(spot, r.compress(spot)["book"])["pass"]
turn = r.run("wide-turn", dict(r.example("wide-turn"), iterations=2))
assert turn["backend"] == "wasm" and turn["runoutsEvaluated"] == 48
print(f"Riffle {r.__version__} wheel passed (river gap {gap}, playbook and WASM turn).")
""", version], cwd=tmp, check=True)
