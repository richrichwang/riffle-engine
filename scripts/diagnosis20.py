"""Decompose storage in the two pinned baselines. Run after building OpenSolver."""
import argparse
from pathlib import Path
import json
import os
import subprocess
import tempfile
import open19


def run(*args, data=None):
    return subprocess.run(args, input=data, capture_output=True, text=True, check=True)


def compile_probe(*args):
    subprocess.run(['g++', '-O0', '-march=native', '-DNDEBUG', *args], check=True)


def riffle(out, ref):
    for f in ['native.cpp', 'nativeSimd.hpp', 'fresh18.hpp', 'wideNative.hpp', 'wasm/river.cpp']:
        file = out / f
        file.parent.mkdir(exist_ok=True)
        file.write_text(run("git", "show", f"{ref}:research/solver/{f}").stdout)
    file = out / 'wideNative.hpp'
    s = file.read_text()
    assert s.count('  g.init(b);') == 1
    # No iteration timings. Count occupied elements of each live vector at the
    # end of setup, before training. The v1.9 kernel never expands these rows.
    s = s.replace('  g.init(b);', r'''  g.init(b);
    size_t state=0,blockers=0,back=0,values=0,equity=0,pool=0,joins=0,scheduled=0;
    auto visit = [&](auto&& self,const Deal& d)->void{
      for(int p=0;p<2;++p){
        state += d.state[p].size()*sizeof(float);
        blockers += d.rows[p].size()*sizeof(Row);
        for(auto& cp : d.copies) back+=cp.parent[p].size()*sizeof(U16);
      }
      values+=d.values.size()*sizeof(float);
      equity+=d.equity.size()*sizeof(short);
      for(auto& child:d.next) self(self,*child);
    };
    visit(visit,g.deal);
    for(auto& v:g.pool)pool+=v.size()*sizeof(float);
    auto first_street = [&](auto&& self,const Play& n)->void{
      if(n.actor==-1){
        if(!n.forced){
          ++joins;scheduled+=g.deal.next.size();
        }
      }else if(n.actor>=0)for(auto& x:n.children)self(self,x);
    };
    first_street(first_street,g.root);
    std::cout<<state<<' '<<blockers<<' '<<back<<' '<<values<<' '<<equity<<' '<<pool<<' '<<joins<<' '<<scheduled<<'\n';
    return 0;''')
    file.write_text(s)
    exe = out / 'riffle-diag'
    compile_probe('-std=c++17', '-fopenmp', '-ffp-contract=off', out / 'native.cpp', '-o', exe)
    return exe


def upstream(out, root):
    open19.source_check(root)
    file = out / 'upi.cpp'
    s = (root / 'src/upi.cpp').read_text()
    at = '  t->allocate_storage();\n  tree_ = std::move(t);'
    assert s.count(at) == 1
    file.write_text(s.replace(at, r'''  t->allocate_storage();
    auto bytes=[](const auto& v){ return v.size()*sizeof(v[0]); };
    size_t rank=0, equity=0;
    for(auto& b:t->showdowns)
        for(int p=0;p<2;++p)
            rank+=bytes(b.ent[p])+bytes(b.groups[p])+bytes(b.blocked[p]);
    for(auto& a:t->allins)
        equity+=bytes(a.e2)+bytes(a.e2b)+bytes(a.tri8)+bytes(a.tri16)+bytes(a.live);
    std::fprintf(stderr, "diag %zu %zu %zu %d %d %d %zu %zu %zu\n", (size_t)t->storage_floats,
          t->regrets.size()*sizeof(float), t->strat.size()*sizeof(float),
          int(t->compressed), int(predictive_), int(t->chances.size()),
          t->showdowns.size(), rank, equity);
    tree_ = std::move(t);'''))
    exe = out / 'sender'
    objects = [f for f in sorted((root / 'build').glob('*.o')) if f.name != 'upi.o']
    compile_probe('-std=c++20', '-I', root / 'src', file, *objects, '-o', exe, '-lz', '-lpthread', '-ldl')
    return exe


def wide_request(game, threads, steps):
    """v1.9 --wide protocol for cumulative action lines and a uniform opening."""
    n = len(game['board'].split())
    fields = [n, game['board'], game['oop'], game['ip'], game['pot'], game['stack'],
              steps, 0, threads, 1, 0]
    fields += [.35, 1.25, 5, 16] if n == 3 else [.25, 1.2, 4, 6]
    fields += [len(game['lines']), *[','.join(map(str, x)) for x in game['lines']], 0]
    return '\n'.join(map(str, fields)) + '\n'


def inspect_game(game, threads, ours, peer):
    result = run(ours, '--wide', data=wide_request(game, threads, 1))
    local_names = ('stateBytes', 'rowBytes', 'mapBytes', 'valuesBytes', 'equityBytes',
                   'poolBytes', 'firstJoins', 'firstTasks')
    local = dict(zip(local_names, map(int, result.stdout.split()), strict=True))

    cmds = open19.commands(game)
    cmds[cmds.index('set_threads 1')] = f'set_threads {threads}'
    result = run(peer, data='\n'.join([*cmds, 'is_ready', 'exit']) + '\n')
    stats = next(x for x in result.stderr.splitlines() if x.startswith('diag '))
    peer_names = ('cells', 'regretBytes', 'averageBytes', 'compressed', 'predictive', 'chances',
                  'showdowns', 'showdownRowBytes', 'equityBytes')
    other = dict(zip(peer_names, map(int, stats.split()[1:]), strict=True))
    assert not other['compressed'] and not other['predictive']
    return {'game': game['id'], 'threadsRequested': threads, 'riffle19': local, 'opensolver': other}


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("opensolver", type=Path)
    ap.add_argument("--ref", default='v1.9.0')
    args = ap.parse_args()
    if len(os.sched_getaffinity(0)) != 1:
        ap.error('Pin to one CPU with taskset. Only allocating the structures.')
    with tempfile.TemporaryDirectory() as tmp:
        ours = riffle(Path(tmp), args.ref)
        peer = upstream(Path(tmp), args.opensolver.resolve())
        for game in open19.GAMES:
            if game['id'] in ('edge', 'turn'):
                for threads in (1, 4):
                    print(json.dumps(inspect_game(game, threads, ours, peer), separators=(',', ':')))
