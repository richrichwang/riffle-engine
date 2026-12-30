"""Measure out-of-sample error in post-call pot units and decision regret."""
import argparse
from pathlib import Path
import json
from time import perf_counter
import numpy as np

from continuation import HERE, Kernel, Net, turn, parse
from train import as_text, turns, leaves
from oracle import turn_lp, exact_leaf


def errors(w,v,truth):
    return dict(mae=float(w @ abs(v-truth)), mse=float(w @ ((v-truth)**2)))


def benchmark(kernel,net,folder):
    folder.mkdir(parents=True,exist_ok=True)
    with (folder/'river.ndjson').open('w') as out:
        for i,(board,ranges,spr,leaf) in enumerate(leaves(kernel,240,'test')):
            b,h,w,n = parse(as_text(board),ranges,5)
            exact = exact_leaf(kernel,b,h,w,n,spr)
            models = {'equity':leaf.x[:,2], 'net':net.values(leaf), 'dcfr':leaf.truth}
            stats = {name:errors(leaf.mass*.5,val,exact) for name,val in models.items()}
            # The primitive is tested on both unaggregated river combos and
            # the root game value. Nonunique equilibria can differ per combo.
            for name,val in models.items():
                stats[name]['root'] = float(abs(leaf.mass[:n] @ (val-exact)[:n]))
            assert stats['dcfr']['root'] < 2*leaf.gap+1e-6
            print(json.dumps(dict(id=i,board=as_text(board),spr=spr,hands=[n,len(h)-n],
                                  gap=leaf.gap,**stats)),file=out)
    with (folder/'turn.ndjson').open('w') as out:
        for i,(board,ranges,seat,price,spr) in enumerate(turns()):
            t0 = perf_counter()
            truth,w = turn_lp(kernel,*parse(as_text(board),ranges,4),seat,spr)
            truth -= price
            lp_ms = 1000*(perf_counter()-t0)
            query = (kernel,as_text(board),ranges,seat,1-price,price,spr)
            models = {'net':dict(net=net),'equity':dict(compare_equity=True),'dcfr':dict(steps=384)}
            pred,times = {},{k:[] for k in models}
            keys = list(models)
            for rep in range(3):
                offset = (i+rep)%len(keys)
                for k in keys[offset:]+keys[:offset]:
                    start = perf_counter()
                    r = turn(*query,**models[k])
                    times[k].append(1000*(perf_counter()-start))
                    assert list(r['action']) == list(ranges[seat])
                    pred[k] = np.array(list(r['ev_call_minus_fold'].values()))
            close = abs(pred['net']) <= .03
            pred['fallback'] = np.where(close,pred['dcfr'],pred['net'])
            stats = {}
            for k,v in pred.items():
                wrong = (v>=0)!=(truth>=0)
                stats[k] = dict(**errors(w,v,truth), disagreement=float(w@wrong),
                                regret=float(w@(abs(truth)*wrong)))
                if k in times:
                    stats[k]['ms'] = times[k]
            print(json.dumps(dict(id=i,board=as_text(board),spr=spr,price=price,
                                  hands=list(map(len,ranges)),seat=seat,
                                  lp_ms=lp_ms,resolve_rate=float(w@close),**stats)),file=out,flush=True)
            if i%10==9:
                print('LP checked',i+1,'turns',flush=True)


def summary(folder):
    for name,n in [('river',240),('turn',60)]:
        rows = [json.loads(s) for s in (folder/(name+'.ndjson')).read_text().splitlines()]
        assert [r['id'] for r in rows] == list(range(n))
        print(name,len(rows),'boards')
        models = ['equity','net','dcfr']
        if name == 'turn':
            models.append('fallback')
            print('fallback frequency',np.mean([r['resolve_rate'] for r in rows]))
            print('median LP ms',np.median([r['lp_ms'] for r in rows]))
        for k in models:
            print(k,{key:round(float(np.mean([r[k][key] for r in rows])),8)
                     for key in rows[0][k] if key != 'ms'})
            if 'ms' in rows[0][k]:
                print('median ms, p95 ms', np.percentile([np.median(r[k]['ms']) for r in rows],[50,95]))
        if name == 'turn':
            print('median pairwise speedup',np.median([np.median(r['dcfr']['ms'])/np.median(r['net']['ms']) for r in rows]))
            print('largest neural regret on a board',max(r['net']['regret'] for r in rows))
            print('higher regret boards vs equity',sum(r['net']['regret']>r['equity']['regret'] for r in rows))
        assert np.mean([r['net']['mae'] for r in rows]) < np.mean([r['equity']['mae'] for r in rows])


if __name__=='__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--lib',type=Path,help='omit for archived summary only')
    ap.add_argument('--model',type=Path,default=HERE/'weights.npz')
    ap.add_argument('--output',type=Path,default=HERE)
    args = ap.parse_args()
    if args.lib:
        benchmark(Kernel(args.lib),Net(args.model),args.output)
    summary(args.output)
