"""Timed CPU trials. Supply an already built trainer, redirects JSON to stdout."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile

ap = argparse.ArgumentParser()
ap.add_argument("binary", type=Path)
ap.add_argument("--workers", type=int, nargs="+", default=[1,4,9])
ap.add_argument("--hands", type=int, default=4194304)
args = ap.parse_args()
allowed = sorted(os.sched_getaffinity(0))
if not all(1 <= n <= min(256,len(allowed)) for n in args.workers):
    ap.error("choose available CPUs")
with tempfile.TemporaryDirectory() as tmp:
    for k in range(len(args.workers)):
        for n in args.workers[k:] + args.workers[:k]:
            os.sched_setaffinity(0, allowed[:n])
            env = dict(os.environ, OMP_PROC_BIND='true', OMP_WAIT_POLICY='active')
            cmd = [args.binary.resolve(),'--out',Path(tmp)/'run','--hands',str(args.hands),
                   '--threads',str(n),'--batch','262144','--seed',str(48071+k),'--every','10000']
            row = json.loads(subprocess.check_output(cmd, env=env).splitlines()[-1])
            assert row['hands'] == args.hands and row['workersPerRank'] == n
            print(json.dumps(dict(row,trial=k+1,cpus=allowed[:n])),flush=True)
