"""Recompute matched EV, exploitability, timing and process RSS from the release archives."""
import json
from pathlib import Path
from statistics import mean, median

def load(name):
    path = Path(__file__).resolve().parents[1] / 'research' / 'solver' / (name + '.ndjson')
    return [json.loads(x) for x in path.read_text().splitlines()]

def ours(x):
    return x.get('stable', x.get('riffle'))

def trial(x):
    return x.get('mode', x.get('trial'))

def paired(data, name):
    fixed = [r for r in data if trial(r) == 'fixed']
    timed = [r for r in data if trial(r) == 'timed']
    assert len(fixed) == len(timed)
    print('###', name)
    print()
    print('| Board | Steps | Fixed gap | Edge | Budget, s | Actual, s | Timed steps | Timed gap | Edge |')
    print('|---|---:|---:|---:|---:|---:|---:|---:|---:|')
    for x in fixed:
        board = x['config']['board']
        y = next(r for r in timed if r['config']['board'] == board)
        assert x['config'] == y['config']
        f, t = ours(x), ours(y)
        assert f['iterations'] == x['peer']['iterations']
        budget = y.get('budget', y.get('budgetMs'))
        print(f"| {board} | {f['iterations']} | {f['exploitability']:.3f} / {x['peer']['exploitability']:.3f} | {x['replay']['edge']:+.4f} | {budget/1000:g} | {t['clock']/1000:.3f} / {y['peer']['clock']/1000:.3f} | {t['iterations']} / {y['peer']['iterations']} | {t['exploitability']:.3f} / {y['peer']['exploitability']:.3f} | {y['replay']['edge']:+.4f} |")
    print()

def summary(data, label):
    for mode in ['fixed', 'timed']:
        rows = [x for x in data if trial(x)==mode]
        edge = [x['replay']['edge'] for x in rows]
        delta = [ours(x)['iterations']-x['peer']['iterations'] for x in rows]
        print(label,mode,len(rows),'positive',sum(v>0 for v in edge),'mean',round(mean(edge),6),
              'min',round(min(edge),6),'lower',sum(ours(x)['exploitability']<x['peer']['exploitability'] for x in rows),
              'more updates',sum(d>0 for d in delta),'tied',delta.count(0))
        if mode == 'timed':
            print('Largest overrun ms',*[round(max((ours(x) if a else x['peer'])['clock']-x.get('budget',x.get('budgetMs')) for x in rows),2) for a in (True,False)])

def speed(file):
    data = load(file)
    fields = ['training','clock','total','cpuMs']
    for control in ('C' if file.endswith('long') else 'ABC'):
        ratios = []
        for name in sorted({x['name'] for x in data}):
            def med(v,k):
                return median(x[k] for x in data if x['name']==name and x['id']==v)
            ratios.append([med('D',k)/med(control,k) for k in fields])
            print(file,name,control,*[round(n,4) for n in ratios[-1]])
        for k,v in zip(fields,zip(*ratios)):
            print(file,'median D /',control,k,round(median(v),5),'faster',sum(z<1 for z in v))

def memory():
    records = load('memory18')
    names = sorted({x['name'] for x in records})
    for metric in ['returned','trainingBytes','held','detached']:
        def get(name,v):
            x=next(x for x in records if x['name']==name and x['version']==v)
            if metric=='trainingBytes':
                return x[metric]
            phase='held' if v=='peer' and metric=='detached' else metric
            return x['phases'][phase][0 if metric=='returned' else 1]
        for v in ('1.7.0','peer'):
            ratio=[get(n,'1.8.0')/get(n,v) for n in names]
            print(metric,v,'median',round(median(ratio),5),'lower',sum(r<1 for r in ratio))

if __name__ == '__main__':
    main = load('stable18')
    extra = load('unseen18')
    panels = [main]+[[x for x in extra if x['seed']==s] for s in [16160231,17170231,18180231]]
    for data,label in zip(panels,['Original games','Additional games from 1.6','Additional games from 1.7','New games']):
        paired(data,label)
    for data,label in zip(panels+[main+extra],['original','1.6','1.7','new','all']):
        summary(data,label)
    memory()
    speed('compiled18')
    speed('compiled18long')
