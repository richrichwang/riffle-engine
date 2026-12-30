"""Run matched one-core Shark 2.0 and Riffle games. See research/solver/peer20.md."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess

from open19 import CPU, ROOT

GAMES = json.loads((ROOT / 'research/solver/peer20-games.json').read_text())
SHARK = '23e5915f4c6dc6c1c88257f037f61704ca189221'


def solve(binary, engine, game, mode, trial):
    n = len(game['board'].split())
    flop = n == 3
    budget = game['budget'] if mode == 'timed' else 0
    steps = 1 if mode == 'uniform' else 100000 if budget else game['steps']
    fields = [n, *(game[k] for k in ('board', 'oop', 'ip', 'pot', 'stack')), steps, budget]
    args = [binary]
    if engine == 'Shark':
        for menu in game['menus']:
            for sizes in menu or [[], []]:
                fields.extend([len(sizes), *sizes])
    else:
        args.append('--wide')
        # v2 native menu defaults. Only the uniform control changes the opening prior.
        fields.extend([1, 1, int(mode != 'uniform'), 0.2 if flop else 0, 1.5 if flop else 1.4,
                       5, 16 if flop else 32, 0])
        for bets, raises in game['menus'][n - 3:]:
            fields.extend([','.join(map(str, sizes)) for sizes in [bets, bets, raises]])
            fields.append(32)
        fields.append(0)
    digest = hashlib.sha256(binary.read_bytes()).hexdigest()
    raw = subprocess.run(args, text=True, input='\n'.join(map(str, fields)) + '\n',
                         capture_output=True, check=True).stdout
    out = json.loads(raw)
    if engine == 'Riffle':
        out['nodes'] = [d * b for d, b in zip(out['decisions'], out['boards'], strict=True)]
    else:
        out['revision'] = SHARK
    assert (out['clock'] >= budget and out['iterations'] < steps) if budget else (out['iterations'] == steps)
    assert abs(game['pot'] - sum(out['floorEV']) - 2 * out['exploitability']) < 1e-5
    return dict(game=game['id'], engine=engine, mode=mode, budget=budget, trial=trial,
                binarySha256=digest, cpu=CPU, **out)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('riffle', type=Path)
    ap.add_argument('shark', type=Path)
    ap.add_argument('--controls', action='store_true')
    args = ap.parse_args()
    if len(os.sched_getaffinity(0)) != 1:
        ap.error('Pin both engines to one CPU with taskset.')
    engines = [('Riffle', args.riffle.resolve()), ('Shark', args.shark.resolve())]
    for trial in (0, 1, 2):
        if args.controls and trial > 0:
            break
        modes = (['uniform'] if not trial else ['fixed', 'timed'] if trial == 1 else ['timed', 'fixed'])
        for game in GAMES if trial < 2 else GAMES[::-1]:
            for mode in modes:
                rows = []
                for engine, binary in engines:
                    row = solve(binary, engine, game, mode, trial)
                    print(json.dumps(row, separators=(',', ':')), flush=True)
                    rows.append(row)
                a, b = rows
                assert a['hands'] == b['hands'] and a['nodes'] == b['nodes']
                if mode == 'uniform':
                    assert max(abs(x-y) for x,y in zip(a['floorEV'], b['floorEV'])) < .001
        if trial == 1:
            engines.reverse()
