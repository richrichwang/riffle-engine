"""Test the real training, serialization, promotion, and paired-evaluation binaries."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

bin_dir = Path(sys.argv[1]).resolve()


def run(tool, *args, fail=False):
    r = subprocess.run([bin_dir / tool, *map(str, args)], text=True, capture_output=True)
    if fail:
        assert r.returncode == 1 and r.stderr.strip(), (args, r)
        return
    assert r.returncode == 0, (args, r.stderr)
    return [json.loads(line) for line in r.stdout.splitlines()][-1]


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


with tempfile.TemporaryDirectory() as d:
    ck, whole, policy, other = (Path(d)/name for name in ('partial','whole','deployed','other'))
    for bad in (['--cluster',3], ['--population',100], ['--resolution',3],
                ['--threads',0], ['--threads',257], ['--hands','-1']):
        run('train','--out',ck,'--hands',5000,*bad,fail=True)
    for mode in (0,1,2):
        args = ['--cluster',mode,'--seed',2500,'--resolution',1,'--threads',1]
        result = run('train',*args,'--out',ck,'--hands',2048)
        assert 0 < result['populationDeals'] < 2048 and result['live'] > 0
        run('train','--resume',ck,'--out',ck,'--hands',4096,'--cluster',1,fail=True)
        run('train','--resume',ck,'--out',ck,'--hands',4096)
        run('train',*args,'--out',whole,'--hands',4096)
        assert digest(whole) == digest(ck)
        # Signed-regret build: same serialization, deterministic one-worker
        # resume, and a different learning rule from the floored default.
        run('train-plain',*args,'--out',other,'--hands',2048)
        run('train-plain','--resume',other,'--out',other,'--hands',4096)
        run('train-plain',*args,'--out',policy,'--hands',4096)
        assert digest(other) == digest(policy) != digest(whole)
        assert run('pack',other,policy)['served'] > 0
        meta = run('pack',ck,policy)
        assert meta['served'] > 0 and meta['extraLossChips'] < .12
        run('pack-long',ck,other)
        assert digest(policy) == digest(other)
        for threads in (1,2):
            tie = run('arena',policy,other,500,threads,72345)
            assert tie['wins']==tie['losses']==0 and tie['bb100']==tie['se']==0
            assert tie['moves'][0]==tie['moves'][1] and tie['empty'][0]>0
        run('train-long','--resume',ck,'--out',whole,'--hands',5000)
        run('train-long','--resume',whole,'--out',whole,'--hands',6000)
        run('pack',whole,other,fail=True)
        assert run('pack-long',whole,other)['hands']==6000
        assert run('arena',policy,other,500,1,72345,0)['se']==0
        for path in (ck,policy):
            with path.open('r+b') as f:
                f.seek(1200)
                before=f.read(1)
                f.seek(1200)
                f.write(bytes([before[0]^1]))
        run('train','--resume',ck,'--out',ck,'--hands',5000,fail=True)
        run('pack-long',ck,other,fail=True)
        run('arena',policy,other,500,1,1000,fail=True)
        for path in (ck,whole,policy,other):
            path.unlink()
print("All 3 feature modes passed resume, promotion, paired play and corruption tests.")
