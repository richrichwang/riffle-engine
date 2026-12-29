"""Print the wide v1.5 comparisons from the published measurements."""
import json
from pathlib import Path
from statistics import mean

ROOT = Path(__file__).resolve().parents[1] / 'research' / 'solver'


def read(stem):
    return [json.loads(x) for x in (ROOT / (stem + '.ndjson')).read_text().splitlines()]


wide = read('wide15')
primary = read('wide15lab')
assert len(wide) == 20 and len(primary) == 10
for mode in ('fixed', 'timed'):
    print('\n', mode)
    rows = [x for x in wide if x['mode'] == mode]
    assert len({x['config']['board'] for x in rows}) == 10
    for x in rows:
        r, p, s = x['predictive'], x['peer'], x['replay']
        control = f"{x['refined']['exploitability']:.3f}" if 'refined' in x else '—'
        print(f"| {x['config']['board']} | {s['policies']:,} | {' / '.join(str(h) for h in r['hands'])} | "
              f"{r['iterations']} / {p['iterations']} | {r['clock']/1000:.2f} / {p['clock']/1000:.2f} | "
              f"{r['exploitability']:.3f} / {p['exploitability']:.3f} | {s['edge']:+.4f} | {control} |")
    for street in ('turn', 'flop', ''):
        games = [x for x in rows if x['name'].endswith(street)]
        diffs = [x['replay']['edge'] for x in games]
        controls = [x for x in games if 'refined' in x]
        print(street or 'all', 'positive', sum(v > 0 for v in diffs), 'mean', round(mean(diffs), 6),
              'smaller gap', sum(x['predictive']['exploitability'] < x['peer']['exploitability'] for x in games),
              'smaller vs refined', sum(x['predictive']['exploitability'] < x['refined']['exploitability'] for x in controls),
              'of', len(controls))
    rust = [x for x in primary if x['mode'] == mode and x['name'].startswith('rust-')]
    rust.extend(x for x in rows if 'lab' in x)
    assert len(rust) == 6
    wins = 0
    for x in rust:
        r, p = x.get('riffle') or x['predictive'], x['lab']
        wins += r['exploitability'] < p['exploitability']
        clock = r.get('clockMs') or r['clock']
        print(f"| {x['config']['board']} | {r['iterations']} / {p['iterations']} | {clock/1000:.2f} / {p['clockMs']/1000:.2f} | "
              f"{r['exploitability']:.3f} / {p['exploitability']:.3f} |")
    print('Lab Rust smaller gap', wins)
