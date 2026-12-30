"""Generate independent board-root splits and fit a CPU continuation model."""
from __future__ import annotations

import argparse
from pathlib import Path
from time import perf_counter
import json

import numpy as np

from continuation import HERE, CARDS, Kernel, Net


def key(cards):
    # Split by complete river board including suit isomorphisms. Build the
    # canonical key by sorted sets of ranks in each suit.
    suits = [0]*4
    for c in cards:
        suits[c%4] |= 1 << (c//4)
    return tuple(sorted(suits))


def deal(rng, size, *, longer=False):
    """Synthetic posterior ranges over exact combos with a preflop-style bias."""
    board = rng.choice(52,size,replace=False)
    used = set(board)
    out = []
    for _ in range(2):
        count = int(rng.integers(40,85) if longer else rng.integers(12,45))
        r = {}
        tilt = rng.uniform(-.4,2.8)
        while len(r) < count:
            a,b = sorted(rng.integers(52,size=2))
            if a in used or b in used or a == b:
                continue
            quality = (a//4 + b//4)/24 + .6*(a//4==b//4) + .2*(a%4==b%4)
            if rng.random() > np.exp(min(0,tilt*(quality-1))):
                continue
            r[CARDS[a]+CARDS[b]] = float(rng.choice([.125,.25,.5,.75,1,1,1]))
        out.append(r)
    return board,out


def turns(n=60):
    rng = np.random.default_rng(22121)
    for i in range(n):
        board,ranges = deal(rng,4,longer=i%3==0)
        price,spr = rng.uniform(.1,.42), rng.uniform(.25,2.)
        yield board,ranges,i%2,float(price),float(spr)


def excluded():
    # Neither member of a paired turn benchmark may occur in training.
    return {key([*b,r]) for b,*_ in turns() for r in range(52) if r not in b}


def as_text(b):
    return ' '.join(CARDS[c] for c in b)


def leaves(kernel, n, split, steps=384):
    blocked = excluded()
    rng = np.random.default_rng(22122 if split=='train' else 22123)
    i = 0
    while i < n:
        board,ranges = deal(rng,5,longer=split=='test' and i%3==0)
        k = key(board)
        # A deterministic residue split also prevents adding new training
        # examples from ever admitting a held-out board.
        if k in blocked or (sum((j+1)*s for j,s in enumerate(k))%11==0) != (split=='test'):
            continue
        blocked.add(k)
        spr = float(rng.uniform(.25,2.))
        l = kernel.river(as_text(board),ranges,spr,steps)
        assert abs(l.mass @ l.truth - 1) < 1e-9 and l.gap >= -1e-9
        yield board,ranges,spr,l
        i += 1


def train(kernel, out, n=4800, epochs=32):
    from sklearn.neural_network import MLPRegressor
    from sklearn.preprocessing import StandardScaler
    from sklearn import __version__
    from warnings import catch_warnings, simplefilter
    from sklearn.exceptions import ConvergenceWarning

    t0 = perf_counter()
    samples = [l for _,_,_,l in leaves(kernel,n,'train')]
    x = np.concatenate([l.x for l in samples])
    y = np.concatenate([l.truth for l in samples])
    w = np.concatenate([l.mass for l in samples])
    gaps = [l.gap for l in samples]
    print(f'{len(x)} labels in {perf_counter()-t0:.1f} seconds, max gap {max(gaps):.6g}',flush=True)
    scaler = StandardScaler()
    z = scaler.fit_transform(x.astype(np.float32))
    target = ((y-x[:,2])*10.).astype(np.float32)
    mlp = MLPRegressor(hidden_layer_sizes=(32,16), batch_size=512,
                       alpha=1e-4, learning_rate_init=.002,
                       max_iter=epochs, n_iter_no_change=epochs+1, random_state=22124)
    t1 = perf_counter()
    with catch_warnings():
        # Training is intentionally fixed by epoch count.
        simplefilter('ignore',ConvergenceWarning)
        mlp.fit(z,target,sample_weight=(w/w.mean()).astype(np.float32))
    t2 = perf_counter()
    p = dict(mean=scaler.mean_.astype('f'),scale=scaler.scale_.astype('f'))
    for i,(a,b) in enumerate(zip(mlp.coefs_,mlp.intercepts_)):
        p[f'w{i}'] = a
        p[f'b{i}'] = b
    np.savez_compressed(out/'weights.npz',**p)
    net = Net(out/'weights.npz')
    reload_error = abs(mlp.predict(z)/10.+x[:,2]-net.raw(x)).max()
    assert reload_error < 2e-5
    stats = dict(samples=len(samples), labels=len(x), steps_limit=384, epochs=mlp.n_iter_,
                 max_gap=max(gaps), median_gap=float(np.median(gaps)),
                 mean_gap=float(np.mean(gaps)), label_seconds=t1-t0, training_seconds=t2-t1,
                 parameters=sum(a.size+b.size for a,b in zip(mlp.coefs_,mlp.intercepts_)),
                 bytes=(out/'weights.npz').stat().st_size,
                 max_reload_error=reload_error, sklearn=__version__, numpy=np.__version__)
    (out/'training.json').write_text(json.dumps(stats,indent=2)+'\n')
    print(json.dumps(stats,indent=2))


if __name__=='__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('lib',type=Path)
    ap.add_argument('output',type=Path)
    args = ap.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    train(Kernel(args.lib),args.output)
