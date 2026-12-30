"""Regenerate the v2.0 blind report. Input rows come from blind20.py."""
from pathlib import Path
from statistics import median
import json
import importlib.util
import blind20 as study

folder = study.LEAGUE.parent
assert study.digest(study.LEAGUE) == study.DIGEST
spec = importlib.util.spec_from_file_location('generator', Path(__file__).with_name('blind20-fixtures.py'))
generator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generator)
games = json.loads(study.LEAGUE.read_text())
assert [generator.game(i) for i in range(6)] == games
ids = [x['id'] for x in games]
rows = [json.loads(x) for x in (folder / 'blind20.ndjson').read_text().splitlines()]
audits = [json.loads(x) for x in (folder / 'blind20-audit.ndjson').read_text().splitlines()]
assert len(rows) == 24 and len(audits) == 6 and [a['id'] for a in audits] == ids
assert all(r['executableSha256'] == rows[0]['executableSha256'] for r in rows)


def group(mode, threads):
    return sorted([r for r in rows if r['mode']==mode and r['threads']==threads],
                  key=lambda row:row['id'])


for workers in [1,4]:
    for limit in ['fixed','timed']:
        subset = group(limit,workers)
        assert [x['id'] for x in subset] == ids
        assert sum(x['order'][0]=='riffle' for x in subset) == 3
        for g, r, a in zip(games, subset, audits):
            assert r['riffle']['hands'] == a['hands']
            assert r['riffle']['decisions'] == a['decisions']
            assert r['cpus'] == rows[0]['cpus'] if workers==1 else len(r['cpus'])==4
            assert a['menus'] == sum(a['decisions'])
            assert a['maxAbsDelta'] < .002
            for engine in ['riffle','open']:
                study.check(g, r[engine], limit)


def gaps(row):
    return ' / '.join(f"{row[e]['exploitability']:.6f}" for e in ['riffle','open'])


def values(row, column, factor=1, fmt='.1f'):
    return ' / '.join(format(row[e][column]/factor,fmt) for e in ['riffle','open'])


def wins(subset, field, sign=1):
    return sum(sign*(r['riffle'][field]-r['open'][field])<0 for r in subset)


def ratios(subset, field):
    return [r['riffle'][field]/r['open'][field] for r in subset]


def scaling(one,four,key):
    return [a[key]['clock']/b[key]['clock'] for a,b in zip(one,four)]


print("""# Six held-out games against weston/OpenSolver

December 29, 2026

These six weighted games were generated before measuring either solver. The
[inputs](blind20-games.json) were withheld from tuning. The
[generator](../../scripts/blind20-fixtures.py) fixes seed 2026122920, three flop
textures and three turns, distinct asymmetric cumulative wager lines and raise
trees. None of the six board strings occurred in the 1.9 benchmark logs. All
six results are included. New games test sensitivity to changes in boards,
ranges and betting trees together.

The SHA-256 recorded before tuning the release was `""" + study.DIGEST + """`.

[Raw pairs](blind20.ndjson) · [Preflight checks](blind20-audit.ndjson) ·
[Runner](../../scripts/blind20.py) · [Report script](../../scripts/blind20-summary.py)

## Summary

Each result compares native Riffle with
[weston/OpenSolver](https://github.com/weston/OpenSolver/tree/""" + study.open19.UPSTREAM + """)
on the same tree. A lower exploitability gap means a better guarantee against
a best response. Gaps are in chips per hand. The compared policies were not
played directly against one another.

| Riffle wins out of six | One thread | Four threads |
|---|---:|---:|""")
for label,mode,col,sign in [
        ('Lower gap at fixed steps', 'fixed','exploitability',1),
        ('Lower gap at equal clock', 'timed','exploitability',1),
        ('Faster at fixed steps', 'fixed','clock',1),
        ('More steps at equal clock', 'timed','iterations',-1),
        ('Lower peak at fixed steps', 'fixed','peakKiB',1),
        ('Lower peak at equal clock', 'timed','peakKiB',1)]:
    counts=[wins(group(mode,k),col,sign) for k in [1,4]]
    print(f'| {label} | {counts[0]} | {counts[1]} |')

