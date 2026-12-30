"""Native flop branch benchmark. Synthetic ranges, exact board enumeration."""
import json
from pathlib import Path
import subprocess
import sys

import numpy as np

from .flop import resolve_flop, cumulative_lines
from .train import Tree, sample, as_text


def future(*args):
    pot,stack=args[-2:]
    small=min(stack,max(1,pot//2))
    # Include turn and river bets. All-ins are automatic showdowns.
    return Tree(pot,stack,[(small,stack) if small<stack else (stack,),(0,stack)])


def control(native,board,ranges,tree,steps):
    def fmt(r):
        return ','.join(f'{hand}:{weight/max(r.values()):.24f}' for hand,weight in r.items())
    lines=cumulative_lines(tree,future,future)
    request=[3,board,fmt(ranges[0]),fmt(ranges[1]),tree.pot,tree.stack,steps,0,1,0,0,
             .25,1.2,4,6,len(lines),*(','.join(map(str,x)) for x in lines),0]
    res=json.loads(subprocess.check_output([native,'--wide-float32'],
                   input='\n'.join(map(str,request))+'\n',text=True))
    return dict(floor=res['floorEV'],gap=res['exploitability'],ev0=res['ev'][0],
                ms=res['elapsed'],steps=steps)


def benchmark(binary,native):
    rng=np.random.default_rng(235307)
    for i in range(8):
        b,ranges=sample(rng,n=3)
        board=as_text(b)
        tree=Tree(100,210,[(40,125,210),(0,65,210),(210,)])
        line=[(0,73),(40,110),(68,),(0,65,180)][i%4]
        extension=[(210,)] if line[-1]<180 else []
        expanded=Tree(100,210,(*tree.lines,line,*(line+x for x in extension)))
        steps,refine=16,48
        test=resolve_flop(binary,board,ranges,tree,line,future,future,
                          extensions=extension,steps=steps,refine=refine,tolerance=0.)
        assert test['reason']=='expanded' and test['boards']==[1,49,2352]
        assert all(x>=y-1e-6 for x,y in zip(test['result']['floor'],test['base']['floor']))
        base=control(native,board,ranges,expanded,steps)
        longer=control(native,board,ranges,expanded,steps*2)
        np.testing.assert_allclose(test['base']['floor'],base['floor'],atol=.0001,rtol=.000001)
        for key in ['posterior','policies']:
            del test[key]
        print(json.dumps(dict(id=i,board=board,hands=list(map(len,ranges)),line=line,
                              steps=steps,refine=refine,control=base,longer=longer,**test)),flush=True)


if __name__=='__main__':
    benchmark(*map(Path,sys.argv[1:]))
