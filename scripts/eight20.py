"""Exploratory extension of the two original blind-panel modes to 8 CPUs."""
import json
import os
import sys
from pathlib import Path
import blind20 as b

binary, peer = map(Path, sys.argv[1:])
cores = sorted(os.sched_getaffinity(0))
assert len(cores) == 8 and b.digest(b.LEAGUE) == b.DIGEST
hashes = dict(riffle=b.digest(binary), open=b.digest(peer))
old = [json.loads(line) for line in (b.LEAGUE.parent / 'blind20.ndjson').read_text().splitlines()]
games = json.loads(b.LEAGUE.read_text())
for i, g in enumerate(games):
    for mode in ['fixed', 'timed']:
        engines = ['riffle', 'open']
        if (i + (mode == 'timed')) % 2:
            engines.reverse()
        r = dict(id=g['id'], mode=mode, threads=8, order=engines, cpus=cores,
                 cpu=b.open19.CPU, executableSha256=hashes, openSolverCommit=b.open19.UPSTREAM,
                 budgetMs=0 if mode == 'fixed' else g['budgetMs'])
        for name in engines:
            x = (b.run_riffle(binary, g, 8, mode) if name == 'riffle'
                 else b.run_open(peer, g, 8, mode))
            b.check(g, x, mode)
            if mode == 'fixed' and name == 'riffle':
                ref = next(row for row in old if row['id'] == g['id'] and row['mode'] == 'fixed')
                assert ref[name]['floorEV'] == x['floorEV'] and ref[name]['ev'] == x['ev']
            x.pop('threads', None)
            r[name] = x
        print(json.dumps(r, separators=(',', ':')), flush=True)
