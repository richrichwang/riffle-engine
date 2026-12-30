"""Fresh three-way, rotated-order benchmark of a fixed post-2.0 candidate.
Usage: taskset -c 4-7 python3 scripts/parallel21.py ./v20 ./candidate ./precise ./results
"""
import json
import os
from pathlib import Path
import sys

import blind20 as b

FIXTURES = b.LEAGUE.with_name('parallel21-games.json')
DIGEST = 'ba20cf21b373836dc027a39c3ef77c6e54ddcc960b2956f005185b22487d5c26'


def fixtures():
    assert b.digest(FIXTURES) == DIGEST
    games = json.loads(FIXTURES.read_text())
    before = [x.get('config', x) for f in ('open19', 'blind20', 'dedicated20', 'menu20', 'peer20')
              for x in json.loads(FIXTURES.with_name(f+'-games.json').read_text())]
    for game in games:
        b.tree(game)
        lines = set(map(tuple,game['lines']))
        assert len(lines) == len(game['lines'])
        for prev in before:
            assert set(game['board'].split()) != set(prev['board'].split())
            assert not lines.intersection(map(tuple,prev.get('lines',[])))
        before.append(game)
    return games


def main(base, candidate, peer, out):
    cpus = sorted(os.sched_getaffinity(0))
    assert len(cpus) == 4
    games = fixtures()
    out.mkdir(parents=True,exist_ok=True)
    bins = dict(base=base, candidate=candidate, open=peer)
    hashes = {name:b.digest(binary) for name,binary in bins.items()}
    os.sched_setaffinity(0,cpus[:1])
    with (out/'parallel21-audit.ndjson').open('w') as log:
        for g in games:
            row = b.audit(g,candidate,peer)
            print(json.dumps(row,separators=(',',':')),file=log,flush=True)
    with (out/'parallel21.ndjson').open('w') as log:
        for trial in range(3):
            for i in (range(6) if trial != 1 else reversed(range(6))):
                g = games[i]
                for n in ((1,4) if (i+trial)%2 else (4,1)):
                    os.sched_setaffinity(0,cpus[:n])
                    for mode in (('fixed','timed') if trial == 0 else ('fixed',)):
                        engines = list(bins)
                        if (i+(mode=='timed')+(n==4))%2:
                            engines.reverse()
                        start = (trial+i+(mode=='timed'))%3
                        order = engines[start:]+engines[:start]
                        row = dict(id=g['id'],mode=mode,trial=trial+1,threads=n,order=order,
                                   budgetMs=g['budgetMs'] if mode=='timed' else 0, cpu=b.open19.CPU,
                                   cpus=cpus[:n],executableSha256=hashes,openSolverCommit=b.open19.UPSTREAM)
                        for engine in order:
                            if engine=='open':
                                r = b.run_open(peer,g,n,mode)
                            else:
                                spec = dict(g,predictionSchedule='damped') if engine=='candidate' else g
                                r = b.run_riffle(bins[engine],spec,n,mode)
                            b.check(g,r,mode)
                            row[engine]=r
                        if mode == 'fixed' and trial == 0:
                            # Independent control to isolate native changes from prediction.
                            ref = b.run_riffle(candidate,g,n,mode)
                            for key in ('floorEV','ev','hands','decisions','boards','exploitability'):
                                assert ref[key] == row['base'][key], (key,ref[key],row['base'][key])
                            row['unchangedSchedule']=ref
                        print(json.dumps(row,separators=(',',':')),file=log,flush=True)
    assert hashes == {name:b.digest(binary) for name,binary in bins.items()}


if __name__ == '__main__':
    main(*(Path(v).resolve() for v in sys.argv[1:]))
