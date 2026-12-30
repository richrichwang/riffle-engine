"""Verify the archived trajectory, deployment and duplicate-match evidence."""
import hashlib
import json
from pathlib import Path
import statistics
import struct
import sys

ROOT = Path(__file__).resolve().parent
LOG = ROOT / 'records'
sys.path.insert(0,str(ROOT.parent))
from report import summarize, confidence


def records(name):
    return [json.loads(line) for line in (LOG/(name+'.ndjson')).read_text().splitlines()]


def panel(name, first, count, modes):
    games = records(name)
    expected = {(seed, mode, opp, seat) for seed in range(first, first+count)
                for mode in modes for opp in ('4','5') for seat in (0,1)}
    results = {}
    for game in games:
        key = seed,mode,opp,seat = tuple(game[k] for k in ('seed','mode','opponent','seat'))
        expected.remove(key)
        results[key] = game['chips']
        assert sum(g['chips'] for g in game['half_stack'].values()) == game['chips']
        assert sum(g['hands'] for g in game['half_stack'].values()) == 1000
        meta = game['metrics']
        if mode in ('calibrated','cluster-safe','ensemble','priced','legacy','field'):
            assert meta['deals_trained']=={'priced':2**32,'legacy':3*2**30,'field':2415919104}.get(mode,2**24)
        if 'fallback' in meta:
            assert sum(x-y for x,y in meta['policy'].values()) == sum(meta['fallback'].values())
    assert not expected
    summarize(games)
    print('Maximum opposing clock',max(g['seconds'][1] for g in games))
    if 'blend' in modes:
        for opp in ('4','5'):
            diff = [sum(results[i,'ensemble',opp,s]-results[i,'blend',opp,s] for s in (0,1))/40
                    for i in range(first,first+count)]
            print('Ensemble minus blend vs',opp, confidence(diff))
    for mode in modes:
        group = [r for r in games if r['mode']==mode]
        print(mode,'wins',sum(g['chips']>0 for g in group),'of',len(group),
              'bb/100',round(statistics.mean(g['chips'] for g in group)/20,3))
        for opp in ('4','5'):
            picks = [r['metrics'] for r in group if r['opponent']==opp and 'fallback' in r['metrics']]
            if not picks:
                continue
            hits = sum(y for m in picks for _,y in m['policy'].values())
            skip = {k:sum(m['fallback'][k] for m in picks) for k in ('off_tree','unvisited')}
            print('  opponent',opp,'hits',hits,'skips',skip,'applied changes',
                  sum(sum(m.get('switches',{}).values()) for m in picks))


def check_training(name, target, scale, mode):
    last = start = 0
    for row in records(name):
        assert row['scale']==scale and row['learned']==mode
        assert last<row['hands']<=target and row['start'] in (start,last)
        assert row['live']<=row['rows'] and row['visited']<=row['rows']
        assert row['show']<=row['hands'] and row['discards']<=2*row['hands']
        assert abs(row['rate']*row['seconds']-(row['hands']-row['start'])) < row['seconds']*.06+10
        last = row['hands']
        start = row['start']
    assert last==target
    print(name,last,'deals',row['live'],'populated rows')
    return row


def main():
    if not __debug__:
        raise RuntimeError('assertions required')
    for name, digest in json.loads((LOG/'sha256.json').read_text()).items():
        assert hashlib.sha256((ROOT/name).read_bytes()).hexdigest()==digest, name
    export = records('packing')
    for i, name in enumerate(('priced','clustered','calibrated')):
        target = 2**24 if i else 2**32
        last = check_training(name,target,2,i)
        policy = ROOT/(name+'.bin')
        h = struct.unpack('<12Q',policy.read_bytes()[:96])
        assert h[3:8] == (target,2,i,15,last['rows'])
        assert h[8:]==tuple(last[k] for k in ('nodes','show','discards','populationDeals'))
        row = export[i]
        assert row['bytes']==policy.stat().st_size and row['hands']==target
        assert row['served']==last['live'] and row['learned']==i
        assert row['extraLossChips']<.11
    check_training('wide',2**28,16,0)
    for r in records('duels'):
        assert 0<=r['wins']+r['losses']<=r['pairs'] and r['se']>=0
        if not r.get('stages',63):
            assert r['bb100']==r['se']==0
    long = [r for r in records('duels') if r['pairs']==50_000_000]
    assert {r['seed'] for r in long}>={237012,239578,239579}
    for r in long:
        print(r['candidate'],'vs',r['rival'],r['bb100'],'paired SE',r['se'])
    panel('matches',23400,6,['match','legacy','priced','calibrated','cluster-safe','ensemble','field'])
    panel('confirmation',23780,10,['match','blend','ensemble','field'])


if __name__=='__main__':
    main()
