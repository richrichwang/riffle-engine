"""Single-host thread sweep with pinning and reversed order, Linux GNU OpenMP."""
import json
import os
import sys
from pathlib import Path
import blind20 as b

binary, peer = map(Path, sys.argv[1:])
cpus = sorted(os.sched_getaffinity(0))
assert len(cpus) == 8
b.ENV['GOMP_SPINCOUNT'] = '100000'
games = {g['id']: g for g in json.loads((b.LEAGUE.parent / 'open19-games.json').read_text())}
games['turn']['iterations'] = 180
work = [('edge', 1), ('turn', 8), ('edge', 4), ('turn', 2),
        ('edge', 2), ('turn', 4), ('edge', 8), ('turn', 1)]
for trial, plan in enumerate((work, reversed(work)), 1):
    for key, n in plan:
        game = games[key]
        os.sched_setaffinity(0, cpus[:n])
        order = ['open','riffle']
        if (trial == 1) == (n in [1,4]):
            order.reverse()
        pair = dict(id=key, trial=trial, cpus=cpus[:n], threads=n, order=order,
                    cpu=b.open19.CPU, spin=b.ENV['GOMP_SPINCOUNT'])
        for solver in order:
            row = (b.run_open(peer, game, n, 'fixed') if solver == 'open'
                   else b.run_riffle(binary, game, n, 'fixed'))
            b.check(game, row, 'fixed')
            pair[solver] = row
        print(json.dumps(pair, separators=(',', ':')), flush=True)
