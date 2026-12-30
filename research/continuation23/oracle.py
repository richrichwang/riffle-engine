"""Independent sequence-form linear program for small decision trees."""
import numpy as np
from .engine import FOLD, CALL


def lp(profile):
    """Use only the ranks, ranges and legal actions. For each player,
    realization weights at every information set sum to their own previous
    action's realization. Chance and blockers enter the terminal matrix.
    """
    from scipy import sparse
    from scipy.optimize import linprog
    n=profile.left
    m=len(profile.weights)-n
    t=profile.tree
    if t.prefix:
        raise ValueError('LP audit requires a full tree')
    a,b=profile.hands[:n],profile.hands[n:]
    ok=((a[:,None,0]!=b[:,0]) & (a[:,None,0]!=b[:,1]) &
        (a[:,None,1]!=b[:,0]) & (a[:,None,1]!=b[:,1]))
    pairs=np.outer(profile.weights[:n],profile.weights[n:])*ok
    pairs/=pairs.sum()
    sign=np.sign(profile.ranks[:n,None]-profile.ranks[n:])
    flow=[[],[]]
    count=[1,1]
    terms=[]
    def visit(line,seq,paid):
        actor=len(line)%2
        row=[seq[actor]]
        flow[actor].append(row)
        for action in t.actions[line]:
            edge=count[actor]
            count[actor]+=1
            row.append(edge)
            nxt=seq.copy()
            nxt[actor]=edge
            if action==FOLD:
                val=(1+paid[1]/t.pot if actor else -paid[0]/t.pot)
            elif action==CALL or (action==0 and line==(0,)):
                val=.5+sign*(.5+max(paid)/t.pot)
            else:
                p=paid.copy()
                p[actor]=action
                visit(line+(action,),nxt,p)
                continue
            terms.append((nxt,val))
    visit((),[0,0],[0,0])

    def matrix(u,size):
        M=np.zeros((len(flow[u])+1,count[u]))
        M[0,0]=1
        for i,row in enumerate(flow[u],1):
            M[i,row[0]]=-1
            M[i,row[1:]]=1
        rhs=np.r_[np.ones(size),np.zeros(len(flow[u])*size)]
        return sparse.kron(M,sparse.eye(size),format='csr'),rhs
    E,e=matrix(0,n)
    F,f=matrix(1,m)
    ii,jj=np.nonzero(pairs)
    row,col,values=[],[],[]
    for (i,j),val in terms:
        row.append(i*n+ii)
        col.append(j*m+jj)
        values.append((pairs*val)[ii,jj])
    A=sparse.coo_matrix((np.concatenate(values),(np.concatenate(row),np.concatenate(col))),
                        shape=(count[0]*n,count[1]*m)).tocsr()
    r=linprog(np.r_[np.zeros(E.shape[1]),-f],
              A_ub=sparse.hstack([-A.T,F.T]),b_ub=np.zeros(F.shape[1]),
              A_eq=sparse.hstack([E,sparse.csr_matrix((len(e),len(f)))]),b_eq=e,
              bounds=[(0,None)]*E.shape[1]+[(None,None)]*len(f),
              method='highs-ds',options={'dual_feasibility_tolerance':1e-9,
                                         'primal_feasibility_tolerance':1e-9})
    if not r.success:
        raise ArithmeticError(r.message)
    x=r.x[:E.shape[1]]
    y=-r.ineqlin.marginals
    assert abs(E@x-e).max()<1e-6 and abs(F@y-f).max()<1e-6
    assert abs(x@(A@y)+r.fun)<1e-6
    oop=(x*(A@y)).reshape(-1,n).sum(axis=0)
    ip=(y*(A.T@x)).reshape(-1,m).sum(axis=0)
    v=np.r_[np.divide(oop,pairs.sum(axis=1),out=np.zeros(n),where=pairs.sum(axis=1)>0),
            1-np.divide(ip,pairs.sum(axis=0),out=np.zeros(m),where=pairs.sum(axis=0)>0)]
    return -r.fun,v