fixed1, fixed4 = [group('fixed',n) for n in (1,4)]
sr,so = [scaling(fixed1,fixed4,e) for e in ['riffle','open']]
print(f"""
## Scaling and memory

Speedup is one-thread time divided by four-thread time for the same number
of steps, including setup. Median speedup across trees was **{median(sr):.2f}×
for Riffle and {median(so):.2f}× for OpenSolver**. Riffle had the larger speedup
on {sum(x>y for x,y in zip(sr,so))} of six games. Absolute throughput is also
shown separately below. The median ratio of four-thread fixed peak RSS was
{median(ratios(fixed4,'peakKiB')):.3f}×, Riffle divided by OpenSolver.

All paired entries give Riffle first and OpenSolver second.

| Board | Hands OOP × IP | Menus | Speedup | One-thread peak MiB | Four-thread peak MiB |
|---|---:|---:|---:|---:|---:|""")
for g,a,x,y,u,v in zip(games,audits,sr,so,fixed1,fixed4):
    name = g['board']
    print(f"| {name} | {a['hands'][0]} × {a['hands'][1]} | {a['menus']} | {x:.2f}× / {y:.2f}× | "
          f"{values(u,'peakKiB',1024)} | {values(v,'peakKiB',1024)} |")

for k in [1,4]:
    print(f"""
## {['One thread','Four threads'][int(k==4)]}

| Board | Fixed steps | Fixed gap | Fixed ms | Target ms | Completed steps | Timed gap | Actual ms |
|---|---:|---:|---:|---:|---:|---:|---:|""")
    for g,f,t in zip(games,group('fixed',k),group('timed',k)):
        print(f"| {g['board']} | {g['iterations']} | {gaps(f)} | {values(f,'clock')} | "
              f"{g['budgetMs']} | {values(t,'iterations',1,'.0f')} | {gaps(t)} | {values(t,'clock')} |")

print(f"""
## Controls and limits

- The [cross-check](../../scripts/blind20.mjs) verifies all {sum(x['menus'] for x in audits)}
  action menus on a representative public sequence per game. Menus are static
  across runouts. Checks cover exact weighted root combo sets, Riffle's active
  hands on the sampled runouts, an initial uniform policy, EV and both best-response
  floors. The largest absolute difference across all EVs and floors is
  {max(x['maxAbsDelta'] for x in audits):.7f} chip. Each solver scores its own
  final strategies. Differences at the scale of numerical noise are inconclusive.
- Each program runs once from scratch per game, budget and core count. Each
  pair uses the same CPU affinity. One thread uses CPU {fixed1[0]['cpus'][0]} and
  four threads use CPUs {', '.join(map(str,fixed4[0]['cpus']))} on a shared
  {fixed1[0]['cpu']}. The harness reverses order across games, modes
  and core counts. Games run in reverse order on four threads. Individual clock
  ratios are sensitive to machine load, especially for small turns.
- The OpenSolver harness verifies the pinned sources and relinks the upstream
  objects after increasing only the six printed UPI score and time fields
  to nine decimals. It uses the upstream running time plus measured UPI setup.
  Riffle uses the native clock through training. Both include setup, stop
  after complete iterations and exclude process startup, scoring and export.
  Exact durations vary, including overshoots. Lower timed gaps and higher
  step counts answer separate questions.
- Peak RSS includes final scoring. Linux VmHWM measures the OpenSolver process
  before shutdown. Riffle reports getrusage on the native process itself.
  Parent processes are excluded. These are process peaks, including runtime
  overhead. The tests cover two specific implementations and six trees.

## Reproduce

Build the [pinned OpenSolver source](open19.md) with GCC on Linux and set
OPENSOLVER to its absolute path. Start at the Riffle repository root with
Node 24 and Python 3. Use an available set of four CPU IDs on your machine.

```sh
npm ci
work=$(mktemp -d)
node --import tsx --input-type=module -e 'import {{buildNative}} from "./research/solver/native.ts"; buildNative(process.argv[1])' "$work/solve"
python3 scripts/blind20-fixtures.py | sha256sum
python3 scripts/blind20.py build "$OPENSOLVER" "$work"
taskset -c 4 python3 scripts/blind20.py audit "$OPENSOLVER" "$work" "$work/solve" > "$work/audit.ndjson"
taskset -c 4-7 python3 scripts/blind20.py study "$OPENSOLVER" "$work" "$work/solve" > "$work/pairs.ndjson"
python3 scripts/blind20-summary.py
```

The last command checks and summarizes the archived data. The first two
benchmark commands write fresh observations to a temporary directory.""")
