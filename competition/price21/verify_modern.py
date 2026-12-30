"""Audit the extra 32 local matches against the two published Camello policies."""
import json
from pathlib import Path
from itertools import product

data = [json.loads(line) for line in Path(__file__).with_name('modern.ndjson').read_text().splitlines()]
seeds = range(21221, 21225)
modes = ('match', 'risk')
entries = set(product(seeds, ('8', '10'), modes, (0, 1)))
digests = {}
for game in data:
    seed, name, mode, seat = (game[k] for k in ('seed', 'opponent', 'mode', 'seat'))
    entries.remove((seed, name, mode, seat))
    assert len(bytes.fromhex(game['deals'])) == 32
    assert digests.setdefault(seed, game['deals']) == game['deals']
    assert game['hands'] == 1000
    assert all(0 < s < 60 for s in game['seconds'])
    assert 0 < game['metrics']['peak_kib'] < 10**9/1024
    assert sum(part['chips'] for part in game['half_stack'].values()) == game['chips']
    assert sum(part['hands'] for part in game['half_stack'].values()) == 1000
    assert ('cfr' in game) == (name == '10')
    assert ('tested' in game['metrics']) == (mode == 'risk')
assert not entries and len(set(digests.values())) == 4
print('| Opponent | Mode | Match wins | Chip total | Max Riffle clock, s | Max Riffle MiB |')
print('|---|---|---:|---:|---:|---:|')
for name, label in [('8', 'Camello 3.1.0'), ('10', 'Camello CFR')]:
    for mode in modes:
        rows = [r for r in data if r['opponent'] == name and r['mode'] == mode]
        wins = sum(r['chips']>0 for r in rows)
        chips = sum(r['chips'] for r in rows)
        time = max(r['seconds'][0] for r in rows)
        peak = max(r['metrics']['peak_kib'] for r in rows) / 1024
        print(f'| {label} | {mode} | {wins}/8 | {chips:+} | {time:.3f} | {peak:.1f} |')

# Both Camello policies cut their simulation counts below 45 s remaining.
# Compare paired legs by the actual charge. Matching deals alone cannot
# control a policy that responds to wall-clock noise.
pairs = {(r["opponent"], r["seed"], r["seat"]): r for r in data if r["mode"] == "match"}
crossed, changed = 0, 0
for r in data:
    if r["mode"] != "risk":
        continue
    base = pairs[r["opponent"], r["seed"], r["seat"]]
    crossed += max(r["seconds"][1], base["seconds"][1]) > 15
    changed += r["chips"] != base["chips"]
    assert r["metrics"]["extra_folds"] == r["metrics"]["different_from_guard"] == 0
    if max(r["seconds"][1], base["seconds"][1]) <= 15:
        assert (r["chips"], r["actions"]) == (base["chips"], base["actions"])
assert (crossed, changed) == (7, 7)
assert [sum(r["metrics"].get("tested", 0) for r in data if r["opponent"] == opp)
        for opp in ("8", "10")] == [26, 19]
