"""Tree-conditioned river labels, best responses and profile replay."""
from __future__ import annotations

import ctypes as ct
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
import math
import numpy as np

from ..value22.continuation import parse, project

HERE=Path(__file__).resolve().parent
WARM=12
FOLD,CALL,CHECK=-1,-2,0


def checked(line,stack):
    line=tuple(line)
    if len(line)>24:
        raise ValueError('limit 24 actions per line')
    current=0
    last=1
    for j,total in enumerate(line):
        if type(total) is not int or total<0 or total>stack:
            raise ValueError('each total must be an integer within the stack')
        if not total and j==0:
            continue
        if total<=current or (total-current<last and total!=stack):
            raise ValueError('nonincreasing or undersized raise')
        last=total-current
        current=total
    return line


def state(line):
    # Cumulative street investments, indexed by original actor.
    paid=[0,0]
    for t,v in enumerate(line):
        paid[t%2]=v
    return paid


class Tree:
    """Ordered sequences of total investments from the river start. Check
    = 0, then strictly increasing totals. Calls and folds are automatic.
    """
    def __init__(self,pot,stack,lines,*,prefix=()):
        if any(type(x) is not int or not 1<=x<=10**7 for x in (pot,stack)):
            raise ValueError('pot and effective stack must be positive integers')
        self.pot,self.stack=pot,stack
        self.prefix=checked(prefix,stack)
        self.lines=tuple(sorted({checked(p,stack) for p in lines}))
        children=defaultdict(set)
        for line in self.lines:
            for i,b in enumerate(line):
                children[line[:i]].add(b)
        if self.prefix and self.prefix!=(0,) and self.prefix[-1] not in children[self.prefix[:-1]]:
            raise ValueError('line missing from tree')
        keys=[self.prefix]
        self.paths={}
        self.actions={}
        flags=[]
        amount=[]
        self.depth=0
        # Breadth-first order gives contiguous child blocks for the kernel.
        for k,path in enumerate(keys):
            if path[-1:] in ((FOLD,),(CALL,)) or path==(0,0):
                u=(len(path)-1)%2
                paid=state(path[:-1])
                fold=path[-1]==FOLD
                flags.append((u if fold else 2,0,0))
                amount.append(.5+(paid[u] if fold else max(paid))/pot)
                continue
            self.paths[path]=k
            self.depth=max(self.depth,len(path))
            acts=((FOLD,CALL) if path and path[-1]>0 else (CHECK,))+tuple(
                sorted(v for v in children[path] if v>0))
            self.actions[path]=acts
            flags.append((len(path)%2,len(keys),len(acts)))
            amount.append(0.)
            keys.extend(path+(a,) for a in acts)
            if len(keys)>8192:
                raise ValueError('limit 8192 nodes')
        self.spec=np.array(flags,dtype=np.int32)
        self.amount=np.array(amount)
        self.keys=tuple(keys)
        self.fingerprint=self.describe()

    def describe(self):
        # Actor-specific opening opportunities and ordered response structure.
        # Higher-order detail comes from the actual short DCFR pass over all lines.
        v=[math.log1p(len(self.keys)), self.depth]
        for opening in ((),(CHECK,)):
            sizes=[z for z in self.actions.get(opening,()) if z>0]
            v.extend([len(sizes),float(self.stack in sizes)])
            for i in range(3):
                if i>=len(sizes):
                    v.extend([0.]*5)
                    continue
                price=sizes[i]
                p=opening+(price,)
                raises=[z for z in self.actions.get(p,()) if z>0]
                below=[x for x in self.paths if x[:len(p)]==p]
                v.extend([price/self.pot, len(raises),
                          min(raises,default=0)/self.pot,max(raises,default=0)/self.pot,
                          math.log1p(len(below))])
        return np.array(v)

    def span(self,path):
        _,start,n=self.spec[self.paths[tuple(path)]]
        return slice(start,start+n)


@dataclass
class Profile:
    tree: Tree
    hands: np.ndarray
    left: int
    weights: np.ndarray
    mass: np.ndarray
    ranks: np.ndarray
    basic: np.ndarray
    ev: np.ndarray
    best: np.ndarray
    warm: np.ndarray
    sigma: np.ndarray
    steps: int

    @property
    def gap(self):
        return float(self.mass @ (self.best-self.ev)/2)

    @property
    def floors(self):
        return np.array([1-self.mass[self.left:]@self.best[self.left:],
                         1-self.mass[:self.left]@self.best[:self.left]])

    def block(self,path=()):
        u=len(path)%2
        return self.sigma[self.tree.span(path),slice(self.left,None) if u else slice(None,self.left)].T

    def features(self):
        if self.tree.prefix or self.steps<WARM:
            raise ValueError('need a street-root probe')
        hist=np.broadcast_to(self.tree.fingerprint,(len(self.mass),len(self.tree.fingerprint)))
        base=self.basic
        ev,br=self.warm
        error=br-ev
        return np.column_stack((base,hist,ev,br,error,ev-base[:,2],
                                np.full(len(ev),self.mass@error/2)))


