#!/usr/bin/env python3
"""Write random (far from equilibrium) full and book files for existing game dirs.
  python3 randbooks.py <out root> <src dir> [<src dir> ...]"""
import json, random, sys, shutil
from pathlib import Path
out=Path(sys.argv[1]); random.seed(12345)
for src in map(Path, sys.argv[2:]):
    for variant in range(2):
        d=out/(src.name+"-rand%d"%variant); d.mkdir(parents=True, exist_ok=True)
        shutil.copy(src/"game.json", d/"game.json")
        for p in (0,1):
            full=json.loads((src/("full%d.json"%p)).read_text())
            hands=[r["hands"][0] for r in full["rules"]]
            dec=full["decisions"]
            def row(n):
                v=[random.random()**3 for _ in range(n)]
                if random.random()<0.3: v[random.randrange(n)]=0.0
                s=sum(v); v=[x/s for x in v]
                return v if abs(sum(v)-1)<=1e-15 else row(n)
            full["rules"]=[{"hands":[h],"rows":[row(len(x["actions"])) for x in dec]} for h in hands]
            (d/("full%d.json"%p)).write_text(json.dumps(full,separators=(",",":")))
            book=dict(full); den=[7,0,1000][(variant+p)%3] if variant else [1,10][p]
            book["denominator"]=den
            random.shuffle(hands); k=random.randint(1,max(1,len(hands)//5)); rules=[]
            for i in range(k):
                hs=hands[i::k]
                if not hs: continue
                rows=[]
                for x in dec:
                    n=len(x["actions"])
                    if den:
                        cuts=sorted(random.randint(0,den) for _ in range(n-1)); cuts=[0]+cuts+[den]
                        rows.append([cuts[j+1]-cuts[j] for j in range(n)])
                    else: rows.append(row(n))
                rules.append({"hands":hs,"rows":rows})
            book["rules"]=rules
            (d/("book%d.json"%p)).write_text(json.dumps(book,separators=(",",":")))
        print(d)
