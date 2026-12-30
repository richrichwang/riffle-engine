"""Build each input before starting the solver so Node and the solver don't share peak memory."""
import json
from pathlib import Path
from subprocess import check_output
import sys

here = Path(__file__).resolve().parent
original = json.loads((here / 'runs.ndjson').read_text().splitlines()[-1])
assert original['id'] == 'cash-9-200000'
cases = [{**original['spot'], 'poolRows': 100000, 'seed': seed} for seed in (230093,231617,237029)]
two = dict(sizes=[.5, 1], maxRaises=2, includeAllIn=False)
cases.append(dict(cases[0], seed=237169,
                  preflop=dict(sizes=[5,8],maxRaises=1,includeAllIn=False),
                  flop=two, turn=dict(sizes=[.75],maxRaises=1,includeAllIn=False), river=two))
for spot in cases[-1:] if '--stress-only' in sys.argv else cases:
    encoded = check_output(['node','--import','tsx',str(here / 'pool.ts')],
                           input=json.dumps(spot).encode())
    result = json.loads(check_output([sys.argv[1]],input=encoded))
    print(json.dumps(dict(spot=spot,result=result), separators=(',',':')), flush=True)
