"""Synthetic multi-size river continuations. No third-party hand histories."""
import argparse
import json
import warnings
from time import perf_counter
from pathlib import Path
import numpy as np

from .engine import Solver, Tree, WARM, Predictor, HERE
from ..value22.continuation import CARDS


def board_id(public):
    by_suit=[0]*4
    for c in public:
        by_suit[c%4]|=1<<(c//4)
    return tuple(sorted(by_suit))


def sample(rng,n=5,big=False):
    public=rng.choice(52,size=n,replace=False).tolist()
    dead=set(public)
    ranks={x//4 for x in public}
    ranges=[]
    for _ in (0,1):
        size=rng.integers(36,65) if big else rng.integers(10,32)
        r={}
        shift,hit=rng.uniform(-.5,2.3,2)
        while len(r)<size:
            a,b=sorted(rng.integers(52,size=2))
            if a in dead or b in dead or a==b:
                continue
            strength=(a//4+b//4)/24+.6*(a//4==b//4)+.15*(a%4==b%4)
            if rng.random()>np.exp(min(0.,shift*(strength-1))):
                continue
            tilt=hit*((a//4 in ranks)+(b//4 in ranks))
            r[CARDS[a]+CARDS[b]]=float(rng.uniform(.07,1)*np.exp(tilt))
        ranges.append(r)
    return public,ranges


def menu(rng,deep=False):
    stack=int(rng.integers(80,401))
    lines=[]
    def visit(path,remaining):
        hi=path[-1] if path else 0
        lo=path[-2] if len(path)>=2 else 0
        if hi>=stack:
            return
        minimum=min(stack,hi+max(1,hi-lo))
        sizes={stack} if rng.random()<.65 else set()
        count=int(rng.integers(1 if hi==0 else 0,4 if not hi else 3))
        for _ in range(count):
            sizes.add(min(stack,max(minimum,hi+int((100+2*hi)*rng.uniform(.18,1.4)))))
        for z in sorted(sizes):
            lines.append(path+(z,))
            if z<stack and remaining>0:
                visit(lines[-1],remaining-1)
    for p in ((),(0,)):
        if rng.random()>.15:
            visit(p,3 if deep else int(rng.integers(0,3)))
    return Tree(100,stack,lines if lines else [(stack,),(0,stack)])


def as_text(board):
    return ' '.join(CARDS[c] for c in board)


def held_turns(n=24):
    rng=np.random.default_rng(232099)
    for i in range(n):
        b,r=sample(rng,4,i%4==0)
        t=menu(rng,i%3==0)
        yield b,r,t,i%2,int(rng.integers(7,42))


def scenarios(n,train=True):
    rng=np.random.default_rng(232301 if train else 232302)
    used={board_id(b+[c]) for b,*_ in held_turns() for c in range(52) if c not in b}
    i=0
    while i<n:
        b,r=sample(rng,big=not train and i%4==0)
        key=board_id(b)
        hold=sum((j+1)*m for j,m in enumerate(key))%7==0
        if hold==train or key in used:
            continue
        used.add(key)
        yield b,r,menu(rng,not train and i%3==0)
        i+=1


def fit(solver,out,n,epochs):
    from sklearn import __version__
    from sklearn.neural_network import MLPRegressor
    from sklearn.preprocessing import StandardScaler
    from sklearn.exceptions import ConvergenceWarning
    start=perf_counter()
    records=[]
    for i,(board,ranges,t) in enumerate(scenarios(n)):
        p=solver.solve(as_text(board),ranges,t,320)
        assert abs(p.mass@p.ev-1)<1e-8 and p.gap>=-1e-8
        records.append((p.features(),p.ev-p.warm[0],p.mass,p.gap,len(t.paths)))
        if (i+1)%500==0:
            print(i+1,'boards',round(perf_counter()-start,2),flush=True)
    x,y,w,gaps,decisions=zip(*records)
    x=np.vstack(x).astype('f')
    y=np.concatenate(y).astype('f')*40
    w=np.concatenate(w).astype('f')
    del records
    normal=StandardScaler()
    z=normal.fit_transform(x)
    model=MLPRegressor(hidden_layer_sizes=(48,24),batch_size=1024,alpha=1e-4,
                       learning_rate_init=.002,max_iter=epochs,n_iter_no_change=epochs+1,
                       random_state=232300)
    train0=perf_counter()
    with warnings.catch_warnings():
        warnings.simplefilter('ignore',ConvergenceWarning)
        model.fit(z,y,sample_weight=w/w.mean())
    end=perf_counter()
    params=dict(mean=normal.mean_.astype('f'),scale=normal.scale_.astype('f'))
    for i,(a,b) in enumerate(zip(model.coefs_,model.intercepts_)):
        params['a'+str(i)],params['b'+str(i)]=a,b
    out.mkdir(parents=True,exist_ok=True)
    f=out/'weights.npz'
    np.savez_compressed(f,**params)
    err=float(np.max(abs(Predictor(f).residual(x)-model.predict(z)/40)))
    assert err<1e-5
    stats=dict(games=n,labels=len(z),epochs=epochs,warm=WARM,teacher_limit=320,
               shapes=len(set(decisions)),max_decisions=max(decisions),
               teacher_mean_gap=float(np.mean(gaps)),teacher_max_gap=max(gaps),
               teacher_median_gap=float(np.median(gaps)),generation_seconds=train0-start,
               fit_seconds=end-train0,numpy=np.__version__,sklearn=__version__,
               max_reload_error=err,bytes=f.stat().st_size)
    (out/'training.json').write_text(json.dumps(stats,indent=2)+'\n')
    print(stats)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('library')
    parser.add_argument('--games',type=int,default=4800)
    parser.add_argument('--epochs',type=int,default=30)
    parser.add_argument('--out',type=Path,default=HERE)
    args=parser.parse_args()
    fit(Solver(args.library),args.out,args.games,args.epochs)
