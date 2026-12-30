"""Guarded re-solving on a complete native Hold'em flop, turn and river."""
from pathlib import Path
import json
import math
import subprocess

from .engine import FOLD, Tree, checked, parse


def cumulative_lines(flop, turn, river):
    """Translate independent street menus into Riffle cumulative chip lines.

    turn(flop_end,pot,stack) and river(flop_end,turn_end,pot,stack) return
    rooted Trees. Endings include the closing call or second check.
    """
    lines=set()

    def emit(tree, base, prefix, history):
        for path in tree.lines:
            if path and path[-1]>0:
                lines.add(prefix+tuple(base+x for x in path))
                if len(lines)>10000:
                    raise ValueError('flop adapter supports up to 10,000 wager lines')
        if len(history)==2:
            return
        for path in tree.keys:
            if path in tree.paths or path[-1]==FOLD:
                continue
            cost=max(path[:-1])
            stack=tree.stack-cost
            if stack==0:
                continue
            pot=tree.pot+2*cost
            callback=river if history else turn
            child=callback(*history,path,pot,stack)
            if not isinstance(child,Tree) or child.prefix or child.pot!=pot or child.stack!=stack:
                raise ValueError('bad continuation root, pot or stack')
            paid=base+cost
            parent=prefix+tuple(base+x for x in path[:-1])+(paid,)
            emit(child,paid,parent,history+(path,))
    emit(flop,0,(),())
    return sorted(lines)


def resolve_flop(binary,board,ranges,tree,line,turn,river,*,extensions=(),
                 rare=.002,noise=.01,tolerance=.001,steps=32,refine=96,queries=()):
    """Re-train an unusual observed flop branch and its later streets.

    Returns root and observed policies in policies[0:2]. Extra queries are
    tuples of native labels, e.g. ('check','bet 73','call','4c').
    All floors, gaps and tolerance are in chips at the original flop root.
    """
    if (tree.prefix or not 0<=rare<=1 or not 1e-6<=noise<=1 or
            not math.isfinite(tolerance) or tolerance<0 or
            any(type(v) is not int or not 1<=v<=10**6 for v in (steps,refine))):
        raise ValueError('invalid resolution settings')
    parse(board,ranges,3)
    line=checked(line,tree.stack)
    if not line:
        raise ValueError('a nonempty observed flop decision is required')
    extra=[line+tuple(x) for x in extensions]
    expanded=Tree(tree.pot,tree.stack,(*tree.lines,line,*extra))
    lines=cumulative_lines(expanded,turn,river)
    slots=[expanded.actions[line[:i]].index(x) for i,x in enumerate(line)]
    observed=[]
    for i,amount in enumerate(line):
        if not amount:
            observed.append('check')
        else:
            observed.append(('raise to ' if i and line[i-1] else 'bet ')+str(amount))
    queries=[(),observed,*queries]
    if len(queries)>256:
        raise ValueError('up to 254 extra policy queries')
    for path in queries:
        if isinstance(path,str) or any(not isinstance(token,str) or
                not token or any(x in token for x in '\n\r,') for token in path):
            raise ValueError('use sequences of native action labels')
    def scale(r):
        top=max(r.values())
        return ','.join(f'{hand}:{weight/top:.24f}' for hand,weight in r.items())
    request=[' '.join(board.split()),scale(ranges[0]),scale(ranges[1]),tree.pot,
             tree.stack,steps,refine,int(expanded.keys!=tree.keys),
             *(f'{float(x):.24f}' for x in (rare,noise,tolerance)),len(lines),
             *(','.join(map(str,x)) for x in lines),','.join(map(str,slots)),
             len(queries),*(','.join(path) for path in queries)]
    proc=subprocess.run([str(Path(binary).resolve())],input='\n'.join(map(str,request))+'\n',
                        capture_output=True,text=True)
    if proc.returncode:
        raise ValueError(proc.stderr.strip() or f'native resolver exited {proc.returncode}')
    out=json.loads(proc.stdout)
    out['posterior']=[dict(zip(r,weights,strict=True)) for r,weights in zip(
        ranges,out['posterior'],strict=True)]
    return out
