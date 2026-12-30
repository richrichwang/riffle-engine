"""Turn decision tests. Same game, fixed ranges, known terminal river menus."""
import argparse
import json
import numpy as np
from time import perf_counter
from pathlib import Path

from .train import held_turns, as_text, HERE
from .engine import Solver, Predictor, Tree, WARM
from .turn import continuation,turn_search


def benchmark(solver,net,out):
    with (out/'turns.ndjson').open('w') as out_file:
        for i,(b,r,t,seat,price) in enumerate(held_turns()):
            board=as_text(b)
            methods=['probe','net','teacher']
            times={k:[] for k in methods}
            values={}
            selected=slice(len(r[0]),None) if seat else slice(None,len(r[0]))
            for rep in range(2):
                for k in methods[::1 if (i+rep)%2==0 else -1]:
                    start=perf_counter()
                    res=continuation(solver,board,r,t,steps=WARM if k=='probe' else 640,
                                     net=net if k=='net' else None)
                    times[k].append(1000*(perf_counter()-start))
                    values[k]=res['value'][selected]-price
                    if k=='teacher':
                        gap=(res['mass']@res['best']/t.pot-1)/2
            mass=res['mass'][selected]
            truth=values['teacher']
            row=dict(id=i,board=board,seat=seat,price=price,stack=t.stack,lines=t.lines,
                     hands=list(map(len,r)),boards=res['boards'],teacher_gap=float(gap))
            close=abs(values['net'])<=3
            row['fallback_mass']=float(mass@close)
            values['fallback']=np.where(close,truth,values['net'])
            for k,v in values.items():
                wrong=(v>=0)!=(truth>=0)
                row[k]=dict(mae=float(mass@abs(v-truth))/100,
                            disagreement=float(mass@wrong),loss=float(mass@(abs(truth)*wrong))/100)
                if k in times:
                    row[k]['ms']=times[k]
            print(json.dumps(row),file=out_file,flush=True)


def future(line,pot,stack):
    small=max(1,min(stack,pot//2))
    bets=[(stack,),(0,stack)]
    if small<stack:
        bets+=[(small,stack),(0,small,stack)]
    return Tree(pot,stack,bets)


def search(solver,net,out):
    games=[Tree(100,200,[(50,200),(0,50,200)]),
           Tree(100,320,[(35,100,320),(95,320),(0,80,320)]),
           Tree(100,240,[(50,110,240),(0,70,240),(240,)])]
    with (out/'search.ndjson').open('w') as fh:
        for i,(b,r,*_) in enumerate(held_turns(4)):
            if i==0:
                continue
            t=games[i-1]
            row=dict(id=i,board=as_text(b),stack=t.stack,lines=t.lines,hands=list(map(len,r)),
                     updates=16,final=384)
            for k in ('probe','net','reference'):
                start=perf_counter()
                s=turn_search(solver,as_text(b),r,t,future,net=net if k=='net' else None,
                              updates=row['updates'],steps=WARM if k=='probe' else 96,refine=row['final'])
                row[k]=dict(ms=1000*(perf_counter()-start),ev=s.chips.tolist(),
                            floor=s.floor.tolist(),gap=s.gap,histories=len(s.histories))
            print(json.dumps(row),file=fh,flush=True)


def summarize(out):
    rows=[json.loads(s) for s in (out/'turns.ndjson').read_text().splitlines()]
    assert [x['id'] for x in rows]==list(range(24))
    print('Holdout turns',len(rows),'teacher gap',np.mean([r['teacher_gap'] for r in rows]))
    for k in ('probe','net','teacher','fallback'):
        print(k,[np.mean([r[k][q] for r in rows]) for q in ['mae','disagreement','loss']])
        if k!='fallback':
            print('Median ms',np.median([np.median(r[k]['ms']) for r in rows]))
    print('Median paired speedup',np.median([np.median(r['teacher']['ms'])/np.median(r['net']['ms']) for r in rows]))
    print('Fallback mass',np.mean([r['fallback_mass'] for r in rows]))
    a=[json.loads(s) for s in (out/'search.ndjson').read_text().splitlines()]
    assert [r['id'] for r in a]==[1,2,3]
    for k in ('probe','net','reference'):
        print('Full turn',k,'gaps',[r[k]['gap'] for r in a],'seconds',[r[k]['ms']/1000 for r in a])
        for r in a:
            assert abs(sum(r[k]['ev'])-100)<1e-6 and r[k]['gap']>=-1e-6
            assert abs((100-sum(r[k]['floor']))/2-r[k]['gap'])<1e-6


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--lib')
    p.add_argument('--out',type=Path,default=HERE)
    args=p.parse_args()
    if args.lib:
        s=Solver(args.lib)
        net=Predictor(args.out/'weights.npz')
        benchmark(s,net,args.out)
        search(s,net,args.out)
    summarize(args.out)
