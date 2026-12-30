"""Two counterbalanced fixed-work repetitions on the frozen blind20 games.

Usage with the same reference build and frozen release binary as blind20.py:
  taskset -c 4-7 python3 scripts/scaling20.py "$binary" "$work/precise" > extra.ndjson
  python3 scripts/scaling20.py --report extra.ndjson
"""
import argparse
import json
import os
from pathlib import Path
from statistics import median
import blind20 as b

GAMES = json.loads(b.LEAGUE.read_text())
INITIAL = [dict(json.loads(row), trial=1)
           for row in (b.LEAGUE.parent / 'blind20.ndjson').read_text().splitlines()
           if json.loads(row)['mode'] == 'fixed']
HASHES = INITIAL[0]['executableSha256']
assert len(INITIAL) == 12 and b.digest(b.LEAGUE) == b.DIGEST


def plan():
    """Each game leads once per thread count and each engine leads once per game and thread count."""
    for trial in [2,3]:
        for index in (range(6) if trial==2 else reversed(range(6))):
            for n in ((1,4) if (index+trial)%2 else (4,1)):
                order = ['riffle', 'open']
                if ([0, 1, 1, 0, 0, 1][index] + trial + (n == 4)) % 2 == 0:
                    order.reverse()
                yield trial, GAMES[index], n, order


def run(binary, peer):
    cpus = sorted(os.sched_getaffinity(0))
    assert len(cpus) == 4
    assert all(r['cpus'] == cpus[:r['threads']] for r in INITIAL)

    def validate():
        assert b.digest(binary) == HASHES['riffle']
        assert b.digest(peer) == HASHES['open']
        assert all(r['executableSha256'] == HASHES and r['cpu']==b.open19.CPU for r in INITIAL)

    validate()
    for trial,g,n,order in plan():
        os.sched_setaffinity(0,cpus[:n])
        assert len(os.sched_getaffinity(0))==n
        pair = dict(id=g['id'], mode='fixed', trial=trial, threads=n, order=order, cpu=b.open19.CPU,
                    executableSha256=HASHES, openSolverCommit=b.open19.UPSTREAM,
                    budgetMs=0, cpus=cpus[:n])
        for name in order:
            row = (b.run_riffle(binary,g,n,'fixed') if name=='riffle'
                   else b.run_open(peer,g,n,'fixed'))
            b.check(g,row,'fixed')
            row.pop('threads',None)
            pair[name] = row
        print(json.dumps(pair,separators=(',',':')),flush=True)
    validate()


def report(path):
    extra = list(map(json.loads,path.read_text().splitlines()))
    assert len(extra) == 24
    for r,(trial,g,n,order) in zip(extra,plan()):
        assert (r['trial'],r['threads'],r['id'],r['order']) == (trial,n,g['id'],order)
        assert r['executableSha256'] == HASHES
        for engine in ('riffle','open'):
            b.check(g,r[engine],'fixed')
    print('# Sensitivity of one-to-four-thread scaling')
    print("""
The first fixed-work pass is the [held-out comparison](blind20.md).
[Two additional repetitions](scaling20.ndjson) use identical inputs, binaries
and CPU affinity. The second and third passes reverse game order, which engine
starts each pair, and which thread count runs first on each tree.
The [runner](../../scripts/scaling20.py) reads both executable digests from the
original archive and checks them before and after the runs.

The speedup on each board divides the one-thread clock by the four-thread
clock for the same workload. The three-pass estimate first takes the median
clock for each engine, game and thread count. These clocks include setup and
training through 32 flop or 48 turn updates. Each pair shows Riffle first,
then weston/OpenSolver. Lower elapsed time and larger speedup are better.

| Board | First speedup | Three-pass speedup | Median one-thread ms | Median four-thread ms |
|---|---:|---:|---:|---:|""")
    engines = ['riffle','open']
    def fmt(v,fmt='.2f',unit='×'):
        return ' / '.join(format(x,fmt)+unit for x in v)
    for training in (False, True):
        if training:
            print("""
## Training alone

These estimates subtract the measured setup from every fixed clock before
taking any median. They isolate iteration throughput after initialization.

| Board | First speedup | Three-pass speedup | Median one-thread ms | Median four-thread ms |
|---|---:|---:|---:|---:|""")
        a, z = [], []
        wins = []
        for g in GAMES:
            def clocks(rows,n):
                return [median(r[e]['clock']-(r[e]['setup'] if training else 0) for r in rows if r['id']==g['id'] and r['threads']==n)
                        for e in engines]
            def ratio(rows):
                return [u/v for u,v in zip(clocks(rows,1),clocks(rows,4))]
            first, combined = ratio(INITIAL), ratio(INITIAL+extra)
            a.append(first)
            z.append(combined)
            one,four = [clocks(INITIAL+extra,n) for n in (1,4)]
            wins.append(four[0]<four[1])
            print(f"| {g['board']} | {fmt(first)} | {fmt(combined)} | {fmt(one,'.1f','')} | {fmt(four,'.1f','')} |")
        print()
        for label,values in [('First pass',a),('Three passes',z)]:
            print(f"- {label} gave median speedups of {fmt([median(col) for col in zip(*values)])}. "
                  f"Riffle scaled more on {sum(u>v for u,v in values)} of six boards.")
        print(f"- Across three passes Riffle had the lower median four-thread clock on {sum(wins)} of six boards.")
    print("""
Clock ratios are particularly sensitive to shared-host load and subsecond turns.
A solver can run faster at four threads despite gaining less from the extra
cores. These repeats use the same games and measure timing variability.
All timed quality comparisons still use the original single pass.
""".rstrip())


if __name__ == '__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('binary',type=Path,nargs='?')
    ap.add_argument('peer',type=Path,nargs='?')
    ap.add_argument('--report',type=Path)
    args=ap.parse_args()
    if args.report:
        report(args.report)
    elif args.peer and args.binary:
        run(args.binary.resolve(),args.peer.resolve())
    else:
        ap.error('provide two executables or --report extra.ndjson')
