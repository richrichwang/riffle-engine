"""Test whether the short timing pattern repeats with longer, paired CPU jobs."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

program = Path(sys.argv[1]).resolve()
cpus = sorted(os.sched_getaffinity(0))
if len(cpus)<9:
    raise RuntimeError('This study needs at least nine available CPUs')
with tempfile.TemporaryDirectory() as tmp:
    cases = [(4,262144),(9,1048576),(9,262144),(4,1048576)]
    for trial in range(4):
        for n,batch in cases[trial:]+cases[:trial]:
            os.sched_setaffinity(0,cpus[:n])
            env = dict(os.environ, OMP_PROC_BIND='true', OMP_WAIT_POLICY='active')
            raw = subprocess.check_output([program,'--threads',str(n),'--batch',str(batch),
                '--hands','16777216','--out',Path(tmp)/'trial','--seed',str(112001+trial)],env=env)
            result = json.loads(raw)
            print(json.dumps(dict(result,trial=trial+1,cpus=cpus[:n])),flush=True)
