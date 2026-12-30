"""Exercise all three CPU modes, two local MPI ranks, and the target host kernel."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def checksum(path):
    h = hashlib.sha256()
    with open(path, "rb") as checkpoint:
        for block in iter(lambda: checkpoint.read(1024 ** 2), b""):
            h.update(block)
    return h.hexdigest()


def suite(root, scratch, algorithm):
    env = dict(os.environ, OMP_WAIT_POLICY="PASSIVE", TMPDIR=scratch,
               UCX_VFS_ENABLE="n", OMP_NUM_THREADS="1", OMP_NUM_TEAMS="1",
               OMP_TARGET_OFFLOAD="DISABLED")
    env.pop("RIFFLE_TEST_HOST", None)

    def run(name, *args, host=False, error=None):
        cmd = ["mpirun", "-np", "2"] if name == "mpi" else []
        cmd.extend([str(root / name), *map(str, args)])
        e = dict(env, RIFFLE_TEST_HOST="1") if host else env
        p = subprocess.run(cmd, text=True, capture_output=True, env=e,
                           cwd=scratch, timeout=180)
        if error is not None:
            require(p.returncode and error in p.stderr, (cmd, p.stderr))
            return
        require(p.returncode == 0, (cmd, p.stderr))
        return json.loads(next(line for line in reversed(p.stdout.splitlines())
                               if line.startswith("{")))

    for cluster in range(3):
        count = 8192 if cluster else 65536
        controls = ["--seed", 87914, "--cluster", cluster, "--resolution", 1,
                    "--batch", count // 4, "--population", 15]
        reference = None
        for name in (["cpu", "mpi", "target"] if not cluster else ["cpu", "mpi"]):
            path = Path(scratch) / (name + ".sync")
            metrics = run(name, *controls, "--hands", count, "--threads", 1,
                          "--out", path, host=name == "target")
            require(metrics["ranks"] == (2 if name == "mpi" else 1)
                    and metrics["algorithm"] == algorithm and metrics["updates"] == 4
                    and metrics["cluster"] == cluster and metrics["hands"] == count
                    and metrics["backend"] == ("host-test" if name == "target" else "cpu"),
                    metrics)
            digest = checksum(path)
            if reference is None:
                reference = digest
            require(reference == digest, (cluster, name, digest, reference))
            print(json.dumps(dict(metrics, sha256=digest, seed=87914, population=15)),
                  flush=True)

        if cluster == 0:
            run("target", "--hands", 10, "--out", "bad", error="no OpenMP accelerator")
            run("target", "--cluster", 1, "--hands", 10, "--out", "bad",
                error="offload requires cluster 0")
            run("cpu", "--population", 100, "--hands", 10, "--out", "bad",
                error="invalid model")
            run("cpu", *controls, "--hands", count // 2, "--threads", 2,
                "--out", "half.sync")
            run("cpu", "--resume", "half.sync", "--hands", count, "--batch", 9,
                "--out", "bad", error="resume preserves batch")
            run("mpi", "--resume", "half.sync", "--hands", count,
                "--out", "again.sync", "--export", "standard.ckpt")
            require(checksum(Path(scratch) / "again.sync") == reference, "resumed state")
            run("pack", "again.sync", "bad", error="invalid checkpoint")
            policy = run("pack", "standard.ckpt", "standard.policy")
            require(policy["hands"] == count and policy["served"] > 0, policy)
            print(json.dumps(dict(check="checkpoint migration and device rejection",
                                  passed=True, policy=policy)), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="folder with cpu, mpi, target, pack binaries")
    parser.add_argument("--long", action="store_true")
    args = parser.parse_args()
    directory = args.directory.resolve()
    with tempfile.TemporaryDirectory(dir=directory) as scratch:
        suite(directory, scratch, 2304 if args.long else 2302)
