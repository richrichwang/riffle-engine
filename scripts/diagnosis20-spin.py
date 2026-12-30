"""Repeat the v1.9.0 four-thread turn solve varying only libgomp spin waiting."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess

from diagnosis20 import wide_request
from open19 import CPU, GAMES


def solve(binary, game, count):
    request = wide_request(game, 4, 60)
    env = {'PATH': '/usr/bin:/bin', 'GOMP_SPINCOUNT': str(count)}
    with subprocess.Popen([binary, '--wide'], text=True, env=env, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE) as p:
        p.stdin.write(request)
        p.stdin.close()
        raw = p.stdout.read()
        _, status, usage = os.wait4(p.pid, 0)
        p.returncode = os.waitstatus_to_exitcode(status)
        assert p.returncode == 0
    data = json.loads(raw)
    assert data['iterations'] == 60 and data['threads'] == 4
    return dict(game=game['id'], iterations=60, spinCount=count, clockMs=data['clock'],
                setupMs=data['setup'], exploitability=data['exploitability'],
                processCpuMs=(usage.ru_stime + usage.ru_utime) * 1000, peakKiB=data['peakKiB'])


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('binary', type=Path, help='v1.9.0 native binary compiled with GCC and OpenMP')
    args = ap.parse_args()
    if len(os.sched_getaffinity(0)) != 4:
        ap.error('Pin to four CPUs with taskset.')
    game = next(g for g in GAMES if g['id'] == 'turn')
    digest = hashlib.sha256(args.binary.read_bytes()).hexdigest()
    counts = [0, 500, 100000]
    for trial in (1, 2):
        for count in counts:
            row = solve(args.binary.resolve(), game, count)
            print(json.dumps(dict(cpu=CPU, binarySha256=digest, trial=trial, **row)), flush=True)
        counts.reverse()
