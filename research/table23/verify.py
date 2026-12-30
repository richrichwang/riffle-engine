"""Check held-out statistics without compiling or executing any solver."""
import json
from pathlib import Path

rows = [json.loads(line) for line in Path(__file__).with_name('runs.ndjson').read_text().splitlines()]
assert len(rows) == 7
assert sum(row['result']['deals'] for row in rows) == 760000
for row in rows:
    s, r = row['spot'], row['result']
    assert s['deals'] == r['deals'] and s['testDeals'] == r['testDeals'] == 20000
    assert len(r['seats']) == len(s['stacks']) and r['trainingLeaves'] >= r['deals']
    assert r['rows'] == sum(x['rows'] for x in r['streets']) <= s['maxRows']
    assert all(0 <= st['hits'] <= st['queries'] for st in r['streets'])
    assert all(seat['se'] >= 0 and seat['pressureSE'] >= 0 and seat['passiveSE'] >= 0 for seat in r['seats'])
    assert abs(sum(seat['netChips'] for seat in r['seats']) + r['fee'] - s.get('pot',0)) < 1e-7
    if 'tournament' in s:
        assert abs(sum(seat['initialIcm'] for seat in r['seats'])-sum(s['tournament']['payouts']))<1e-7
        assert abs(sum(seat['ev']-seat['bounty'] for seat in r['seats'])) < 1e-7
    if 'rake' in s:
        assert 0 < r['fee'] <= s['rake']['cap']
    if row['id'] == 'cash-9-200000':
        assert r['saturatedVisits']>0
    else:
        assert not r['saturatedVisits']
    hits = ['%.2f%%'%(100*st['hits']/st['queries']) if st['queries'] else '–' for st in r['streets']]
    gains=[(seat[name+'Gain'],seat[name+'SE'],p,name) for p,seat in enumerate(r['seats'])
           for name in ('passive','pressure')]
    gain,se,seat,policy=max(gains)
    print(row['id'],r['rows'],*hits,f'{policy} seat {seat} {gain:+.4f} ± {se:.4f}')

pooled = [json.loads(line) for line in Path(__file__).with_name('pooled.ndjson').read_text().splitlines()]
assert [r['spot']['seed'] for r in pooled] == [230093, 231617, 237029, 237169]
baseline = rows[-1]['result']
for item in pooled:
    spot, result = item['spot'], item['result']
    pool = result['pool']
    assert spot['deals'] == 200000 and spot['testDeals'] == 20000 and spot['deviationDeals'] == 3000
    assert result['rows'] <= spot['maxRows'] == 600000
    assert len(spot['flop']['sizes']) == (2 if spot['seed'] == 237169 else 1)
    assert pool['rows'] <= spot['poolRows'] == 100000
    assert result['peakKiB'] < 300*1024
    assert abs(sum(p['netChips'] for p in result['seats'])) < 1e-7
    if spot['seed'] == baseline['seed']:
        for field in ('trainingLeaves', 'trainAttempts', 'saturatedVisits'):
            assert baseline[field] == result[field]
    for policy in ('pressure', 'passive'):
        z = pool[policy]
        mean = sum(p[policy+'Gain'] for p in result['seats'])/9
        assert abs(z['pooled'] - mean) < 1e-8
        if spot['seed'] == baseline['seed']:
            before = sum(p[policy+'Gain'] for p in baseline['seats'])/9
            assert abs(z['control'] - before) < 1e-8
        assert abs(z['control'] + z['delta'] - mean) < 1e-8
        assert z['pairedSE'] > 0
    for i,(c,p) in enumerate(zip(pool['streets'], result['streets'])):
        if spot['seed'] == baseline['seed']:
            b = baseline['streets'][i]
            assert (c['controlQueries'], c['controlHits']) == (b['queries'], b['hits'])
            assert (b['rows'],b['trainVisits']) == (p['rows'],p['trainVisits'])
        assert 0 < c['controlHits'] < c['controlHits']+c['controlFallback'] <= c['controlQueries']
        assert 0 < p['hits'] < p['hits']+c['fallbackHits'] <= p['queries']
    z = pool['pressure']
    before = 100*c['controlHits']/c['controlQueries']
    after = 100*(c['controlHits']+c['controlFallback'])/c['controlQueries']
    live = 100*(p['hits']+c['fallbackHits'])/p['queries']
    print(f"{spot['seed']} river {before:.2f}% -> {after:.2f}% ({live:.2f}% on new paths)",
          f"pressure {z['control']:+.3f} -> {z['pooled']:+.3f}, paired SE {z['pairedSE']:.3f}")
