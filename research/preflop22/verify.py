"""Verify and summarize the archived multiway checkdown studies with Python 3."""
import json
import math
from pathlib import Path

base=Path(__file__).parent
def records(name):
    return [json.loads(s) for s in (base/name).read_text().splitlines()]

rows=records('runs.ndjson')
before=records('rejection.ndjson')
assert len(rows)==4 and len(before)==2
assert [r['metrics']['quantized'] for r in rows]==[False,True,True,True]
assert rows[0]['metrics']['trainNodeVisits']==rows[1]['metrics']['trainNodeVisits']
assert rows[0]['metrics']['trainAttempts']==rows[1]['metrics']['trainAttempts']

print('| Seats | Training deals | Weight precision | Decisions | Infosets visited | Training s | Total s | Peak MiB |')
print('|---|---:|---|---:|---:|---:|---:|---:|')
for row in rows:
    m=row['metrics']
    n=len(m['seats'])
    a=row['input']
    assert m['trainAttempts']>=m['deals']==a['deals']
    assert m['responseDeals']==a['responseDeals'] and m['testDeals']==a['testDeals']
    assert m['maxRoundingTV']<=.011 and m['trainSeconds']>0
    assert 0<=m['unvisited']<=m['infosets']<=m['actionSlots']
    assert n==len(a['stacks'])==len(a['ranges']) and m['seed']==a['seed']
    if n>3:
        old=before[n//3-2]
        assert old['input']['stacks']==a['stacks']
        assert old['metrics']['trainAttempts']>m['trainAttempts']==m['deals']
        assert old['metrics']['actionSlots']==m['actionSlots']
    for hand in row['root']['examples'].values():
        assert hand['visits']>0 and abs(sum(hand['strategy'])-1)<1e-8
        assert len(hand['strategy'])==len(row['root']['actions'])
        if m['quantized']:
            assert sum(round(x*255) for x in hand['strategy'])==255
    assert abs(sum(s['ev'] for s in m['seats']))<1e-7
    for s in m['seats']:
        assert all(math.isfinite(v) for v in s.values())
        assert s['se']>=0 and s['deviationSE']>=0
    print('|',n,'|',f"{m['deals']:,}",'|','8-bit' if m['quantized'] else 'Float','|',
          f"{m['decisions']:,} | {1-m['unvisited']/m['infosets']:.2%} |",
          f"{m['trainSeconds']:.2f} | {row['elapsedMs']/1000:.2f} | {m['peakKiB']/1024:.1f} |")
print()
print('| Seats | Player | Frozen EV ± SE | Fitted unilateral gain ± SE |')
print('|---|---|---:|---:|')
for row in rows:
    m=row['metrics']
    n=len(m['seats'])
    label=str(n)+' ('+('8-bit' if m['quantized'] else 'float')+')'
    for i,s in enumerate(m['seats']):
        seat=['SB','BB'][i] if i<2 else 'BTN' if i==n-1 else 'UTG' if i==2 else f'UTG+{i-2}'
        print('|',label,'|',seat,'|',f"{s['ev']:+.3f} ± {s['se']:.3f} |",
              f"{s['deviationGain']:+.3f} ± {s['deviationSE']:.3f} |")
