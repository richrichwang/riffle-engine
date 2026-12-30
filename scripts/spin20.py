"""Exploratory spin-waiting control for all three fixed-work passes.

  taskset -c 4-7 python3 scripts/spin20.py "$binary" "$work/precise" > spin.ndjson
  python3 scripts/spin20.py --report spin.ndjson
"""
import argparse
import json
import os
from pathlib import Path
from statistics import median
import blind20 as b
import scaling20 as s

COUNT = '100000'
DEFAULT = s.INITIAL + list(map(json.loads, (b.LEAGUE.parent/'scaling20.ndjson').read_text().splitlines()))
GAMES = {g['id']:g for g in s.GAMES}
ENGINES = ('riffle','open')
assert len(DEFAULT) == 36


def run(binary, peer):
    cpus = sorted(os.sched_getaffinity(0))
    assert len(cpus) == 4
    b.ENV['GOMP_SPINCOUNT'] = COUNT

    def validate():
        assert b.digest(binary) == s.HASHES['riffle']
        assert b.digest(peer) == s.HASHES['open']
        assert all(r['executableSha256'] == s.HASHES and r['cpu'] == b.open19.CPU
                   and r['openSolverCommit'] == b.open19.UPSTREAM for r in DEFAULT)

    validate()
    for ref in DEFAULT:
        n = ref['threads']
        g = GAMES[ref['id']]
        assert ref['cpus'] == cpus[:n] and ref['mode'] == 'fixed'
        os.sched_setaffinity(0, cpus[:n])
        assert sorted(os.sched_getaffinity(0)) == ref['cpus']
        pair = {k:v for k,v in ref.items() if k not in ENGINES}
        pair['GOMP_SPINCOUNT'] = COUNT
        for name in ref['order']:
            row = (b.run_riffle(binary,g,n,'fixed') if name=='riffle'
                   else b.run_open(peer,g,n,'fixed'))
            b.check(g,row,'fixed')
            row.pop('threads',None)
            pair[name] = row
        print(json.dumps(pair,separators=(',',':')),flush=True)
    validate()


def report(path):
    spin = list(map(json.loads, path.read_text().splitlines()))
    assert len(spin) == len(DEFAULT)
    for r,base in zip(spin,DEFAULT):
        assert r['GOMP_SPINCOUNT'] == COUNT
        assert all(r[k] == base[k] for k in base if k not in ENGINES)
        for e in ENGINES:
            b.check(GAMES[r['id']], r[e], 'fixed')
            for k in r[e].keys() - {'setup','clock','elapsed','peakKiB'}:
                assert r[e][k] == base[e][k], (r['id'],r['trial'],r['threads'],e,k)

    print("""# Exploratory spin-waiting control

After seeing the [held-out results](blind20.md) and [timing repeats](scaling20.md),
we replayed all three fixed-work passes with `GOMP_SPINCOUNT=100000` for both
processes. The only intentional configuration change was the environment
variable. Riffle links GNU OpenMP and normally requests 500 spins on four
threads. The tested weston/OpenSolver executable does not link GNU OpenMP.
A higher setting lets waiting OpenMP workers busy-wait longer before sleeping,
which can use additional CPU time.

[Raw pairs](spin20.ndjson) · [Runner and checks](../../scripts/spin20.py)

The six games, binaries, CPU masks, thread counts and engine order match the
36 default fixed-work pairs. Each flop used 32 updates and each turn used 48.
All recorded solver outputs except times and process peak RSS matched the
corresponding default runs exactly, including both EVs, both best-response
floors and exploitability. This control does not repeat the time-budget tests.

Each paired cell shows Riffle / weston/OpenSolver. Clocks in milliseconds are
the median of three passes per game, engine and thread count. Speedup divides
the one-thread median by the four-thread median. Lower clocks and larger
speedups are better. Summary speedups take the median over the six boards.""")
    for training in (False,True):
        print()
        print('## Training alone' if training else '## Setup and training')
        if training:
            print('\nSetup is subtracted from each clock before taking medians.')
        def measure(rows,game):
            def clocks(n):
                return [median(r[e]['clock'] - (r[e]['setup'] if training else 0)
                               for r in rows if r['threads']==n and r['id']==game)
                        for e in ENGINES]
            one,four = clocks(1),clocks(4)
            return one,four,[a/b for a,b in zip(one,four)]
        def fmt(pair,ratio=False):
            return ' / '.join(f'{v:.2f}×' if ratio else f'{v:.1f}' for v in pair)
        print()
        print('| Board | Setting | One thread (ms) | Four threads (ms) | Speedup |')
        print('|---|---|---:|---:|---:|')
        totals = {'Default':[], '100000':[]}
        for key,g in GAMES.items():
            for label,rows in [('Default',DEFAULT), ('100000',spin)]:
                one,four,ratios = measure(rows,key)
                totals[label].append((one,four,ratios))
                print(f"| {g['board']} | {label} | {fmt(one)} | {fmt(four)} | {fmt(ratios,True)} |")
        print()
        for label,boards in totals.items():
            one,four,speedups = zip(*boards)
            speed = fmt([median(x) for x in zip(*speedups)],True)
            print(f"- {label} gave median speedups of {speed}. "
                  f"Riffle scaled more on {sum(r>o for r,o in speedups)}/6 games. "
                  f"Riffle was faster on {sum(r<o for r,o in one)}/6 with one thread "
                  f"and {sum(r<o for r,o in four)}/6 with four.")
        differences = [100*(s[1][0]/d[1][0]-1)
                       for s,d in zip(totals['100000'],totals['Default'])]
        print(f"- Riffle’s four-thread clock fell on {sum(v<0 for v in differences)}/6 games "
              f"with 100000 spins. The median percentage change was {median(differences):+.1f}%.")
    print("""
These are later measurements on the same shared host. The two settings ran
in separate blocks, so scheduling noise and changes in machine load affect
the comparison. The OpenSolver times and the single-thread clocks serve as
controls. These results do not establish a causal effect or replace the
original default measurements.""".rstrip())


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('binary',type=Path,nargs='?')
    ap.add_argument('peer',type=Path,nargs='?')
    ap.add_argument('--report',type=Path)
    args = ap.parse_args()
    if args.report:
        report(args.report)
    elif args.peer and args.binary:
        run(args.binary.resolve(),args.peer.resolve())
    else:
        ap.error('provide two executables or --report spin.ndjson')
