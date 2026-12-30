"""Check archived evidence without running a training job or native solver."""
import json
from .engine import HERE, Predictor
from .rivers import summary
from .turns import summarize
from .train import as_text, scenarios, held_turns


def rows(stem):
    return [json.loads(s) for s in (HERE/(stem+'.ndjson')).read_text().splitlines()]


def audit():
    meta=json.loads((HERE/'training.json').read_text())
    assert meta['bytes']==(HERE/'weights.npz').stat().st_size
    assert meta['games']==4800 and meta['labels']==195831
    Predictor()
    a,b=rows('rivers'),rows('resolve')
    assert len(a)==len(b)==120
    for (board,r,t),row,z in zip(scenarios(120,False),a,b):
        assert as_text(board)==row['board'] and list(map(len,r))==row['hands']
        assert t.lines==tuple(map(tuple,row['lines'])) and t.stack==row['stack']
        assert abs(z['gap']-z['base_gap']-sum(z['floor_loss'])/200)<1e-8
        assert row['teacher']['root']<=2*row['gap']+1e-6
    for (board,r,t,seat,price),x in zip(held_turns(),rows('turns')):
        assert x['seat']==seat and x['price']==price and x['board']==as_text(board)
        assert x['lines']==list(map(list,t.lines)) and x['boards']==48
    full=rows('search')
    long=rows('refine')
    native=rows('native')
    assert len(full)==3 and len(long)==len(native)==9
    assert {(r['id'],r['iterations']) for r in native}=={(i,j) for i in (1,2,3) for j in (16,48,384)}
    assert {(r['id'],r['updates'],r['predict']) for r in long}=={
        (i,j,k) for i in (1,2,3) for j,k in ((16,1),(48,1),(48,0))}
    for r in native:
        assert abs((100-sum(r['floorEV']))/2-r['exploitability'])<1e-6
        for t in long:
            if t['id']!=r['id']:
                continue
            assert abs((100-sum(t['floor']))/2-t['gap'])<1e-6
            # All intervals must contain the same modeled game value.
            for u in (0,1):
                assert t['floor'][u]+r['floorEV'][1-u]<=100.0001
    flops=rows('flops')
    assert len(flops)==8
    for i,item in enumerate(flops):
        assert item['id']==i and item['reason']=='expanded'
        assert item['boards']==[1,49,2352] and 0<=item['reach']<=1
        for k in ('base','candidate','result','control','longer'):
            v=item[k]
            assert abs((100-sum(v['floor']))/2-v['gap'])<1e-7
            assert v['floor'][0]-.0001<=v['ev0']<=100.0001-v['floor'][1]
        for u,ok in enumerate(item['accepted']):
            initial=item['base']['floor'][u]
            candidate=item['candidate']['floor'][u]
            final=item['result']['floor'][u]
            assert abs(initial-item['control']['floor'][u])<.0001
            assert abs(final-(candidate if ok else initial))<1e-7
            assert final>=initial-1e-7
    summary(HERE)
    summarize(HERE)
    print('Verified archived flop, turn, river, resolution and control panels.')


if __name__=='__main__':
    audit()
