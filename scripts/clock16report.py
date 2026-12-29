"""Median, nearest-rank tail quantiles and all deadline misses in the 50 ms panel."""
import json
from math import ceil
from pathlib import Path
from statistics import mean, median

ROOT = Path(__file__).resolve().parents[1] / 'research' / 'solver'


def read(name):
    return list(map(json.loads, (ROOT / (name + '.ndjson')).read_text().splitlines()))


def percentile(column, p):
    return sorted(column)[ceil(len(column) * p) - 1]


def profile(label, scores):
    times = [s['total'] for s in scores]
    first = [s["firstUpdate"] for s in scores if s["firstUpdate"] is not None]
    updates = [s['iterations'] for s in scores]
    print(label, len(scores), 'first p50/p99/max', round(median(first), 4),
          percentile(first, .99),max(first), 'min/median steps', min(updates),median(updates),
          'p50/p95/p99/max total', round(median(times),4),percentile(times,.95),
          percentile(times,.99),max(times),'late',sum(t>50 for t in times),
          'mean gap bp',round(100*mean(x['gap'] for x in scores if x['gap'] is not None),6), 'rejected', sum(s['gap'] is None for s in scores))
    print('  slowest',max(scores,key=lambda s:s['total']))


header, *data = read('clock16')
assert len(data)==header['coldRounds'] + 36*header['rounds']
for cold in (True,False):
    print('Fresh process' if cold else 'Warm')
    for name in header['names']:
        scores=[dict(i=row['i'],r=row['r'], **dict(zip(header['fields'],row['scores'][name],strict=True))) for row in data if row['cold']==cold]
        profile(name,scores)
        if not cold:
            print('  Qs 8s 9h Qh As steps', [s['iterations'] for s in scores if s['i']==42])
for report in ['small15clock','clock16-peer']:
    h,*records=read(report)
    print(report)
    for j,name in enumerate(h['names']):
        scores=[r['scores'][j] for r in records if r['round']]
        assert len(scores)==108 and h['ms']==50
        clocks=[x['clockMs'] for x in scores]
        steps=[x['iterations'] for x in scores]
        edges=[mean(s['edgeVsPeer'] for s in scores[k::36]) for k in range(36)]
        print(name,'min/median steps',min(steps),median(steps),'p99/max train ms',
              round(percentile(clocks,.99),4),round(max(clocks),4),
              'mean gap bp',round(100*mean(s['gap'] for s in scores),6),
              'edge bp',round(100*mean(edges),6),'positive boards',sum(e>0 for e in edges))

from collections import Counter
forced,*workers=read('clock16-worker')
assert forced['stall'] and len(workers)==36
print('Forced pause',forced)
print('Setup ms baseline / all (medians)', median(w['baselineMs'] for w in workers),median(w['setupMs'] for w in workers))
scores=[s for w in workers for s in w['scores']]
wall=[s['elapsed'] for s in scores]
print('Worker sources',Counter(s['source'] for s in scores))
print('Prepared, p50/p95/p99/max ms',median(wall),percentile(wall,.95),percentile(wall,.99),max(wall),'late',sum(t>50 for t in wall),'gap bp',100*mean(s['gap'] for s in scores))
