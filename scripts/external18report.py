"""Tabulate the matched 1.8 runs from a source checkout."""
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1] / 'research' / 'solver'


def read(name):
    return list(map(json.loads, (root / (name + '.ndjson')).read_text().splitlines()))


def show():
    main = {(r['name'], r['mode']): r for r in read('stable18')}
    rows = read('external18')
    print('| Board | Fixed gap | Fixed seconds | Budget, s | Timed steps | Timed gap | Timed seconds |')
    print('|---|---:|---:|---:|---:|---:|---:|')
    for entry in rows:
        name = entry['name']
        f = main[name, 'fixed']['stable']
        t = main[name, 'timed']['stable']
        g, u = entry['fixed'], entry['timed']
        print(f"| {entry['config']['board']} | {f['exploitability']:.4f} / {g['exploitability']:.4f} "
              f"| {f['clock']/1000:.2f} / {g['clockMs']/1000:.2f} | {u['budgetMs']/1000:.0f} "
              f"| {t['iterations']} / {u['iterations']} "
              f"| {t['exploitability']:.4f} / {u['exploitability']:.4f} "
              f"| {t['clock']/1000:.2f} / {u['clockMs']/1000:.2f} |")
    for mode in ['fixed', 'timed']:
        print(mode, "lower Riffle gap", sum(main[r['name'], mode]['stable']['exploitability']
              < r[mode]['exploitability'] for r in rows), "of", len(rows))
    print()
    for entry in read('external18numpy'):
        print(entry['config']['board'], entry['riffle']['iterations'],
              'gap', entry['riffle']['exploitability'], entry['fixed']['exploitability'],
              'edge', entry['crossPlay']['edge'])
    print()
    print('| Run | Engine | Limit | Steps | Seconds | Gap |')
    print('|---|---|---|---:|---:|---:|')
    for i, r in enumerate(read('external18open')):
        limit = '12 s' if r['mode'] == 'timed' else '60 steps'
        label = str(i//4 + 1) if r['mode'] in ['fixed', 'timed'] else r['mode']
        print(f"| {label} | {r['engine']} | {limit} | {r['iterations']} | "
              f"{r['clockMs']/1000:.3f} | {r['exploitability']:.6f} |")


if __name__ == '__main__':
    show()
