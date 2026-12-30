"""Independent sequence-form river LP for the validation suite only."""

import numpy as np


def payoff(hands,weights,n,ranks):
    a = hands[:n]
    b = hands[n:]
    ok = ((a[:,0,None] != b[:,0]) & (a[:,0,None] != b[:,1]) &
          (a[:,1,None] != b[:,0]) & (a[:,1,None] != b[:,1]))
    pairs = np.outer(weights[:n], weights[n:])*ok
    pair_sum = pairs.sum()
    if not pair_sum:
        return None,None
    points = .5+.5*np.sign(ranks[:n,None]-ranks[n:])
    return pairs / pair_sum,points


def lp(pairs,p,spr):
    """Return values for both seats given weighted deal probabilities.
    OOP choices are lead x, check-call y and check-fold 1-x-y.
    For each IP hand j, q[j] and t[j] lower-bound OOP's value at the two
    distinct IP information sets. Maximizing their sum is max-min play.
    """
    from scipy.optimize import linprog
    n,m = pairs.shape
    a = pairs.T
    b = (p*pairs).T
    jam = ((p + (2*p-1)*spr)*pairs).T
    z, eye = np.zeros((m,n)),np.eye(m)
    empty = np.zeros((m,m))
    a_ub = np.block([
        [-a,     z,     eye,  empty],   # lead-fold
        [-jam,   z,     eye,  empty],   # lead-call
        [b,      z,     empty,eye],     # check-check
        [z,     -jam,   empty,eye],     # check-lead
        [np.eye(n),np.eye(n), z.T, z.T],
    ])
    result = linprog(np.r_[np.zeros(2*n),-np.ones(2*m)],A_ub=a_ub,
                     b_ub=np.r_[np.zeros(2*m),b.sum(axis=1),np.zeros(m),np.ones(n)],
                     bounds=[(0,None)]*(2*n)+[(None,None)]*(2*m),
                     method='highs-ds', options={'dual_feasibility_tolerance':1e-9,
                                                 'primal_feasibility_tolerance':1e-9})
    if not result.success:
        raise ArithmeticError(result.message)
    u = -result.ineqlin.marginals
    # Exercise primal and dual solutions separately. Each IP branch pair
    # of inequality multipliers must sum to one.
    assert np.max(abs(u[:m]+u[m:2*m]-1)) < 1e-6
    assert np.max(abs(u[2*m:3*m]+u[3*m:4*m]-1)) < 1e-6
    x = result.x[:n]
    y = result.x[n:2*n]
    oop_floor = np.minimum(a@x,jam@x) + np.minimum(b@(1-x),jam@y)
    ip_floor = np.maximum(a.T@u[:m] + jam.T@u[m:2*m],
                          b.T@u[2*m:3*m] + np.maximum(0.,jam.T@u[3*m:4*m]))
    assert abs(oop_floor.sum()+result.fun) < 1e-6
    assert abs(ip_floor.sum()+result.fun) < 1e-6
    # The weighted OOP value by hand against the IP equilibrium profile
    # equals the value of OOP's best response against that profile.
    return np.r_[np.divide(ip_floor,pairs.sum(axis=1),out=np.zeros(n),where=pairs.sum(axis=1)>0),
                 1-np.divide(oop_floor,pairs.sum(axis=0),out=np.zeros(m),where=pairs.sum(axis=0)>0)]


def exact_leaf(kernel,b,h,w,n,spr):
    leaf = kernel._leaf(b,h,w,n,spr,0)
    if leaf is None:
        return None
    pairs,p = payoff(h,w,n,leaf.ranks)
    return lp(pairs,p,spr)


def turn_lp(kernel,b,h,w,n,seat,spr):
    # Integrate each compatible pair against all 44 legal rivers. Weights
    # here are formed directly from the private-card product distribution.
    values = np.zeros(len(w))
    freq = np.zeros(len(w))
    for r in range(52):
        if r in b:
            continue
        ok = (h[:,0]!=r) & (h[:,1]!=r)
        m = int(ok[:n].sum())
        if not m or not ok[n:].any():
            continue
        v = exact_leaf(kernel,np.append(b,np.int32(r)),h[ok],w[ok],m,spr)
        if v is None:
            continue
        pairs,p = payoff(h[ok],w[ok],m,np.zeros(sum(ok)))
        okpair = pairs>0
        pair_mass = np.outer(w[:n][ok[:n]],w[n:][ok[n:]])*okpair
        probs = np.r_[pair_mass.sum(axis=1),pair_mass.sum(axis=0)]/44.
        values[ok] += v*probs
        freq[ok] += probs
    idx = slice(None,n) if seat==0 else slice(n,None)
    return values[idx] / freq[idx], freq[idx]/freq[idx].sum()
