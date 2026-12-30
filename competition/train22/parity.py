"""Validate identical work partitions. Host target tests do not exercise GPU hardware."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import tempfile


def run(binary,threads,ranks=1,env=None):
    with tempfile.TemporaryDirectory() as td:
        ckpt=Path(td)/'policy.ckpt'
        mpi=['mpirun','-np',str(ranks)] if ranks>1 else []
        command=mpi+[str(binary.resolve()),'--threads',str(threads),'--hands','262144',
                     '--batch','65536','--out',str(ckpt)]
        if binary == args.gpu:
            env = dict(env or os.environ, RIFFLE_TEST_HOST='1', OMP_NUM_TEAMS='1',
                       OMP_TARGET_OFFLOAD='DISABLED', OMP_NUM_THREADS='1')
        data=json.loads(subprocess.check_output(command,text=True,env=env).splitlines()[-1])
        assert data['workersPerRank']==threads and data['ranks']==ranks and data['hands']==262144
        data['sha256']=sha256(ckpt.read_bytes()).hexdigest()
        return data


ap=argparse.ArgumentParser()
ap.add_argument('cpu',type=Path)
ap.add_argument('mpi',type=Path)
ap.add_argument('gpu',type=Path)
args=ap.parse_args()
for threads,world in ((1,2),(2,2)):
    ref=run(args.cpu,threads*world)
    remote=run(args.mpi,threads,world)
    # With one worker per rank the reduction order is identical. With several
    # workers it may change due to floating-point grouping.
    if threads==1:
        assert ref['sha256']==remote['sha256']
    print(json.dumps(dict(cpu=ref,mpi=remote)))
cpu=run(args.cpu,1)
host=run(args.gpu,1)
assert cpu['sha256']==host['sha256']
print(json.dumps(dict(cpu=cpu,offloadHost=host)))
