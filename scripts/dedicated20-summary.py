"""Check the archived dedicated-core profile games, scores and aggregates."""
import json
from statistics import median
from pathlib import Path
import runpy
import dedicated20 as d
import blind20 as b

generator = runpy.run_path(str(Path(__file__).with_name('dedicated20-fixtures.py')))
games = d.check_games()
assert games == list(generator['generate']())
folder = d.FIXTURES.parent
rows = [json.loads(x) for x in (folder/'dedicated20.ndjson').read_text().splitlines()]
audit = [json.loads(x) for x in (folder/'dedicated20-audit.ndjson').read_text().splitlines()]
baseline = json.loads((folder/'blind20.ndjson').read_text().splitlines()[0])
assert len(rows)==36 and len(audit)==len(games)==6
engines = ['riffle','open']
cpus = next(r['cpus'] for r in rows if r['threads']==4)
assert len(set(cpus)) == 4 and cpus == sorted(cpus)
for g,a in zip(games,audit):
    assert a['id']==g['id'] and a['decisions']==b.tree(g)[-1]
    assert a['menus']==sum(a['decisions']) and a['maxAbsDelta'] < .002
    for n in [1,4]:
        for mode in ['fixed','timed']:
            tests = [r for r in rows if r['mode']==mode and r['threads']==n and r['id']==g['id']]
            assert [r['trial'] for r in tests] == ([1,2] if mode=='fixed' else [1])
            for r in tests:
                assert r['executableSha256'] == baseline['executableSha256']
                assert r['cpus']==cpus[:n] and r['cpu']==baseline['cpu']
                assert r['openSolverCommit']==b.open19.UPSTREAM and r['GOMP_SPINCOUNT']==d.COUNT
                assert r['budgetMs']==(g['budgetMs'] if mode=='timed' else 0)
                assert r['riffle']['hands']==a['hands'] and r['riffle']['decisions']==a['decisions']
                assert sorted(r['order'])==sorted(engines)
                for e in engines:
                    b.check(g,r[e],mode)
                    if r['trial']==2:
                        assert r['order']==tests[0]['order'][::-1]
                        for key in ['ev','floorEV','exploitability']:
                            assert r[e][key]==tests[0][e][key]


def pair(g,n,field,mode='fixed'):
    tests = [r for r in rows if r['mode']==mode and r['threads']==n and r['id']==g['id']]
    def read(r,e):
        return r[e]['clock']-r[e]['setup'] if field=='training' else r[e][field]
    return [median(read(r,e) for r in tests) for e in engines]


def show(values,fmt='.1f',div=1):
    return ' / '.join(format(v/div,fmt) for v in values)


def scaling(g,field):
    return [a/z for a,z in zip(pair(g,1,field),pair(g,4,field))]


def wins(pairs):
    return sum(x<y for x,y in pairs)


print(f"""# Fresh trees with longer OpenMP spin waiting

We selected `GOMP_SPINCOUNT={d.COUNT}` after the [exploratory control](spin20.md)
and fixed it before running either solver on these games. We sent this setting to
both engines. Only Riffle links GNU OpenMP. A longer spin can keep workers
busy on otherwise idle cores and compete with other tasks on shared CPUs.
This is a separate comparison from the [default profile](blind20.md).
It measures performance under one setting. It cannot isolate the effect of
changing the spin count on these boards.

The [generator](../../scripts/dedicated20-fixtures.py) uses seed {generator['SEED']}.
The [games](dedicated20-games.json) use six new boards, weighted ranges,
unequal action menus, multiple bet sizes and raises. The action lines and
boards were checked against prior fixtures. The SHA-256 recorded before the
first solve was `{d.DIGEST}`. Both executables matched the earlier study.

[Raw pairs](dedicated20.ndjson) · [Preflight checks](dedicated20-audit.ndjson) ·
[Runner](../../scripts/dedicated20.py) · [Report script](../../scripts/dedicated20-summary.py)

## Riffle wins out of six against weston/OpenSolver

| Measure | One thread | Four threads |
|---|---:|---:|""")
for label,field,mode in [
        ('Lower fixed gap','exploitability','fixed'),('Lower timed gap','exploitability','timed'),
        ('Faster at fixed steps','clock','fixed'),('More steps on the same budget','iterations','timed'),
        ('Lower fixed peak RSS','peakKiB','fixed'),('Lower timed peak RSS','peakKiB','timed')]:
    sign = -1 if field=='iterations' else 1
    counts = [wins([pair(g,n,field,mode)[::sign] for g in games]) for n in [1,4]]
    print(f'| {label} | {counts[0]} | {counts[1]} |')

