"""Isolated test players. Each job owns its own match directory and seed."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
MODES = ['match','trained','hybrid','blend']
ap=argparse.ArgumentParser()
ap.add_argument('cache',type=Path)
ap.add_argument('--jobs',type=int,default=4)
ap.add_argument('--seeds',type=int,default=8)
ap.add_argument('--start',type=int,default=22341)
panels=ap.add_mutually_exclusive_group()
panels.add_argument('--selective',action='store_true')
panels.add_argument('--confirm',action='store_true')
args=ap.parse_args()
if args.selective:
    MODES=['match','trained','selective']
if args.confirm:
    MODES=['match','selective']


def run(i):
    k=i%len(MODES)
    modes=MODES[k:]+MODES[:k]
    cmd=[sys.executable,HERE.parent/'match.py',args.cache,'--seed',str(args.start+i),
         '--pairs','1','--ids','4','5','--metrics','--breakdown','--modes',*modes]
    data = subprocess.check_output(cmd, text=True, env=dict(os.environ,RIFFLE_LEGACY_22="1"))
    assert len(data.splitlines()) == 4*len(MODES)
    return data


with ThreadPoolExecutor(args.jobs) as pool:
    for text in pool.map(run,range(args.seeds)):
        print(text,end='',flush=True)
