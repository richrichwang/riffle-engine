"""Recompute post-2.0 measurements from the complete three-engine archive."""
import json
import sys
from pathlib import Path
from statistics import median
from parallel21 import FIXTURES, fixtures


def summary(folder):
    games = fixtures()
    keys = ['base','candidate','open']
    audit = [json.loads(line) for line in (folder/'parallel21-audit.ndjson').read_text().splitlines()]
    assert [row['id'] for row in audit] == [g['id'] for g in games]
    assert all(row['maxAbsDelta'] < .002 for row in audit)
    rows = [json.loads(line) for line in (folder/'parallel21.ndjson').read_text().splitlines()]
    assert len(rows) == 48
    fixed = {}
    fixed_gaps = {}
    clocks = {}
    for g in games:
        for n in [1,4]:
            key = (g['id'],n)
            group = [row for row in rows if (row['id'],row['threads']) == key]
            assert len(group)==4
            samples = [row for row in group if row['mode']=='fixed']
            assert [r['trial'] for r in samples] == [1,2,3]
            assert all({r['order'][j] for r in samples} == set(keys) for j in range(3))
            clock, = [row for row in group if row['mode']=='timed']
            for r in group:
                assert r['executableSha256'] == rows[0]['executableSha256']
                for solver in keys:
                    x = r[solver]
                    assert x['peakKiB'] > 0 and x['elapsed']+.01 >= x['clock'] > x['setup']
                    assert abs(sum(x['ev'])-g['pot']) < .002
                    assert abs((g['pot']-sum(x['floorEV']))/2-x['exploitability'])<.002
                    if r['mode']=='timed':
                        assert x['clock']+.01 >= r['budgetMs'] == g['budgetMs']
                    else:
                        assert x['iterations'] == g['iterations']
                        if solver!='open':
                            assert fixed_gaps.setdefault((g['id'],solver),x['floorEV'])==x['floorEV']
            for metric in ['ev','floorEV','exploitability','boards','decisions','strategyBytes']:
                assert samples[0]['base'][metric] == samples[0]['unchangedSchedule'][metric]
            clocks[key] = clock
            fixed[key] = {s:{k:median(r[s][k] for r in samples) for k in
                                ('clock','setup','peakKiB','exploitability')} for s in keys}
    print('## Parallel setup and convergence on six new trees\n')
    print('Each entry lists Riffle v2.0 / candidate with damping / weston/OpenSolver. Times are milliseconds. '
          'Setup and fixed clocks are medians of three rotated runs per tree. Timed entries use one solve each. '
          'The two Riffle builds agreed on both EVs and floors in all 12 fixed controls with the original forecast. '
          f'One-step uniform checks covered {sum(a["menus"] for a in audit)} action menus.\n')
    print('| Workers | Median 1→4 speedup | Lower gap vs OpenSolver, fixed | Lower gap vs OpenSolver, timed | Higher timed iterations vs OpenSolver | Faster fixed clock vs OpenSolver | Lower peak vs OpenSolver, fixed |')
    print('|---|---:|---:|---:|---:|---:|---:|')
    def compare(store,n,field,more=False):
        return ' / '.join(str(sum((r[s][field] > r['open'][field] if more else r[s][field]<r['open'][field])
               for (_,workers), r in store.items() if workers==n)) for s in keys[:2])
    for n in [1,4]:
        scale = ' / '.join(f'{median(fixed[g["id"],1][s]["clock"]/fixed[g["id"],4][s]["clock"] for g in games):.2f}×' for s in keys) if n==4 else '—'
        print('|',n,'|',scale,'|',compare(fixed,n,'exploitability'),'|',compare(clocks,n,'exploitability'),
              '|',compare(clocks,n,'iterations',True),'|',compare(fixed,n,'clock'),'|',compare(fixed,n,'peakKiB'),'|')
    print('\nCounts are wins out of six, v2.0 / candidate. The speedup column gives the three engines in order.\n')
    for n in [1,4]:
        print(f'### {n} worker'+('s' if n>1 else '')+'\n')
        print('| Board | Fixed steps | Setup | Fixed clock | Fixed gap | Peak MiB | Timed steps | Timed gap | Actual clock |')
        print('|---|---:|---:|---:|---:|---:|---:|---:|---:|')
        for g in games:
            a = fixed[g['id'],n]
            c = clocks[g['id'],n]
            def show(source,k,digits=1,div=1):
                return ' / '.join(f'{source[s][k]/div:.{digits}f}' for s in keys)
            print('|',g['board'],'|',g['iterations'],'|',show(a,'setup'),'|',show(a,'clock'),'|',
                  show(a,'exploitability',6),'|',show(a,'peakKiB',1,1024),'|',
                  show(c,'iterations',0),'|',show(c,'exploitability',6),'|',show(c,'clock'),'|')
        for field in ('setup','clock'):
            changes = [r['candidate'][field]/r['base'][field]-1 for (_,workers), r in fixed.items() if workers==n]
            print(f'\nMedian paired {field} change vs v2.0 was {median(changes):+.1%}. '
                  f'The candidate used less time on {sum(v<0 for v in changes)}/6 trees.')
        print()


if __name__ == '__main__':
    summary(Path(sys.argv[1]) if len(sys.argv) > 1 else FIXTURES.parent)
