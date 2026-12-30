"""Re-solve uncommon or previously unavailable river branches.

Best-response floors are measured in the expanded game, using the original
starting ranges. The offered tolerance is in chips per root deal.
"""
from dataclasses import dataclass
import math
import numpy as np
from .engine import Tree, Profile, checked


def posterior(base,line,noise):
    # Keep the two action reaches factorized. Removing blockers within one
    # range here would double-count the blocker correction in the solver.
    return _posterior(base.weights,base.left,base.hands,base.tree,base.block,line,noise)


def _posterior(weights,left,hands,tree,block,line,noise):
    raw=np.ones(len(weights))
    soft=raw.copy()
    for j,action in enumerate(line):
        path=line[:j]
        s=slice(left,None) if j%2 else slice(None,left)
        opts=tree.actions[path]
        q=block(path)[:,opts.index(action)]
        raw[s]*=q
        soft[s]*=(1-noise)*q+noise/len(opts)
    x,y=hands[:left],hands[left:]
    ok=((x[:,None,0]!=y[:,0]) & (x[:,None,0]!=y[:,1]) &
        (x[:,None,1]!=y[:,0]) & (x[:,None,1]!=y[:,1]))
    freq=np.outer(weights[:left],weights[left:])*ok
    reach=float(np.sum(freq*np.outer(raw[:left],raw[left:]))/freq.sum())
    post=weights*soft
    for s in (slice(None,left),slice(left,None)):
        r=post[s]
        r/=r.sum()
        # Bound only tiny numerical tails. Original combos may have no
        # strategy support at this branch, despite legal public actions.
        r[:]=np.maximum(r,1e-11)
        r/=r.sum()
    return reach,post


@dataclass
class Resolution:
    reason: str
    reach: float
    accepted: tuple
    posterior: tuple
    base: Profile
    branch: Profile | None
    candidate: Profile
    result: Profile

    @property
    def floor_loss(self):
        return (self.base.floors-self.result.floors)*self.base.tree.pot


def resolve(solver,board,ranges,tree,line,*,extensions=(),rare=.002,
            noise=.01,tolerance=.001,steps=320,refine=1024):
    """Expand an observed wager by its exact total and any specified continuations.
    At a new or low-reach line, solve the entire downstream game from the
    smoothed posterior. Try stitching both players independently. Keep a
    replacement for each seat only if its root best-response floor passes.
    """
    if (tree.prefix or not 0<=rare<=1 or not 0<noise<=1
            or not math.isfinite(tolerance) or tolerance<0):
        raise ValueError('invalid root or resolution parameters')
    line=checked(line,tree.stack)
    if not line:
        raise ValueError('supply the observed actions up to a decision')
    extra=[line+tuple(x) for x in extensions]
    expanded=Tree(tree.pot,tree.stack,(*tree.lines,line,*extra))
    changed=expanded.keys!=tree.keys
    base=solver.solve(board,ranges,expanded,steps)
    reach,w=posterior(base,line,noise)
    post=tuple(dict(zip(r,w[s])) for r,s in zip(ranges,(slice(None,base.left),slice(base.left,None))))
    if not changed and reach>rare:
        return Resolution('common',reach,(False,False),post,base,None,base,base)
    child=Tree(tree.pot,tree.stack,expanded.lines,prefix=line)
    fresh=solver.solve(board,post,child,refine)
    def splice(use):
        p=base.sigma.copy()
        for path in child.paths:
            if use[len(path)%2]:
                p[expanded.span(path)]=fresh.sigma[child.span(path)]
        return solver.solve(board,ranges,expanded,policy=p)
    candidate=splice((True,True))
    # A seat's floor depends only on its own policy, because the other
    # player is replaced with a fresh perfect response.
    accepted=tuple(bool(x) for x in ((base.floors-candidate.floors)*tree.pot<=tolerance))
    result=candidate if all(accepted) else splice(accepted) if any(accepted) else base
    if np.max((base.floors-result.floors)*tree.pot)>tolerance+1e-7:
        raise ArithmeticError('failed root floor audit')
    return Resolution('expanded' if changed else 'rare',reach,accepted,post,base,fresh,candidate,result)

def resolve_turn(solver,board,ranges,tree,line,river,*,extensions=(),rare=.002,
                 noise=.01,tolerance=.001,updates=8,branch_updates=24,
                 steps=96,refine=320,net=None):
    """Recompute the entire turn subtree and all downstream river strategies.
    The candidate must protect both root floors as one unit because changing
    a turn action can change both players' river posteriors.
    """
    from .turn import turn_search
    from .engine import parse
    if (tree.prefix or not 0<=rare<=1 or not 0<noise<=1
            or not math.isfinite(tolerance) or tolerance<0):
        raise ValueError('bad turn resolution settings')
    line=checked(line,tree.stack)
    if not line:
        raise ValueError('supply a decision history')
    extra=[line+tuple(x) for x in extensions]
    expanded=Tree(tree.pot,tree.stack,(*tree.lines,line,*extra))
    args=dict(steps=steps,refine=refine,net=net)
    base=turn_search(solver,board,ranges,expanded,river,updates=updates,**args)
    _,h,w,left=parse(board,ranges,4)
    reach,weights=_posterior(w,left,h,expanded,base.policy.__getitem__,line,noise)
    post=tuple(dict(zip(r,weights[s])) for r,s in zip(ranges,(slice(None,left),slice(left,None))))
    changed=expanded.keys!=tree.keys
    audit=dict(reach=reach,posterior=post,base=base)
    if not changed and reach>rare:
        return dict(**audit,reason='common',accepted=False,branch=None,candidate=base,result=base)
    subtree=Tree(tree.pot,tree.stack,expanded.lines,prefix=line)
    branch=turn_search(solver,board,post,subtree,river,updates=branch_updates,**args)
    fixed={**base.policy,**branch.policy}
    candidate=turn_search(solver,board,ranges,expanded,river,fixed=fixed,**args)
    ok=bool(max(base.floor-candidate.floor)<=tolerance)
    return dict(**audit,reason='expanded' if changed else 'rare',accepted=ok,
                branch=branch,candidate=candidate,result=candidate if ok else base)
