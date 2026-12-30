"""Offline depth-limited Hold'em turn decisions on a fixed river menu.

Cards are rank+suit text, e.g. As, Tc. Ranges are mappings such as
{"AsKs": .75, "ThTd": 1}. All roots use the *post-call* ranges.
"""

from __future__ import annotations

import ctypes as ct
from dataclasses import dataclass
from pathlib import Path
import math

import numpy as np


HERE = Path(__file__).resolve().parent
CARDS = tuple(r + s for r in '23456789TJQKA' for s in 'cdhs')
IDS = {c: i for i,c in enumerate(CARDS)}
WIDTH = 34


def parse(board, ranges, n):
    cards = np.array([IDS.get(c,-1) for c in board.split()], dtype=np.int32)
    if len(cards) != n or min(cards) < 0 or len(set(cards)) != n:
        raise ValueError(f'expected {n} distinct public cards')
    dead = set(cards)
    if len(ranges) != 2:
        raise ValueError('need exactly two ranges')
    hands, weights = [], []
    for r in ranges:
        if not r:
            raise ValueError('empty range')
        seen = set()
        for key, w in r.items():
            a, b = IDS.get(key[:2],-1), IDS.get(key[2:],-1)
            if min(a,b) < 0 or a == b or a in dead or b in dead:
                raise ValueError('invalid or blocked hand')
            pair = (min(a,b),max(a,b))
            if pair in seen:
                raise ValueError('duplicate combo')
            seen.add(pair)
            hands.append(pair)
            if not math.isfinite(w) or w <= 0:
                raise ValueError('weights must be positive and finite')
            weights.append(float(w))
        scale = math.fsum(weights[-len(r):])
        weights[-len(r):] = [x/scale for x in weights[-len(r):]]
        if min(weights[-len(r):]) < 1e-12:
            raise ValueError('range weight too small')
    return cards, np.array(hands, dtype=np.int32), np.array(weights), len(ranges[0])


@dataclass
class Leaf:
    x: np.ndarray         # model features by hand, OOP first
    mass: np.ndarray      # joint marginal of each hand after collisions
    ranks: np.ndarray
    truth: np.ndarray | None
    gap: float | None


class Kernel:
    """Local C++ features and optional DCFR labels. No model data in the binary."""
    def __init__(self, lib):
        self.lib = ct.CDLL(str(Path(lib).resolve()))
        f = self.lib.encode
        iv = np.ctypeslib.ndpointer(dtype=np.int32, flags='C_CONTIGUOUS')
        dv = np.ctypeslib.ndpointer(dtype=np.float64, flags='C_CONTIGUOUS')
        f.argtypes = [iv,iv,dv,ct.c_int,ct.c_int,ct.c_double,ct.c_int,dv,dv,dv,iv]
        f.restype = ct.c_double

    def _leaf(self, board, hands, weights, left, spr, steps):
        if not .25 <= spr <= 2:
            raise ValueError('unsupported river stack. Use 0.25 to 2 times the pot')
        if not isinstance(steps, int) or not 0 <= steps <= 1000000:
            raise ValueError('invalid teacher iteration limit')
        n = len(hands)
        if (board.shape != (5,) or hands.shape != (n,2) or weights.shape != (n,)
                or not isinstance(left, int) or not 0 < left < n or n > 2162
                or board.min() < 0 or board.max() > 51 or hands.min() < 0 or hands.max() > 51):
            raise ValueError('invalid native input dimensions or card IDs')
        x = np.empty((n,WIDTH))
        mass, y = np.empty(n), np.empty(n)
        ranks = np.empty(n,dtype=np.int32)
        gap = self.lib.encode(board,hands,weights,left,n-left,spr,steps,x,mass,y,ranks)
        if gap == -1:
            return None
        return Leaf(x,mass,ranks,y if steps else None,gap if steps else None)

    def river(self, board, ranges, spr, steps=0):
        leaf = self._leaf(*parse(board, ranges, 5), spr, steps)
        if leaf is None:
            raise ValueError('no compatible deals')
        return leaf


class Net:
    """Two ReLU layers, residual over showdown equity. No pickled estimators."""
    def __init__(self, path=HERE/'weights.npz'):
        with np.load(path, allow_pickle=False) as params:
            self.weights = tuple(np.asarray(params[k], dtype=np.float32)
                                 for k in ('mean','scale','w0','b0','w1','b1','w2','b2'))
        shapes = [(WIDTH,), (WIDTH,), (WIDTH,32), (32,), (32,16), (16,), (16,1), (1,)]
        if any(a.shape != s or not np.isfinite(a).all()
               for a,s in zip(self.weights, shapes)) or np.min(self.weights[1]) <= 0:
            raise ValueError('invalid continuation parameters')

    def raw(self, x):
        mean,scale,w,b,v,c,p,d = self.weights
        h = (x.astype(np.float32)-mean) / scale
        z = np.maximum(h @ w+b,0)
        z = np.maximum(z @ v+c,0)
        return x[:,2] + (z @ p + d).ravel()/10

    def values(self, leaf):
        return project(self.raw(leaf.x),leaf.mass,leaf.x[0,1])


