"""Verify the paired discard trials including timing and lead-lock configuration."""
import json
from itertools import product
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from report import summarize

path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).with_name('reply.ndjson')
rows = [json.loads(line) for line in path.read_text().splitlines()]
expected = set()
for base, start in (('match', 21301), ('chips', 21401)):
    test = 'reply' if base == 'match' else 'reply-chips'
    expected.update(product(range(start, start+8), ('4','5'), (0,1), (base, test)))
results, deals = {}, {}
repeat = '--repeat' in sys.argv[2:]
if repeat:
    expected = set(product(range(21501, 21517), ('5',), (0,1), ('chips','reply-chips')))
for r in rows:
    key = tuple(r[f] for f in ('seed','opponent','seat','mode'))
    expected.remove(key)
    assert len(bytes.fromhex(r['deals'])) == 32
    assert deals.setdefault(key[0],r['deals']) == r['deals']
    assert r['hands'] == sum(part['hands'] for part in r['half_stack'].values()) == 1000
    assert r['chips'] == sum(part['chips'] for part in r['half_stack'].values())
    assert 0 < r['metrics']['peak_kib'] < 10**9 / 1024
    # Riffle reduces the sample count below 10 s or less remaining.
    # The independent CFR+ bot reduces work below 20 s remaining.
    assert 0 < r['seconds'][0] < 50
    assert 0 < r['seconds'][1] < (40 if key[1] == '5' else 60)
    results[key] = r['chips']
assert not expected and len(set(deals.values())) == 16
summarize(rows)
print('Maximum bot peak MiB', round(max(r['metrics']['peak_kib'] for r in rows)/1024, 2))
for mode, control in [('reply','match'),('reply-chips','chips')]:
    effects = [(x>0) - (results[(s,o,i,control)]>0) for (s,o,i,m), x in results.items() if m == mode]
    if not effects:
        continue
    print(mode, 'additional wins', effects.count(1), 'lost wins', effects.count(-1),
          'unchanged win indicator', effects.count(0))

if repeat:
    original = [json.loads(s) for s in path.with_name('reply.ndjson').read_text().splitlines()]
    initial = [r for r in original if r['opponent'] == '5' and r['mode'] in ('chips','reply-chips')]
    assert len(initial) == 32
    assert len({r['deals'] for r in initial + rows}) == 24
    print('Pooled unrestricted panel against the independent CFR+ bot')
    summarize(initial + rows)
    for name, subset in [('initial',initial), ('repeat',rows)]:
        for mode in ('chips','reply-chips'):
            games = [r for r in subset if r['mode'] == mode]
            totals = {k:sum(g['half_stack'].get(k,{}).get('chips',0) for g in games)
                      for k in ('5-raise','6-raise','6-call')}
            print(name, mode, sum(r['chips'] for r in games), totals)
