"""Depth-limited turn search. Public actions carry their own exact ranges."""
from dataclasses import dataclass

import numpy as np

from ..value22.continuation import parse, project
from .engine import Tree, WARM, CALL, FOLD, state


def _continuation(solver,b,h,w,n,tree,steps,net):
    """Average conditional hand EVs over the actual private deal law.

    A fixed compatible private pair has 44 possible rivers. Each single
    holding sees the remaining opponent mass after excluding each card.
    """
    if tree.prefix:
        raise ValueError('continuations must start at the root of the river')
    if not 1<=steps<=10**6:
        raise ValueError('invalid iteration count')
    if len(tree.keys)==3:
        net=None
        steps=1
    estimates=[]
    for c in range(52):
        if c in b:
            continue
        keep=(h[:,0]!=c)&(h[:,1]!=c)
        left=int(keep[:n].sum())
        if not left or not keep[n:].any():
            continue
        p=solver._run(np.append(b,np.int32(c)),h[keep],w[keep],left,tree,
                      WARM if net is not None else steps)
        if p is None:
            continue
        opp=p.basic[:,4]*np.where(p.basic[:,0]==0,p.weights[left:].sum(),p.weights[:left].sum())
        # Retain only small arrays. Large games can have millions of policy entries.
        estimates.append((keep,opp,p.mass,p.ev,p.best,p.features() if net is not None else None))
    if not estimates:
        raise ValueError('no compatible rivers')
    if net is not None:
        correction=net.residual(np.vstack([v[-1] for v in estimates]))
    ev,best,reach=np.zeros((3,len(w)))
    start=0
    for keep,opp,mass,value,br,_ in estimates:
        if net is not None:
            value=project(value+correction[start:start+len(opp)],mass,tree.stack/tree.pot)
            start+=len(opp)
        ev[keep]+=opp*value
        best[keep]+=opp*br
        reach[keep]+=opp
    ev=np.divide(ev,reach,out=np.zeros(len(w)),where=reach>0)*tree.pot
    best=np.divide(best,reach,out=np.zeros(len(w)),where=reach>0)*tree.pot
    return ev,best,reach/44,len(estimates)


def continuation(solver,board,ranges,tree,*,net=None,steps=640):
    """Use river-start posterior ranges. Results are conditional chips per
    hand in input order from seat 0 then seat 1. A neural estimate is not a
    strategy, so we return a best response only for actual strategy profiles.
    """
    b,h,w,n=parse(board,ranges,4)
    ev,best,reach,count=_continuation(solver,b,h,w,n,tree,steps,net)
    mass=w*reach
    mass/=mass[:n].sum()
    return dict(value=ev,mass=mass,boards=count,best=best if net is None else None)


@dataclass
class TurnResult:
    actions: dict
    policy: dict
    chips: np.ndarray
    floor: np.ndarray
    gap: float
    histories: dict
    refinement_steps: int


