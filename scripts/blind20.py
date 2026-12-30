"""Six precommitted poker games. One native process per engine, mode and CPU limit."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time
import open19

ROOT = open19.ROOT
LEAGUE = ROOT / 'research/solver/blind20-games.json'
DIGEST = '83e0981def549a9c789b6fc11c9c1abdfa345ddd93eade9960956d3330a85cdd'
ENV = {'PATH': os.environ['PATH'], 'LC_ALL': 'C'}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def compile_peer(directory, output):
    """Relink the existing upstream objects with extra digits in the UPI report only."""
    open19.source_check(directory)
    output.mkdir(parents=True, exist_ok=True)
    binary, source = output / 'precise', output / 'upi.cpp'
    before = (directory / 'src/upi.cpp').read_text()
    old = next(row for row in before.splitlines() if 'Exploitable for: %.3f' in row)
    assert old.count('%.3f') == 6
    source.write_text(before.replace(old, old.replace('%.3f', '%.9f')))
    files = sorted(f for f in (directory / 'build').glob('*.o') if f.name != 'upi.o')
    assert any(f.name == 'main.o' for f in files)
    subprocess.run(['g++', '-std=c++20', '-O3', '-march=native', '-DNDEBUG', '-I',
                    directory / 'src', source, *files, '-o', binary, '-lz', '-lpthread',
                    '-ldl'], check=True)
    return binary


def tree(g):
    """Derive each decision on a single public sequence shared by both programs."""
    sizes = {}
    for line in g['lines']:
        for i, value in enumerate(line):
            if value > (line[i-1] if i else 0):
                sizes.setdefault(tuple(line[:i]), set()).add(value)
    sample = ['2c', '3c'][:5-len(g['board'].split())]
    assert set(sample).isdisjoint(g['board'].split())
    decisions, paths, menus = {}, [], []
    counts = [0, 0, 0]

    def walk(key, history, depth, player, paid, owed, base, actions):
        counts[2-len(sample)+depth] += 1
        targets = sorted(sizes.pop(history, []))
        facing = owed > paid
        riffle = ['fold', 'call'] if facing else ['check']
        for total in targets:
            assert owed < total <= g['stack']
            assert total-owed >= owed-paid or total == g['stack']
            riffle.append(('raise to ' if facing else 'bet ') + str(total-base))
        paths.append(actions)
        menus.append([player, riffle])
        children = {}
        decisions[key] = children

        def decision(tag, label, total):
            children[tag] = ['IP_DEC', 'OOP_DEC'][player]
            walk(key+':'+tag, history+(total,), depth, 1-player, owed, total, base,
                 actions+[label])

        for total, label in reversed(list(zip(targets, riffle[2 if facing else 1:]))):
            decision('b'+str(total), label, total)
        if not facing and player == 0:
            decision('c', 'check', owed)
        elif depth < len(sample) and owed < g['stack']:
            children['c'] = 'SPLIT_NODE'
            card = sample[depth]
            walk(key+':c:'+card, history+(owed,), depth+1, 0, owed, owed, owed,
                 actions+['call' if facing else 'check', card])
        else:
            children['c'] = 'END_NODE'
        if facing:
            children['f'] = 'END_NODE'
    walk('r:0', (), 0, 0, 0, 0, 0, [])
    assert not sizes
    return decisions, paths, menus, counts


def run_riffle(binary, game, threads, mode, inspect=None):
    request = dict(binary=str(binary), game=game, threads=threads, mode=mode, inspect=inspect)
    r = json.loads(subprocess.run(
        ['node', '--import', 'tsx', 'scripts/blind20.mjs'], cwd=ROOT, text=True, env=ENV,
        input=json.dumps(request), stdout=subprocess.PIPE, check=True, timeout=240).stdout)
    assert r['threads'] == threads
    return r


def run_open(binary, game, threads, mode, audit_keys=None):
    commands = open19.commands(game)
    commands[commands.index('set_threads 1')] = f'set_threads {threads}'
    with subprocess.Popen([binary], text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          env=ENV, cwd=binary.parent) as proc:
        def send(*lines):
            proc.stdin.write('\n'.join(lines)+'\n')
            proc.stdin.flush()

        def until(marker):
            result = []
            for line in proc.stdout:
                row = line.rstrip()
                if row == marker:
                    return result
                if re.search('ERROR|failed|too long', row, re.I):
                    raise ValueError(row)
                result.append(row)
            raise RuntimeError(marker)

        try:
            send('show_version', 'is_ready')
            version = until('is_ready ok!')[-1]
            assert version.startswith('OpenSolver')
            start = time.monotonic_ns()
            send(*commands, 'is_ready')
            ready = until('is_ready ok!')
            setup = (time.monotonic_ns()-start)/1e6
            assert 'build_tree ok!' in ready and 'set_threads ok!' in ready
            if mode == 'timed':
                left = game['budgetMs']-setup
                assert left > 0
                go = f'go {left/1000:.9f} seconds'
            else:
                go = f"go {1 if mode=='audit' else game['iterations']} steps"
            send(go, 'wait_for_solver', 'show_iters', 'is_ready')
            result = until('wait_for_solver ok!')
            elapsed = (time.monotonic_ns()-start)/1e6
            iterations = int(until('is_ready ok!')[-1])
            status = Path(f'/proc/{proc.pid}/status').read_text()
            peak = int(re.search(r'VmHWM:\s+(\d+) kB', status)[1])

            def value(key):
                return float(next(x for x in result if x.startswith(key+': ')).split(': ')[1])

            clock = setup + 1000*value('running time')
            ev = [value(f'EV {label}') for label in ['OOP', 'IP']]
            floor = [game['pot']-value(label+"'s MES") for label in ['IP', 'OOP']]
            out = dict(iterations=iterations, setup=setup, clock=clock, elapsed=elapsed,
                       peakKiB=peak, ev=ev, floorEV=floor, exploitability=value('Exploitable for'))
            if audit_keys is not None:
                send('show_hand_order', 'show_range OOP r:0', 'show_range IP r:0', 'is_ready')
                order, *ranges = until('is_ready ok!')
                order = [''.join(sorted((h[:2], h[2:]))) for h in order.split()]
                assert len(set(order)) == 1326 and len(ranges) == 2
                out['ranges'] = []
                for line in ranges:
                    weights = list(map(float, line.split()))
                    assert len(weights) == len(order)
                    out['ranges'].append({h:w for h,w in zip(order,weights) if w})
                for key, expected in audit_keys.items():
                    send('show_children '+key, 'is_ready')
                    answer = '\n'.join(until('is_ready ok!'))
                    children = re.findall(r'child \d+:\n(\S+)\n(\S+)', answer)
                    assert children == [(key+':'+tag, kind) for tag,kind in expected.items()], key
            proc.stdin.close()
            assert proc.wait(timeout=30) == 0
            return out
        finally:
            if proc.poll() is None:
                proc.kill()


def check(game, row, mode):
    assert abs(sum(row['ev'])-game['pot']) < .002
    assert abs((game['pot']-sum(row['floorEV']))/2-row['exploitability']) < .002
    assert row['peakKiB'] > 0 and row['exploitability'] >= -.0001
    assert row['elapsed']+.002 >= row['clock'] >= row['setup'] > 0
    if mode == 'timed':
        assert row['clock']+.005 >= game['budgetMs']
    else:
        assert row['iterations'] == (1 if mode=='audit' else game['iterations'])


def audit(game, binary, peer):
    branches, paths, menus, counts = tree(game)
    r = run_riffle(binary, game, 1, 'audit', paths)
    o = run_open(peer, game, 1, 'audit', branches)
    check(game, r, 'audit')
    check(game, o, 'audit')
    assert r.pop('menus') == menus
    assert r['decisions'] == counts
    weights = [{h:float(w) for h,w in seat.items()} for seat in r.pop('ranges')]
    assert weights == o.pop('ranges')
    assert list(map(len, weights)) == r['hands']
    delta = max(abs(x-y) for k in ('ev','floorEV') for x,y in zip(r[k], o[k]))
    assert delta < .002, delta
    return dict(id=game['id'], decisions=counts, menus=len(paths), hands=r['hands'],
                weightDigest=hashlib.sha256(json.dumps(weights, sort_keys=True).encode()).hexdigest(),
                riffleEV=r['ev'], riffleFloor=r['floorEV'], peerEV=o['ev'], peerFloor=o['floorEV'],
                maxAbsDelta=delta)


def study(games, binary, peer, threads, cpus):
    """Reverse engine order by game, CPU count and mode. Keep all trials."""
    one = threads == 1
    os.sched_setaffinity(0, cpus[:threads])
    assert len(os.sched_getaffinity(0)) == threads
    for i in range(len(games)):
        index = i if one else len(games)-i-1
        g = games[index]
        for mode in (['fixed', 'timed'] if one else ['timed', 'fixed']):
            order = ['riffle', 'open']
            if (index + int(one) + int(mode=='fixed')) % 2:
                order.reverse()
            pair = dict(id=g['id'], threads=threads, mode=mode, order=order,
                        budgetMs=g['budgetMs'] if mode=='timed' else 0)
            for engine in order:
                row = (run_riffle(binary, g, threads, mode) if engine=='riffle'
                       else run_open(peer, g, threads, mode))
                check(g, row, mode)
                row.pop('threads',None)
                pair[engine] = row
            yield pair


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['build', 'audit', 'study'])
    parser.add_argument('open_directory', type=Path)
    parser.add_argument('temporary_directory', type=Path)
    parser.add_argument('binary', type=Path, nargs='?')
    args = parser.parse_args()
    assert digest(LEAGUE) == DIGEST
    directory, work = args.open_directory.resolve(), args.temporary_directory.resolve()
    if args.command == 'build':
        compile_peer(directory, work)
        return
    games = json.loads(LEAGUE.read_text())
    cpus = sorted(os.sched_getaffinity(0))
    open19.source_check(directory)
    peer, binary = work/'precise', args.binary.resolve()
    if args.command == 'audit':
        assert len(cpus) == 1
        for game in games:
            print(json.dumps(audit(game,binary,peer), separators=(',',':')), flush=True)
    else:
        assert len(cpus) == 4
        hashes = dict(riffle=digest(binary), open=digest(peer))
        for threads in (1,4):
            for pair in study(games,binary,peer,threads,cpus):
                pair.update(executableSha256=hashes, cpus=cpus[:threads], cpu=open19.CPU,
                            openSolverCommit=open19.UPSTREAM)
                print(json.dumps(pair,separators=(',',':')),flush=True)
        assert hashes == dict(riffle=digest(binary), open=digest(peer))


if __name__ == '__main__':
    main()
