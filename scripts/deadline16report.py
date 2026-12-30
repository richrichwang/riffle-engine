"""Report every request in the alternating 50 ms comparison, including stalls."""
import json
from collections import Counter
from math import ceil
from pathlib import Path
from statistics import mean, median
from sys import argv

ROOT = Path(__file__).resolve().parents[1] / 'research' / 'solver'


def quantile(xs, p):
    return sorted(xs)[ceil(len(xs) * p) - 1]


def summarize(label, calls, instant=False):
    times = [s['readMs' if instant else 'elapsed'] for s in calls]
    gaps = [s['priorGap' if instant else 'gap'] for s in calls]
    steps = [s['priorSteps' if instant else 'iterations'] for s in calls]
    print(label, 'n', len(calls), 'over 50', sum(t > 50 for t in times),
          'median, p95, p99, max', *(round(t, 4) for t in
          (median(times), quantile(times, .95), quantile(times, .99), max(times))),
          'gap (bp)', round(100 * mean(gaps), 4), 'median steps', median(steps),
          '' if instant else dict(Counter(x['source'] for x in calls)))
    if not instant:
        print('  >50 ms', [(x['source'], round(x['elapsed'], 3)) for x in calls if x['elapsed'] > 50])


def report(rows):
    for arm in ['preview', 'release']:
        trials = [row[arm] for row in rows]
        calls = [s for trial in trials for s in trial['calls']]
        print('prep median', round(median(t['setupMs'] for t in trials), 3))
        summarize(arm, calls)
        if arm == 'release':
            summarize('best', calls, True)


panels = {}
for line in Path(argv[1] if len(argv) > 1 else ROOT / 'deadline16.ndjson').read_text().splitlines():
    row = json.loads(line)
    if 'mode' in row:
        panel = panels[row['mode']] = []
    else:
        panel.append(row)
for name, rows in panels.items():
    print(name)
    report(rows)

print('\nImmediate service and background refresh')
groups = {}
for line in Path(argv[2] if len(argv) > 2 else ROOT / 'deadline16serve.ndjson').read_text().splitlines():
    row = json.loads(line)
    if 'mode' in row:
        panel = groups[(row['mode'], row['steps'])] = []
        fields = row['fields']
    else:
        panel.append((row['setupMs'], [dict(zip(fields, c, strict=True)) for c in row['calls']]))
for key, records in groups.items():
    print(key, 'median prep', round(median(r[0] for r in records), 4))
    calls = [c for _, scores in records for c in scores]
    durations = [c['elapsed'] for c in calls]
    print(' n', len(calls), 'median p95 p99 max ms',
          *(round(t, 4) for t in (median(durations), quantile(durations,.95),
                                   quantile(durations,.99), max(durations))),
          'over 50', sum(t > 50 for t in durations))
    print(' gaps bp (first/second/third)', *(round(100 * mean(c['priorGap']
          for c in calls[k::3]), 5) for k in range(3)))
    print(' prior policies', Counter(c['source'] for c in calls),
          'refresh outcomes', Counter(c['outcome'] for c in calls),
          'accepted', sum(c['accepted'] for c in calls),
          'receipts over 50', sum(c['refreshMs'] > 50 for c in calls))
