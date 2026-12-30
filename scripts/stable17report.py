"""Regenerate the v1.7 summary from the committed single-process results."""
import json
from pathlib import Path
from statistics import mean, median

def load(basename):
    path = Path(__file__).resolve().parents[1] / "research" / "solver" / (basename + ".ndjson")
    return [json.loads(line) for line in path.read_text().splitlines()]

main = load("stable17")
extra = load("unseen17")
games = {r["name"]:r for r in main if r["mode"] == "fixed"}
for label, panel in [("main",main), ("earlier six",extra[:12]), ("new six",extra[12:]),
                     ("all",main+extra)]:
    for limit in ["fixed","timed"]:
        rows = [r for r in panel if r.get("mode",r.get("trial"))==limit]
        edges=[r["replay"]["edge"] for r in rows]
        def better(k, sign):
            return sum(sign*(r.get("riffle", r.get("stable"))[k]-r["peer"][k])>0 for r in rows)
        print(label,limit,len(rows),"positive",sum(e>0 for e in edges),"mean",round(mean(edges),6),
              "minimum",round(min(edges),6),"better gap",better("exploitability",-1),
              "more iterations",better("iterations",1))
        if label=="main" and limit=="timed":
            for k in ["stable","peer"]:
                print("max overrun in ms", k,round(max(r[k]["clock"]-r["budget"] for r in rows),2))

for name in ["stable17short","stable17modes","compiled17"]:
    data=load(name)
    field, first, controls = ("id","D","ABC") if name=="compiled17" else (
        "version","stable",["peer"] if name=="stable17short" else ["compact","full"])
    for other in controls:
        ratios = []
        fields = ["clock","total","cpuMs"] if field=="id" else ["clock","training","setup"]
        for game in sorted({row["name"] for row in data}):
            group=[r for r in data if r["name"]==game]
            def med(f,v): return median(r[f] for r in group if r[field]==v)
            ratios.append([med(f,first)/med(f,other) for f in fields])
            print(name, game, first,other,*[round(r,4) for r in ratios[-1]])
        for f, rr in zip(fields,zip(*ratios)):
            print("summary",name, first,other,f,round(median(rr),5),"faster",sum(r<1 for r in rr))
for r in load("precision17"):
    if r["iterations"]==256:
        print("256",r["version"],r["exploitability"])
    else:
        print(r["board"],r["version"],"minus default gap",
              r["exploitability"]-games[r["name"]]["stable"]["exploitability"])