def turn_search(solver,board,ranges,tree,river,*,net=None,updates=12,
                steps=192,refine=320,exploration=.001,predict=0.,fixed=None):
    """Fit all turn decisions using the supplied continuation estimator.

    river(line, pot_after_call, remaining_stack) supplies a full river Tree.
    On the final average turn policy, compute fresh river strategies with
    DCFR and audit both seats against full best responses over turn and river.
    """
    if (type(updates) is not int or not 1<=updates<=10000 or
            type(refine) is not int or not 1<=refine<=10**6 or not 1e-6<=exploration<=.2 or not 0<=predict<=2):
        raise ValueError('bad turn settings')
    b,h,w,n=parse(board,ranges,4)
    x,y=h[:n],h[n:]
    ok=((x[:,None,0]!=y[:,0]) & (x[:,None,0]!=y[:,1]) &
        (x[:,None,1]!=y[:,0]) & (x[:,None,1]!=y[:,1]))
    freq=np.outer(w[:n],w[n:])*ok
    if not freq.sum():
        raise ValueError('no compatible deal')
    freq/=freq.sum()
    mass=np.r_[freq.sum(1),freq.sum(0)]
    cols=[slice(None,n),slice(n,None)]
    profiles={}
    regret={p:np.zeros((len(ranges[len(p)%2]),len(a))) for p,a in tree.actions.items()}
    sums={p:np.zeros_like(r) for p,r in regret.items()}
    forecast={p:np.zeros_like(r) for p,r in regret.items()}
    endings={}
    # A check/check or call maps to a new street. Distinct bet histories
    # may give the same pot and fundamentally different posterior ranges.
    for path in tree.keys:
        if path in tree.paths or path[-1]==FOLD:
            continue
        investment=max(state(path[:-1]))
        pot=tree.pot+2*investment
        stack=tree.stack-investment
        if stack:
            rt=river(path,pot,stack)
            if rt.prefix or rt.pot!=pot or rt.stack!=stack:
                raise ValueError('inconsistent continuation pot, stack or root')
        else:
            # Forced checkdown through the showdown kernel.
            rt=Tree(pot,1,[])
        endings[path]=rt

    histories={}
    def normalize(r):
        total=r.sum(axis=1,keepdims=True)
        return np.divide(r,total,out=np.full_like(r,1/r.shape[1]),where=total>0)

    def walk(path,reach,it):
        audit=it==0
        if path not in tree.paths:
            paid=state(path[:-1])
            if path[-1]==FOLD:
                loser=(len(path)-1)%2
                value=np.full(len(h),float(tree.pot+paid[loser]))
                value[cols[loser]]=-paid[loser]
                return value,value
            investment=max(paid)
            w2=w*reach
            for s in cols:
                w2[s]/=w2[s].sum()
            rt=endings[path]
            forced=investment==tree.stack
            ev,br,_,count=_continuation(solver,b,h,w2,n,rt,
                    1 if forced else refine if audit else steps,None if audit or forced else net)
            if audit:
                histories[path]=dict(pot=rt.pot,boards=count,
                    posterior=[dict(zip(ranges[u],w2[cols[u]])) for u in (0,1)])
            return ev-investment,br-investment
        u=len(path)%2
        own,opp=cols[u],cols[1-u]
        pi=profiles[path]
        # Rows give counterparty conditional card probabilities. Chance and
        # past opponent actions both enter the counterfactual update.
        compat=ok if u==0 else ok.T
        joint=compat*(w[opp]*reach[opp])
        opp_mass=joint.sum(axis=1)
        denom=compat@w[opp]
        ratio=np.divide(opp_mass,denom,out=np.zeros_like(denom),where=denom>0)
        cross=compat.T@(w[own,None]*reach[own,None]*pi)
        cross=normalize(cross)
        ev=np.zeros(len(h))
        br=np.zeros(len(h))
        values=[]
        for j,move in enumerate(tree.actions[path]):
            child=reach.copy()
            child[own]*=pi[:,j]
            v,best=walk(path+(move,),child,it)
            ev[own]+=pi[:,j]*v[own]
            ev[opp]+=cross[:,j]*v[opp]
            values.append(v[own])
            if audit:
                if j==0:
                    br[own]=best[own]
                else:
                    br[own]=np.maximum(br[own],best[own])
                br[opp]+=cross[:,j]*best[opp]
        if not audit:
            r=regret[path]
            change=ratio[:,None]*(np.stack(values,axis=1)-ev[own,None])
            r+=change
            np.maximum(r,0,out=r)
            forecast[path]=np.maximum(r+predict*change,0) if predict else r
            sums[path]+=it*reach[own,None]*pi
        return ev,br

    if fixed is None:
        for it in range(1,updates+1):
            profiles={p:(1-exploration)*normalize(r)+exploration/r.shape[1] for p,r in forecast.items()}
            walk(tree.prefix,np.ones(len(h)),it)
        profiles={p:normalize(s) for p,s in sums.items()}
    else:
        # Positive support makes every re-solved river posterior well-defined.
        if set(fixed)!=set(sums):
            raise ValueError('turn profile paths do not match tree')
        for p,target in sums.items():
            a=np.asarray(fixed[p],dtype=np.float64)
            if (a.shape!=target.shape or not np.isfinite(a).all() or np.min(a)<1e-10
                    or np.max(abs(a.sum(axis=1)-1))>1e-9):
                raise ValueError('turn policy needs normalized positive support')
            profiles[p]=a
    ev,br=walk(tree.prefix,np.ones(len(h)),0)
    chips=np.array([mass[s]@ev[s] for s in cols])
    floor=tree.pot-np.array([mass[s]@br[s] for s in cols])[::-1]
    gap=(tree.pot-floor.sum())/2
    if abs(chips.sum()-tree.pot)>1e-7*tree.pot or np.min(chips-floor)<-1e-7*tree.pot:
        raise ArithmeticError('turn audit failed')
    return TurnResult(tree.actions,profiles,chips,floor,float(gap),histories,refine)
