"""Separate the turn and river discount changes on the v1.9 wide-menu controls."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1] / 'research/solver'
baseline = Path(sys.argv[1]) / 'research/solver'
controls = [json.loads(x)['config'] for x in (root / 'stable18.ndjson').read_text().splitlines()[::2]]


def solve(binary, index, turn, river):
    game = controls[index]
    args = [4, game['board'], game['oop'], game['ip'], game['pot'], game['stack'],
            56, 0, 1, 1, 1, 0.1, 1.5, 5, turn, river, 0]
    for street in [game, game['river']]:
        for menu in [*street['betSizes'], street['raiseSizes']]:
            args.append(','.join(map(str, menu)))
        args.append(street['maxRaises'])
    data = '\n'.join(map(str, [*args, 0])) + '\n'
    result = json.loads(subprocess.check_output([binary, '--wide'], input=data, text=True))
    return dict(id=index, turnRamp=turn, riverRamp=river,
                floorEV=result['floorEV'], exploitability=result['exploitability'])


def edit(source, old, new):
    assert source.count(old) == 1, old
    return source.replace(old, new)


with tempfile.TemporaryDirectory() as tmp:
    cwd = Path(tmp)
    for name in ['native.cpp', 'fresh18.hpp', 'nativeSimd.hpp', 'wasm/river.cpp']:
        (cwd / name).parent.mkdir(exist_ok=True)
        (cwd / name).write_bytes((baseline / name).read_bytes())
    raw = (baseline / 'wideNative.hpp').read_bytes()
    assert hashlib.sha256(raw).hexdigest() == '19edb99127ba0e6b1f5b96be77c4fe4ce9364519126db884eb7ddc7ccff66824'
    code = edit(raw.decode(), 'float predict, pos, neg, avg;',
                'float predict, pos, neg, avg, riverNeg; double riverRamp;')
    code = edit(code, 'g.ramp = fresh::decimal(line());',
                'g.ramp = fresh::decimal(line()); g.riverRamp = fresh::decimal(line());')
    code = edit(code, 'neg = std::min(.95, t / (t + ramp));',
                'neg = std::min(.95, t / (t + ramp)); riverNeg = std::min(.95, t / (t + riverRamp));')
    code = edit(code, 'inline void updatePair(int w,', 'inline void updatePair(float negative, int w,')
    for x in ('a', 'b'):
        line = f'{x} *= {x} > 0.f ? Pack{{}} + pos : Pack{{}} + neg;'
        code = edit(code, line, line.replace('+ neg;', '+ negative;'))
    code = edit(code, 'updatePair(w, own,', 'updatePair(riverNeg, w, own,')
    code = edit(code, 'updatePair(m, own,', 'updatePair(d.street==2 ? riverNeg : neg, m, own,')
    code = edit(code, 'Pack{} + neg;', 'Pack{} + (d.street==2 ? riverNeg : neg);')
    (cwd / 'wideNative.hpp').write_text(code)
    exe = cwd / 'solve'
    subprocess.run([os.environ.get('CXX', 'g++'), '-O3', '-ffp-contract=off',
                    '-std=c++17', '-pthread', '-march=native', 'native.cpp', '-o', exe],
                   cwd=tmp, check=True)
    pilot = [json.loads(x) for x in (root / 'menu20-pilot.ndjson').read_text().splitlines()]
    for i in map(int, sys.argv[2:] or (7,)):
        settings = [(32, 32)]
        for ramp in (8, 12, 16):
            settings.extend([(ramp, 32), (32, ramp), (ramp, ramp)])
        for t, r in settings:
            row = solve(exe, i, t, r)
            if t == r:
                ref = next(x for x in pilot if x['id'] == i and x['iterations'] == 56 and x['retentionRamp'] == t)
                assert row['exploitability'] == ref['exploitability']
            print(json.dumps(row, separators=(',', ':')), flush=True)
