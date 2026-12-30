"""Cross-score held-out river profiles, then test branch re-solving."""
from .train import scenarios, as_text, HERE
from .engine import Tree,Solver,Predictor,WARM
from .resolve import resolve
from .oracle import lp

from pathlib import Path
from time import perf_counter
import argparse
import json
import numpy as np


def run(solver,net,out,n):
    with (out/'rivers.ndjson').open('w') as f:
        for i,(b,r,t) in enumerate(scenarios(n,False)):
            board=as_text(b)
            methods=['probe','net','teacher']
            times={k:[] for k in methods}
            values={}
            for repeat in range(3):
                offset=(repeat+i)%3
                for k in methods[offset:]+methods[:offset]:
                    start=perf_counter()
                    p=solver.solve(board,r,t,640 if k=='teacher' else WARM)
                    v=net.estimate(p) if k=='net' else p.ev
                    times[k].append(1000*(perf_counter()-start))
                    if k=='teacher':
                        teacher=p
                    values[k]=v
            p=teacher
            optimum,y=lp(p)
            assert p.floors[0]-1e-6<=optimum<=1-p.floors[1]+1e-6
            values['equity']=p.basic[:,2]
            record=dict(id=i,board=board,stack=t.stack,lines=t.lines,hands=list(map(len,r)),
                        decisions=len(t.paths),steps=p.steps,gap=p.gap,optimum=optimum)
            for k,v in values.items():
                root=float(p.mass[:p.left]@v[:p.left])
                record[k]=dict(mae=float(p.mass@abs(v-y)/2),root=abs(root-optimum))
                if k in times:
                    record[k]['ms']=times[k]
            print(json.dumps(record),file=f,flush=True)
    with (out/'resolve.ndjson').open('w') as f:
        for i,(b,r,t) in enumerate(scenarios(n,False)):
            board=as_text(b)
            base=solver.solve(board,r,t,128)
            if i%2==0:
                price=37
                while (0,price) in t.paths:
                    price+=1
                line=(0,price)
                more=[(t.stack,)]
            else:
                # Select the least reached legal aggression history. The
                # resolver independently decides whether to intervene.
                scores={():1.}
                from .resolve import posterior
                for path in t.paths:
                    if path and path[-1]>0:
                        scores[path]=posterior(base,path,.01)[0]
                line=min((p for p in scores if p),key=scores.get)
                more=[]
            decision=resolve(solver,board,r,t,line,extensions=more,steps=128,
                             refine=640,rare=.002,noise=.01,tolerance=.001)
            z=decision
            row=dict(id=i,line=line,reason=z.reason,reach=z.reach,accepted=z.accepted,
                     base_gap=z.base.gap,gap=z.result.gap,floor_loss=z.floor_loss.tolist(),
                     proposed_loss=((z.base.floors-z.candidate.floors)*t.pot).tolist())
            print(json.dumps(row),file=f,flush=True)


def summary(out):
    rows=[json.loads(s) for s in (out/'rivers.ndjson').read_text().splitlines()]
    print('River boards',len(rows),'decisions',max(r['decisions'] for r in rows))
    for k in ('equity','probe','net','teacher'):
        print(k,'MAE and root',np.mean([[r[k]['mae'],r[k]['root']] for r in rows],axis=0))
        if k!='equity':
            print('Median ms',np.median([np.median(r[k]['ms']) for r in rows]))
    print('River median speedup',np.median([np.median(r['teacher']['ms'])/np.median(r['net']['ms']) for r in rows]))
    print('Net better than raw probe',sum(r['net']['mae']<r['probe']['mae'] for r in rows))
    audit=[json.loads(s) for s in (out/'resolve.ndjson').read_text().splitlines()]
    assert [r['id'] for r in rows]==[r['id'] for r in audit]==list(range(len(rows)))
    for k in ('expanded','rare','common'):
        a=[r for r in audit if r['reason']==k]
        print(k,len(a),'seats accepted',sum(sum(r['accepted']) for r in a))
    print('Max floor cost proposed and final',
          [max(max(r[k]) for r in audit) for k in ('proposed_loss','floor_loss')])
    assert max(max(r['floor_loss']) for r in audit)<.0010001
    assert np.mean([r['net']['mae']-r['probe']['mae'] for r in rows])<0


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--lib')
    p.add_argument('--out',type=Path,default=HERE)
    p.add_argument('--games',type=int,default=120)
    args=p.parse_args()
    if args.lib:
        run(Solver(args.lib),Predictor(args.out/'weights.npz'),args.out,args.games)
    summary(args.out)
