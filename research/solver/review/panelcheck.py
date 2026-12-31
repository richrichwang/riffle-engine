#!/usr/bin/env python3
"""Structural checks only on a river panel file. Nothing is solved or scored.
  python3 panelcheck.py <panel.json> <riverPanel-old.json> <oldruns.txt> [other panel to exclude]
"""
import itertools, json, re, sys, collections
RANKS="23456789TJQKA"; SUITS="shdc"
cid=lambda n: RANKS.index(n[0])*4+SUITS.index(n[1])
def canon(cards):
    best=None
    for perm in itertools.permutations(range(4)):
        key=tuple(sorted((c>>2)*4+perm[c&3] for c in cards))
        if best is None or key<best: best=key
    return best
def category(cards):
    ranks=[c>>2 for c in cards]
    if len(set(ranks))<5: return "paired"
    suits=collections.Counter(c&3 for c in cards)
    if max(suits.values())>=3: return "flush"
    rs=set(r+1 for r in ranks)          # 1..13, ace=13
    if 13 in rs: rs.add(0)
    for low in range(0,10):
        if sum((low+k) in rs for k in range(5))>=3: return "connected"
    return "other"
panel=json.load(open(sys.argv[1]))
old=json.load(open(sys.argv[2]))
oldset=set(tuple(int(x) for x in b.split(",")) for b in old["boards"])
# canonical form in the old file may use a different convention: recanonicalise.
oldset={canon(list(b)) for b in oldset}
runs=open(sys.argv[3]).read().splitlines()
mine=set(); long_runs=0
for line in runs:
    cards=[cid(x) for x in re.findall(r"[2-9TJQKA][shdc]", line)]
    if len(cards)==5 and len(set(cards))==5: mine.add(canon(cards))
    elif len(cards)>5:
        long_runs+=1
        # every window of five distinct cards, generously
        for i in range(0,len(cards)-4):
            w=cards[i:i+5]
            if len(set(w))==5: mine.add(canon(w))
other=set()
if len(sys.argv)>4:
    other={canon([cid(x) for x in g["board"].split()]) for g in json.load(open(sys.argv[4]))["games"]}
games=panel["games"]
seen={}; problems=[]
tab=collections.defaultdict(collections.Counter)
order=[]
sprs=collections.defaultdict(list)
for g in games:
    cards=[cid(x) for x in g["board"].split()]
    assert len(cards)==5 and len(set(cards))==5
    cat=category(cards)
    if cat!=g["category"]: problems.append((g["id"],"category",cat))
    k=canon(cards)
    if k in seen: problems.append((g["id"],"suit-duplicate of",seen[k]))
    seen[k]=g["id"]
    if k in oldset: problems.append((g["id"],"in recorded old list"))
    if k in mine: problems.append((g["id"],"in my scan of old tree"))
    if k in other: problems.append((g["id"],"in other panel"))
    order.append(cat)
    d=g["design"]
    tab["cat x width"][(cat,"/".join(d["width"]))]+=1
    tab["cat x depth"][(cat,d["depth"])]+=1
    tab["cat x menu"][(cat,d["menu"])]+=1
    tab["depth x menu"][(d["depth"],d["menu"])]+=1
    tab["maxRaises x depth"][(g["maxRaises"],d["depth"])]+=1
    tab["shape"][d["shape"][0]]+=1; tab["shape"][d["shape"][1]]+=1
    tab["pot"][g["pot"]]+=1
    sprs[d["depth"]].append(g["stack"]/g["pot"])
    for side in ("oop","ip"):
        txt=g[side]
        if ":" not in txt: problems.append((g["id"],side,"no unequal weights"))
        if not re.search(r"[2-9TJQKA][shdc][2-9TJQKA][shdc]",txt): problems.append((g["id"],side,"no suit-specific combos"))
rangetexts=collections.Counter(g["oop"] for g in games)+collections.Counter(g["ip"] for g in games)
print(json.dumps({
 "name":panel["name"],"games":len(games),
 "categoryCounts":collections.Counter(order),
 "categoriesInBlocks": order==sorted(order,key=["paired","flush","connected","other"].index),
 "distinctCanonicalBoards":len(seen),
 "oldListSize":len(oldset),"myOldScanBoards":len(mine),"myScanBoardsMissingFromOldList":len(mine-oldset),"longRuns":long_runs,
 "repeatedRangeTexts":sum(1 for v in rangetexts.values() if v>1),
 "sprRange":{k:(min(v),max(v)) for k,v in sprs.items()},
 "problems":problems,
 **{k:{str(a):b for a,b in sorted(v.items(),key=str)} for k,v in tab.items()},
},indent=1,default=str))
