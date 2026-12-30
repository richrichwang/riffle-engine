"""Fresh tests at a fixed spin count, using the same binaries and scoring as blind20."""
import argparse
import json
import os
from pathlib import Path
import blind20 as b

FIXTURES = b.LEAGUE.parent/'dedicated20-games.json'
DIGEST = '6514b2c902437467039c1a8d537d95c7a398cf514fbb76076ad32a8b795f7bdd'
COUNT = '100000'


def check_games():
    assert b.digest(FIXTURES) == DIGEST
    games = json.loads(FIXTURES.read_text())
    prev = []
    for path in FIXTURES.parent.glob('*-games.json'):
        if path != FIXTURES:
            for g in json.loads(path.read_text()):
                prev.append(g.get('config',g))
    for g in games:
        b.tree(g)
        lines = {tuple(line) for line in g['lines']}
        assert len(lines) == len(g['lines'])
        for old in prev:
            assert set(g['board'].split()) != set(old.get('board','').split())
            assert not lines.intersection(tuple(line) for line in old.get('lines',[]))
        prev.append(g)
    return games


def main(args):
    games = check_games()
    b.ENV['GOMP_SPINCOUNT'] = COUNT
    binary,peer = args.binary.resolve(),args.peer.resolve()
    out = args.folder
    out.mkdir(exist_ok=True,parents=True)
    hashes = dict(riffle=b.digest(binary),open=b.digest(peer))
    if args.frozen:
        assert hashes == json.loads((b.LEAGUE.parent/'blind20.ndjson').read_text().splitlines()[0])['executableSha256']
    cpus = sorted(os.sched_getaffinity(0))
    assert len(cpus) == 4
    os.sched_setaffinity(0,cpus[:1])
    with (out/'dedicated20-audit.ndjson').open('w') as f:
        for g in games:
            print(json.dumps(b.audit(g,binary,peer),separators=(',',':')),file=f,flush=True)
    with (out/'dedicated20.ndjson').open('w') as f:
        def record(pair,trial):
            pair.update(executableSha256=hashes,cpus=cpus[:pair['threads']],cpu=b.open19.CPU,
                        openSolverCommit=b.open19.UPSTREAM,trial=trial,GOMP_SPINCOUNT=COUNT)
            print(json.dumps(pair,separators=(',',':')),file=f,flush=True)
        for n in (1,4):
            for pair in b.study(games,binary,peer,n,cpus):
                record(pair,1)
        # Second fixed pass reverses thread order, game order and engine order.
        for n in (4,1):
            os.sched_setaffinity(0,cpus[:n])
            for i in (range(6) if n==4 else reversed(range(6))):
                g = games[i]
                order = ['open','riffle']
                if (i+int(n==1)+1)%2:
                    order.reverse()
                pair = dict(id=g['id'],threads=n,mode='fixed',order=order,budgetMs=0)
                for engine in order:
                    row = (b.run_riffle(binary,g,n,'fixed') if engine=='riffle'
                           else b.run_open(peer,g,n,'fixed'))
                    b.check(g,row,'fixed')
                    row.pop('threads',None)
                    pair[engine] = row
                record(pair,2)
    assert hashes == dict(riffle=b.digest(binary),open=b.digest(peer))
    assert b.digest(FIXTURES)==DIGEST


if __name__ == '__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('binary',type=Path)
    ap.add_argument('peer',type=Path)
    ap.add_argument('folder',type=Path)
    ap.add_argument('--frozen',action='store_true',help='require exact hashes from the first panel')
    main(ap.parse_args())
