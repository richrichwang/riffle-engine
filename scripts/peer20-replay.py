"""Regenerate recorded step counts, validate policies and exchange both seats."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile
from peer20 import GAMES, ROOT, solve


def run(records, export, replay):
    for game in GAMES[::-1]:
        def fetch(engine, mode, trial):
            return next(x for x in records if (x['game'], x['engine'], x['mode'], x['trial'])
                        == (game['id'], engine, mode, trial))

        n = len(game['board'].split())
        previous = None
        for mode, trial in [('fixed', 1), ('timed', 1), ('timed', 2)]:
            r, s = [fetch(e, mode, trial) for e in ('Riffle', 'Shark')]
            if previous != s['iterations']:
                check = solve(export, 'Shark', dict(game, steps=s['iterations']), 'fixed', 1)
                assert check['floorEV'] == s['floorEV']
                previous = s['iterations']
            fields = [n, game['pot'], game['stack'], r['iterations'], game['oop'], game['ip'], game['board']]
            for bets, raises in game['menus'][n-3:]:
                fields.extend([','.join(map(str, values)) for values in [bets, raises]])
            out = json.loads(subprocess.check_output([replay], input='\n'.join(map(str, fields))+'\n', text=True))
            assert out['nodes'] == sum(r['nodes']) == sum(s['nodes'])
            for source, key in [(r,'riffleFloor'), (s,'sharkFloor')]:
                delta = max(abs(x-y) for x,y in zip(source['floorEV'], out[key], strict=True))
                assert delta < .001, (source['engine'], source['floorEV'], out[key], delta)
            print(json.dumps(dict(game=game['id'], mode=mode, trial=trial, riffleSteps=r['iterations'],
                                  sharkSteps=s['iterations'], **out), separators=(',', ':')), flush=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('exporter', type=Path)
    ap.add_argument('evaluator', type=Path)
    ap.add_argument('--results', type=Path, default=ROOT / 'research/solver/peer20.ndjson')
    args = ap.parse_args()
    exporter, evaluator = args.exporter.resolve(), args.evaluator.resolve()
    records = [json.loads(line) for line in args.results.read_text().splitlines()]
    if len(os.sched_getaffinity(0)) != 1:
        ap.error('Pin to one CPU.')
    with tempfile.TemporaryDirectory() as tmp:
        os.chdir(tmp)
        run(records, exporter, evaluator)