def project(y, mass, spr):
    # Fold/check guarantees nonnegative optimal river value. A win returns
    # at most the pot plus the opponent's remaining stack. Remove the global
    # zero-sum residual with a common shift and saturate at the legal bounds.
    y = np.clip(y,0,1+spr)
    for _ in range(len(y)+1):
        diff = 1 - mass @ y
        if abs(diff) < 1e-11:
            return y
        free = (y < 1+spr) if diff > 0 else (y > 0)
        y[free] = np.clip(y[free]+diff / mass[free].sum(),0,1+spr)
    raise ArithmeticError('infeasible EV projection')


def turn(kernel, board, ranges, seat, pot, call, river_stack, *, net=None,
         steps=0, compare_equity=False):
    """EV for a closing call vs fold. Pot includes the unanswered bet.
    river_stack is the effective stack remaining *after* calling. The ranges
    should describe both players after that call. Returns results for each
    unblocked hand in the chosen seat. A raise is not part of this decision.

    Pass net=Net() for a neural estimate or steps=N for DCFR. For comparison
    without either option use compare_equity=True to check down each river.
    """
    cards,hands,weights,left = parse(board,ranges,4)
    if seat not in (0,1) or not (all(math.isfinite(z) for z in (pot,call,river_stack))
                                and 0 < call < pot and math.isfinite(pot+call)):
        raise ValueError('bad seat, pot or price')
    if int(net is not None) + int(steps != 0) + int(compare_equity) != 1:
        raise ValueError('choose one evaluator')
    spr = river_stack/(pot+call)
    first = 0 if seat == 0 else left
    ev, freq = np.zeros(len(hands)), np.zeros(len(hands))
    leaves, index = [], []
    for river in range(52):
        if river in cards:
            continue
        ok = (hands[:,0] != river) & (hands[:,1] != river)
        n = int(ok[:left].sum())
        if not n or not ok[left:].any():
            continue
        leaf = kernel._leaf(np.append(cards,np.int32(river)),hands[ok],weights[ok],n,spr,steps)
        if leaf is None:
            continue
        # Undo leaf marginal normalization. For each hand, river probability
        # is proportional to compatible opponent mass on that river. There
        # are 44 legal rivers for each compatible private-card deal.
        masses = leaf.x[:,4] * np.where(leaf.x[:,0] == 0,weights[left:][ok[left:]].sum(),
                                        weights[:left][ok[:left]].sum())
        leaves.append(leaf)
        index.append((ok,masses))
    if not leaves:
        raise ValueError('no compatible deals')
    if net is not None:
        raw = net.raw(np.concatenate([l.x for l in leaves]))
    start = 0
    for leaf,(ok,masses) in zip(leaves,index):
        if net is not None:
            y = project(raw[start:start+len(leaf.mass)],leaf.mass,spr)
        else:
            y = leaf.x[:,2] if compare_equity else leaf.truth
        ev[ok] += masses*y
        freq[ok] += masses
        start += len(masses)
    values = {key:(ev[i]/freq[i])*(pot+call)-call
              for i,key in enumerate(ranges[seat],first) if freq[i] > 0}
    return {'river_boards':len(leaves), 'ev_call_minus_fold':values,
            'action':{k: 'call' if v >= 0 else 'fold' for k,v in values.items()},
            'max_river_gap_pots':max(l.gap for l in leaves) if steps else None}

def decide(kernel, net, board, ranges, seat, hand, pot, call, river_stack,
           *, margin=.03, steps=384):
    """Apply the learned evaluator, resolving close decisions with DCFR.
    The margin is an engineering choice in fractions of the post-call pot.
    It does not bound prediction error.
    """
    if not 0 <= margin <= 1 or not isinstance(steps, int) or not 1 <= steps <= 1000000:
        raise ValueError('invalid fallback configuration')
    query = (kernel,board,ranges,seat,pot,call,river_stack)
    result = turn(*query,net=net)
    if hand not in result['action']:
        raise ValueError('target must have positive posterior mass and match a supplied hand')
    initial = float(result['ev_call_minus_fold'][hand])
    resolved = abs(initial) <= margin*(pot+call)
    if resolved:
        result = turn(*query,steps=steps)
    return {'action':result['action'][hand],
            'ev_call_minus_fold':float(result['ev_call_minus_fold'][hand]),
            'estimate_before_fallback':initial, 'resolved':resolved,
            'max_river_gap_pots':result['max_river_gap_pots']}