class Solver:
    def __init__(self,lib):
        self.lib=ct.CDLL(str(Path(lib).resolve()))
        f=self.lib.river23
        iv=np.ctypeslib.ndpointer(dtype=np.int32,flags='C_CONTIGUOUS')
        dv=np.ctypeslib.ndpointer(dtype=np.float64,flags='C_CONTIGUOUS')
        num=ct.c_int
        f.argtypes=[iv,iv,dv,num,num,ct.c_double,num,num,iv,dv,dv,dv,iv,dv,dv,num,iv]
        f.restype=num

    def solve(self,board,ranges,tree,steps=512,*,policy=None):
        """Compute the DCFR average strategy or replay a supplied strategy.
        Returns EV in units of the pot at street start, including past bets.
        """
        result=self._run(*parse(board,ranges,5),tree,steps,policy)
        if result is None:
            raise ValueError('no compatible deal')
        return result

    def _run(self,b,h,w,n,tree,steps,policy=None):
        if type(steps) is not int or not 1<=steps<=10**6:
            raise ValueError('bad step budget')
        k=len(h)
        count=len(tree.spec)
        if (b.shape!=(5,) or h.shape!=(k,2) or w.shape!=(k,) or not 0<n<k
                or tree.spec.shape!=(count,3) or tree.amount.shape!=(count,)
                or not 2<=count<=8192 or k>2162
                or b.min()<0 or b.max()>51 or h.min()<0 or h.max()>51
                or not np.isfinite(w).all() or w.min()<=0):
            raise ValueError('invalid native query')
        if count*k>2000000:
            raise ValueError('node and hand product exceeds 2 million')
        x=np.empty((k,34))
        mass=np.empty(k)
        ranks=np.empty(k,dtype=np.int32)
        y=np.zeros((4,k))
        used=np.zeros(1,dtype=np.int32)
        if policy is None:
            sigma=np.zeros((count,k))
        else:
            steps=0
            sigma=np.array(policy,dtype=np.float64,order='C')
            if (sigma.shape!=(count,k) or not np.isfinite(sigma).all()
                    or sigma.min()<0 or sigma.max()>1+1e-10):
                raise ValueError('malformed policy')
            for path in tree.paths:
                cols=slice(n,None) if len(path)%2 else slice(None,n)
                if np.max(np.abs(sigma[tree.span(path),cols].sum(axis=0)-1))>1e-9:
                    raise ValueError('unnormalized policy')
        status=self.lib.river23(b,h,w,n,k-n,tree.stack/tree.pot,steps,count,tree.spec,tree.amount,
                                x,mass,ranks,y,sigma,min(steps,WARM),used)
        if status==0:
            return None
        if status<0 or not np.isfinite(y).all():
            raise ArithmeticError('solver input or output invalid')
        return Profile(tree,h,n,w,mass,ranks,x,y[0],y[1],y[2:],sigma,int(used[0]))


class Predictor:
    """Residual over the short DCFR roll-out, with accounting projection."""
    def __init__(self,path=HERE/'weights.npz'):
        with np.load(path,allow_pickle=False) as model:
            self.params=tuple(model[a] for a in ['mean','scale','a0','b0','a1','b1','a2','b2'])
        for p,size in zip(self.params,[(75,),(75,),(75,48),(48,),(48,24),(24,),(24,1),(1,)]):
            if p.shape!=size or not np.isfinite(p).all():
                raise ValueError('malformed predictor')
        if min(self.params[1])<=0:
            raise ValueError('bad scaling')

    def residual(self,x):
        m,s,a,b,c,d,p,q=self.params
        z=(x.astype(np.float32)-m)/s
        z=np.maximum(z@a+b,0)
        z=np.maximum(z@c+d,0)
        return (z@p+q).ravel()/40.

    def estimate(self,probe):
        if not probe.tree.prefix and len(probe.tree.keys)==3:
            return probe.basic[:,2].copy()
        spr=probe.tree.stack/probe.tree.pot
        return project(probe.warm[0]+self.residual(probe.features()),probe.mass,spr)