print("""
## One-to-four-thread scaling

Cells show Riffle / weston/OpenSolver. Fixed-work clocks and peak RSS use
the mean of two measurements per game, engine and thread count. Both fixed
passes produced identical scores. Each speedup divides the one-thread mean
by the four-thread mean. Training time subtracts each solve's setup time
before averaging.

| Board | Hands OOP × IP | Setup plus training | Training alone | One-thread peak MiB | Four-thread peak MiB |
|---|---:|---:|---:|---:|---:|""")
for g,a in zip(games,audit):
    print(f"| {g['board']} | {a['hands'][0]} × {a['hands'][1]} | {show(scaling(g,'clock'),'.2f')} | "
          f"{show(scaling(g,'training'),'.2f')} | {show(pair(g,1,'peakKiB'),div=1024)} | "
          f"{show(pair(g,4,'peakKiB'),div=1024)} |")
print()
for label,field in [('Including setup','clock'),('Training alone','training')]:
    ratios = [scaling(g,field) for g in games]
    r,o = map(median,zip(*ratios))
    print(f"- {label}, median speedups were {r:.2f}× / {o:.2f}×. "
          f"Riffle scaled more on {sum(a>b for a,b in ratios)}/6 games.")
rss = [x/y for x,y in (pair(g,4,'peakKiB') for g in games)]
print(f"- The median four-thread fixed peak RSS ratio was {median(rss):.3f}×, Riffle divided by OpenSolver.")
for n in [1,4]:
    print(f"""
## {'One thread' if n==1 else 'Four threads'}

| Board | Fixed steps | Fixed gap | Fixed ms | Target ms | Completed steps | Timed gap | Actual ms |
|---|---:|---:|---:|---:|---:|---:|---:|""")
    for g in games:
        print(f"| {g['board']} | {g['iterations']} | {show(pair(g,n,'exploitability'),'.6f')} | "
              f"{show(pair(g,n,'clock'))} | {g['budgetMs']} | {show(pair(g,n,'iterations','timed'),'.0f')} | "
              f"{show(pair(g,n,'exploitability','timed'),'.6f')} | {show(pair(g,n,'clock','timed'))} |")

print(f"""
## Controls and limits

- We compared {sum(a['menus'] for a in audit)} decision menus on representative
  runouts, weighted hand ranges, uniform-policy EVs and both best-response
  floors before testing. The largest EV or floor difference was
  {max(a['maxAbsDelta'] for a in audit):.7f} chip. Each engine measures its own
  exploitability in chips per hand. Lower is better. The policies did not
  play against each other.
- Each fixed pair ran twice, reversing engine order for the second pass.
  Each timed pair ran once. The processes shared affinity settings on an
  {baseline['cpu']}, CPU {cpus[0]} or CPUs {', '.join(map(str,cpus))}.
  Pinning does not reserve the physical cores. Host load and short turn
  runtimes can distort speedup estimates.
- Both clocks include setup, finish complete iterations and exclude startup,
  scoring and strategy export. Actual clocks can exceed the requested budgets.
  Native peak RSS includes scoring and excludes parent processes.
  The [original protocol](blind20.md) details the clocks and memory probes.

## Reproduce

Use the [original build instructions](blind20.md#reproduce) through the
OpenSolver build, then run the following from the repository root. Adjust
the CPU mask to fit the host. The report script checks the archived data.

```sh
python3 scripts/dedicated20-fixtures.py | sha256sum
taskset -c 4-7 python3 scripts/dedicated20.py "$work/solve" "$work/precise" "$work/fresh"
python3 scripts/dedicated20-summary.py
```""")
