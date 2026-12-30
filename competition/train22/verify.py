"""Offline integrity checks for archived training, arena and competition runs."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from statistics import median
from itertools import product

from pack import unpack, dist, checkpoint, TOSS0, POST0

HERE=Path(__file__).resolve().parent
def rows(file):
    return [json.loads(s) for s in (HERE/file).read_text().splitlines()]


def check_training(state):
    log=rows('training.ndjson')
    last=log[-1]
    hands=last['hands']
    assert hands==3221225472 and last['epoch']==12288
    prev=0
    stages={}
    for r in log:
        assert r['ranks']==1 and r['workersPerRank']==9
        assert r['seed']==22022027 and r['batch']==262144
        assert r['hands']==r['epoch']*r['batch']>prev
        assert r['showdowns']<=r['discards']/2<=r['hands']
        assert r['discards']%2==0 and 0<r['nodes']<=18*r['hands']
        assert r['start'] in stages or r['start']==prev
        assert abs((r['hands']-r['start'])/r['seconds']/r['dealsPerSecond']-1)<1e-6
        stages[r['start']]=r['seconds']
        prev=r['hands']
    wall=sum(stages.values())
    print(f'{hands:,} trajectories, {last["nodes"]:,} decisions, {last["showdowns"]:,} showdowns')
    print(f'{wall:.3f} internal seconds, {hands/wall:,.0f} hands/s across {len(stages)} stages')
    blob=(HERE/'trained.rfl').read_bytes()
    cert=json.loads((HERE/'certificate.json').read_text())
    count,bound,policy=unpack(blob)
    assert sha256(blob).hexdigest()==cert['sha256']
    assert len(blob)==cert['fileBytes'] and count==hands==cert['hands']
    assert sum(p is not None for p in policy)==last['usedRows']==cert['trainedRows']
    assert cert['worstFloorLossChips']<=bound==.1
    print(f'{len(blob):,} policy bytes, certified extra floor loss {cert["worstFloorLossChips"]:.7f} chips')
    if state:
        h,before=checkpoint(state)
        assert h[3:10]==tuple(last[k] for k in ('seed','hands','epoch','nodes','showdowns','discards','batch'))
        tv=[0.]*5
        for i,(a,b) in enumerate(zip(before,policy)):
            assert (a is None)==(b is None)
            if a is not None:
                j=0 if i<TOSS0 else 1 if i<POST0 else 2+(i-POST0)//7680
                tv[j]=max(tv[j],dist(a,b))
        assert max(abs(x-y) for x,y in zip(tv,cert['maxTV']))<1e-12
        assert abs(800*(2*sum(tv)-tv[1])-cert['worstFloorLossChips'])<1e-10
        print('Checkpoint probabilities and per-street certificate checked')
    audits=rows('response.ndjson')
    assert [r['seed'] for r in audits]==list(range(28800,28808))
    for r in audits:
        for j in range(7):
            assert -400<=-r['br1'][j]<=r['ev0'][j]+1e-8<=r['br0'][j]+2e-8<=400.000001
    for j,name in enumerate(['all','preflop','discard','flop','turn','river'],1):
        limit=cert['worstFloorLossChips'] if j==1 else cert['maxTV'][j-2]*(800 if j==3 else 1600)
        change=[r[k][j]-r[k][0] for r in audits for k in ('br0','br1')]
        assert max(map(abs,change))<=limit+1e-9
        print(f'{name} worst observed extra response gain {max(change):.8f} chips')
    data=rows('scaling.ndjson')
    expected=set(product((1,4,9),(1,2,3)))
    for x in data:
        n=x['workersPerRank']
        expected.remove((n,x['trial']))
        assert x['hands']==4194304 and len(x['cpus'])==n
    assert not expected
    for n in (1,4,9):
        speed=median(x['dealsPerSecond'] for x in data if x['workersPerRank']==n)
        if n==1:
            base=speed
        print(f'{n} workers median {speed:,.0f} hands/s, {speed/base:.2f}x')
    check_sustained('sustained.ndjson')
    check_sustained('sustained-final.ndjson')
    check_native('native-scale22.ndjson')
    check_native('native-checked22.ndjson')
    check_parallel(hands,last)
    rivals={1048576,67108864,1073741824}
    for x in rows('arena.ndjson'):
        rivals.remove(x['rival'])
        assert x['candidate']==hands and x['pairs']==2000000
        print(f"vs {x['rival']:,} hands, {x['bb100']:+.3f} bb/100, SE {x['se']:.3f}")
    assert not rivals
    return hands


def check_sustained(name):
    print(name)
    sustained=rows(name)
    expected=set(product((4,9),(262144,1048576),range(1,5)))
    for x in sustained:
        n=x['workersPerRank']
        expected.remove((n,x['batch'],x['trial']))
        assert x['hands']==16777216 and len(x['cpus'])==n
        assert x['epoch']*x['batch']==x['hands'] and x['seed']==112000+x['trial']
    assert not expected
    for batch,n in product((262144,1048576),(4,9)):
        speed=median(x['dealsPerSecond'] for x in sustained
                     if x['workersPerRank']==n and x['batch']==batch)
        print(f'{batch:,} per batch, {n} workers, median {speed:,.0f} hands/s')


def check_parallel(hands,last):
    dense,=rows('oversubscribed.ndjson')
    sparse,large,resumed=rows('max-team.ndjson')
    assert dense['workersPerRank']==128 and sparse['rootPeakKiB']<dense['rootPeakKiB']
    for k in ('hands','seed','workersPerRank','nodes','showdowns','discards','usedRows'):
        assert dense[k]==sparse[k]
    assert large['workersPerRank']==resumed['workersPerRank']==256
    assert large['hands']==262144 and resumed['start']==hands
    assert resumed['hands']==hands+1048576 and resumed['epoch']==last['epoch']+4
    assert resumed['seed']==last['seed']
    mpi,hybrid,target=rows('parity.ndjson')
    assert mpi['cpu']['sha256']==mpi['mpi']['sha256']
    assert target['cpu']['sha256']==target['offloadHost']['sha256']
    assert hybrid['mpi']['workersPerRank']==hybrid['mpi']['ranks']==2


def check_native(name):
    print(name)
    native=rows('../../research/solver/'+name)
    todo=set(product(('f1','f2','f3'),(1,4,9),range(3)))
    accuracy={}
    for r in native:
        todo.remove((r['id'],r['threads'],r['rep']))
        assert r['iterations']==32 and r['clock']>0
        metrics=[r[k] for k in ('ev','floorEV','exploitability')]
        assert accuracy.setdefault(r['id'],metrics)==metrics
    assert not todo
    times=[[median(r['clock'] for r in native if r['id']==i and r['threads']==t)
            for t in (1,4,9)] for i in sorted(accuracy)]
    print('Median paired native speedups vs 1 worker',*[round(median(t[0]/t[j] for t in times),2) for j in (1,2)])


def field(hands,file,start,n,modes):
    print(file)
    results=rows(file)
    missing=set(product(range(start,start+n),('4','5'),(0,1),modes))
    digests={}
    for x in results:
        missing.remove(tuple(x[k] for k in ('seed','opponent','seat','mode')))
        assert digests.setdefault(x['seed'],x['deals'])==x['deals']
        assert x['hands']==1000 and sum(v['hands'] for v in x['half_stack'].values())==1000
        assert sum(v['chips'] for v in x['half_stack'].values())==x['chips']
        assert 0<x['seconds'][0]<50 and 0<x['seconds'][1]<40 and 0<x['metrics']['peak_kib']<10**9/1024
        if x['mode'] in ('trained','hybrid','selective'):
            assert x['metrics']['deals_trained']==hands
        if x['mode']=='selective':
            for street,count in x['metrics']['switches'].items():
                assert 0<=count<=x['metrics']['policy'][street][1]
    assert not missing and len(set(digests.values()))==n
    print('policy, wins/ties/games vs 4 and 5, max seconds, max MiB, served / queried')
    for mode in modes:
        records=[x for x in results if x['mode']==mode]
        outcomes=[]
        for opponent in ('4','5'):
            nets=[x['chips'] for x in records if x['opponent']==opponent]
            outcomes.append((sum(y>0 for y in nets),nets.count(0),len(nets)))
        calls=[v for x in records for v in x['metrics'].get('policy',{}).values()]
        hits=sum(x[1] for x in calls)
        total=sum(x[0] for x in calls)
        assert hits<=total
        print(mode, outcomes, max(x['seconds'][0] for x in records),
              round(max(x['metrics']['peak_kib'] for x in records)/1024,2),hits,total)
        if mode=='selective':
            print('Selective overrides',sum(sum(x['metrics']['switches'].values()) for x in records))
    print('Max independent CFR+ seconds',max(x['seconds'][1] for x in results if x['opponent']=='5'))
    return set(digests.values())


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--checkpoint',type=Path)
    ap.add_argument('--skip-field',action='store_true')
    args=ap.parse_args()
    hands=check_training(args.checkpoint)
    if not args.skip_field:
        a=field(hands,'matches.ndjson',22341,8,['match','trained','hybrid','blend'])
        b=field(hands,'held.ndjson',22401,8,['match','trained','selective'])
        c=field(hands,'confirm.ndjson',22501,24,['match','selective'])
        assert len(a|b|c)==40
