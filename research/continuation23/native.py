"""Contrast the experimental turn search with Riffle's uncut native solver."""
import json
import subprocess
import sys
from .turns import Tree,future,as_text,held_turns,HERE
from .engine import FOLD,CALL


def convert(t):
    # The production engine expects cumulative commitments across both
    # streets. Fold, call and check are automatic. Add every supported size.
    lines=set(t.lines)
    for path in t.keys:
        if path in t.paths or path[-1]==FOLD:
            continue
        total=max(path[:-1])
        if total==t.stack:
            continue
        parents=path[:-1]+(total,)
        subtree=future(path,t.pot+2*total,t.stack-total)
        for p in subtree.lines:
            lines.add(parents+tuple(total+x for x in p))
    return sorted(lines)


def fmt(r):
    top=max(r.values())
    return ','.join(f'{k}:{v/top:.15f}' for k,v in r.items())


def compare(binary):
    cases=[json.loads(x) for x in (HERE/'search.ndjson').read_text().splitlines()]
    for (b,r,*_),case in zip(list(held_turns(4))[1:],cases):
        assert as_text(b)==case['board']
        t=Tree(100,case['stack'],case['lines'])
        lines=convert(t)
        for it in [16,48,384]:
            req=[4,case['board'],fmt(r[0]),fmt(r[1]),t.pot,t.stack,it,0,1,1,0,
                 .25,1.2,4,6,len(lines),*(','.join(map(str,x)) for x in lines),0]
            result=json.loads(subprocess.check_output([binary,'--wide-float32'],
                              input='\n'.join(map(str,req))+'\n',text=True))
            assert result['hands']==case['hands']
            assert result['boards']==[0,1,48]
            for k in ('net','reference','probe'):
                f=case[k]['floor']
                assert f[0]+result['floorEV'][1]<=100.0001
                assert f[1]+result['floorEV'][0]<=100.0001
            print(json.dumps(dict(id=case['id'],**result)))


if __name__=='__main__':
    compare(sys.argv[1])
