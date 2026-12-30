"""Reproduce close OpenSolver scores. Only increase the report's precision."""
from pathlib import Path
from tempfile import TemporaryDirectory
import argparse
import subprocess
import json
import os
import open19

ap = argparse.ArgumentParser(description=__doc__)
ap.add_argument('directory', type=Path)
ap.add_argument('rows', type=Path)
args = ap.parse_args()
upstream = args.directory.resolve()
open19.source_check(upstream)
assert len(os.sched_getaffinity(0)) == 1

with TemporaryDirectory() as tmp:
    source = Path(tmp, 'upi.cpp')
    before = (upstream / 'src/upi.cpp').read_text()
    assert before.count('Exploitable for: %.3f') == 1
    source.write_text(before.replace('Exploitable for: %.3f', 'Exploitable for: %.9f'))
    binary = Path(tmp, 'rescore')
    files = sorted(f for f in (upstream / 'build').glob('*.o') if f.name != 'upi.o')
    subprocess.run(['g++', '-std=c++20', '-O3', '-march=native', '-DNDEBUG',
                    '-I', upstream / 'src', source, *files, '-o', binary,
                    '-lz', '-lpthread', '-ldl'], check=True)
    for r in map(json.loads, args.rows.read_text().splitlines()):
        if not (r['engine']=='OpenSolver' and r['mode']=='timed' and
                r['id']=='edge' and r['threads']==1):
            continue
        game = dict(open19.GAMES[0], iterations=r['iterations'])
        result = open19.solve(binary, upstream, game, 'fixed', 'extra-digits', r['trial'])
        assert abs(result['exploitability'] - r['exploitability']) <= 0.000501
        print(json.dumps(result, separators=(',', ':')), flush=True)
