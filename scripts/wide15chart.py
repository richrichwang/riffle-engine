"""Rebuild the seat-swapped chart from solver output. Python 3, stdlib only."""
import json
from pathlib import Path

data = (Path(__file__).resolve().parents[1] / 'research/solver/wide15.ndjson').read_text()
records = [json.loads(line) for line in data.splitlines()]
games = sorted((x for x in records if x['mode'] == 'fixed'),
               key=lambda x: (len(x['config']['board']), x['replay']['policies']))
print('''<svg xmlns="http://www.w3.org/2000/svg" width="960" height="620" viewBox="0 0 960 620" role="img" aria-labelledby="title desc">
<title id="title">Riffle 1.5 expected chip edge against poker-flopsolve</title>
<desc id="desc">Riffle has positive edge on all ten games at fixed iterations. It loses 0.008 chips on one of ten at fixed time.</desc>
<rect width="960" height="620" rx="16" fill="#101f2e"/>
<g font-family="system-ui,sans-serif" fill="#f9faff">
<text x="32" y="44" font-size="25" font-weight="700">Riffle 1.5 against poker-flopsolve</text>
<text x="32" y="75" font-size="16" fill="#cadeed">Expected chips per 256-chip pot, averaged across seats. Positive values favor Riffle.</text>''')
for x, label in [(32,'Board'),(175,'Decisions'),(310,'Equal iterations'),(635,'Equal time')]:
    print(f'<text x="{x}" y="117" font-size="16" font-weight="600">{label}</text>')
for col in (310,635):
    for i in (0,1,2):
        x=col+92*i
        print(f'<path d="M{x} 148v404" stroke="#3c5162"/>')
        print(f'<text x="{x}" y="142" font-size="13" fill="#abc4d3" text-anchor="middle">{i}</text>')
for n,fixed in enumerate(games):
    clock=next(x for x in records if x['mode']=='timed' and x['name']==fixed['name'])
    y=170+39*n+14*(n>=5)
    if n==5:
        print('<path d="M32 352H922" stroke="#3c5162"/>')
    print(f'<text x="32" y="{y+5}" font-family="monospace" font-size="16">{fixed["config"]["board"]}</text>')
    print(f'<text x="252" y="{y+5}" fill="#c4d7e6" text-anchor="end" font-size="15">{fixed["replay"]["policies"]:,}</text>')
    for x,rec,color in [(310,fixed,'#72d9c3'),(635,clock,'#95bfff')]:
        v=rec['replay']['edge']
        dx=92*v
        if v<0:
            color='#ff9875'
        print(f'<rect x="{x+min(0,dx):.3f}" y="{y-6}" width="{abs(dx):.3f}" height="12" rx="2" fill="{color}"/>')
        print(f'<circle cx="{x+dx:.3f}" cy="{y}" r="4" fill="{color}"/>')
        print(f'<text x="{x+max(0,dx)+10:.1f}" y="{y+5}" fill="{color}" font-family="monospace" font-size="15">{v:+.3f}</text>')
print('''<text x="32" y="589" font-size="15" fill="#cadeed">32 flop or 56 turn iterations. One timed trial per game at 20, 30 or 45 seconds. Both solvers used one worker.</text>
</g></svg>''')
