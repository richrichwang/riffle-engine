"""Compare the two larger independent runs with the original six and nine-seat games."""
import json
import math
import sys
from pathlib import Path

if not __debug__:
    raise RuntimeError('Tests require assertions')

def records(path):
    rows = {}
    for line in path.read_text().splitlines():
        row = json.loads(line)
        n = len(row['input']['stacks'])
        if n in (6, 9):
            assert n not in rows
            rows[n] = row
    assert set(rows) == {6, 9}
    return rows

folder = Path(__file__).parent
before = records(folder / 'runs.ndjson')
after = records(Path(sys.argv[1]) if len(sys.argv) > 1 else folder / 'scale.ndjson')

def validate(n):
    a, b = before[n], after[n]
    factor, seed = (5, 22336) if n == 6 else (10, 22339)
    assert b['input'] == {**a['input'], 'deals': factor * a['input']['deals'], 'seed': seed}
    for key in ('decisions','terminals','actionSlots','infosets','combos','buckets',
                'quantized','responseDeals','testDeals','snapshots'):
        assert a['metrics'][key] == b['metrics'][key]
    assert a['root']['actions'] == b['root']['actions']
    for row in (a, b):
        m = row['metrics']
        assert len(m['seats']) == n and row['root']['seat'] == 2
        for key in ('deals','seed','responseDeals','testDeals'):
            assert m[key] == row['input'][key]
        assert m['trainAttempts'] == m['deals'] < m['trainNodeVisits']
        assert 0 < m['trainSeconds'] < row['elapsedMs']/1000
        assert 0 <= m['unvisited'] < m['infosets']
        assert 0 < m['peakKiB'] and m['quantized']
        assert abs(sum(v['ev'] for v in m['seats'])) < 1e-7
        for v in m['seats']:
            assert all(math.isfinite(x) for x in v.values())
            assert min(v['se'], v['deviationSE']) >= 0
        for hand in row['root']['examples'].values():
            assert hand['visits'] > 0
            p = hand['strategy']
            assert len(p) == len(row['root']['actions']) and min(p) >= 0
            assert all(abs(255*x - round(255*x)) < 1e-8 for x in p)
            assert sum(round(x*255) for x in p) == 255

print('| Seats | Training deals | Visited private rows | Coverage | Training s | Total s | Peak MiB |')
print('|---|---:|---:|---:|---:|---:|---:|')
for n in (6,9):
    validate(n)
    for runs in (before,after):
        row = runs[n]
        m = row['metrics']
        visited = m['infosets']-m['unvisited']
        print(f"| {n} | {m['deals']:,} | {visited:,} / {m['infosets']:,} | {visited/m['infosets']:.2%} |"
              f" {m['trainSeconds']:.2f} | {row['elapsedMs']/1000:.2f} | {m['peakKiB']/1024:.1f} |")

print()
print('| Seats | Player | Larger run EV ± SE | Earlier gain ± SE | Larger run gain ± SE |')
print('|---|---|---:|---:|---:|')
for n in (6,9):
    a, b = before[n]['metrics'], after[n]['metrics']
    for i,(x,y) in enumerate(zip(a['seats'], b['seats'])):
        seat = ['SB','BB'][i] if i<2 else 'BTN' if i==n-1 else 'UTG' if i==2 else f'UTG+{i-2}'
        print(f"| {n} | {seat} | {y['ev']:+.3f} ± {y['se']:.3f} |"
              f" {x['deviationGain']:+.3f} ± {x['deviationSE']:.3f} |"
              f" {y['deviationGain']:+.3f} ± {y['deviationSE']:.3f} |")
