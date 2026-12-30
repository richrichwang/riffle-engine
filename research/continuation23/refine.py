"""Compare baseline and predictive turn updates on known controls."""
from .turns import Tree,turn_search,future,as_text,held_turns,Solver,Predictor,HERE
import sys, json
from time import perf_counter

def sweep(solver,model,out):
    cases=[json.loads(r) for r in (HERE/'search.ndjson').read_text().splitlines()]
    with (out/'refine.ndjson').open('w') as f:
        for (b,r,*_),case in zip(list(held_turns(4))[1:],cases):
            assert case['board']==as_text(b)
            t=Tree(100,case['stack'],case['lines'])
            for it,alpha in [(16,1.),(48,1.),(48,0.)]:
                start=perf_counter()
                res=turn_search(solver,case['board'],r,t,future,net=model,updates=it,
                                refine=case['final'],predict=alpha)
                record=dict(id=case['id'],updates=it,predict=alpha,
                            ms=1000*(perf_counter()-start),gap=res.gap,
                            ev=res.chips.tolist(),floor=res.floor.tolist())
                print(json.dumps(record),file=f,flush=True)
                print(record,flush=True)

if __name__=='__main__':
    from pathlib import Path
    out=Path(sys.argv[2]) if len(sys.argv)>2 else HERE
    sweep(Solver(sys.argv[1]),Predictor(out/'weights.npz'),out)
