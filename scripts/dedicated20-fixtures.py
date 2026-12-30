"""Second prospective profile, generated independently after choosing spin count."""
import json
from random import Random

SEED = 2026122997
weights = [
    ("88+,A8s+,A5s:0.25,K9s+,QTs+,JTs,T9s,98s,AJo+,KQo:0.75",
     "44+,ATs+,A5s:0.5,KTs+,Q9s+,J9s+,T8s+,98s,87s,76s,AQo+,KQo:0.5,KK+:0.25"),
    ("55+,ATs+,A5s,A4s:0.25,KTs+,QTs+,J9s+,T9s,98s,87s,AJo+,KQo:0.25",
     "66+,A9s+,A5s:0.75,K9s+,QTs+,JTs,T9s,98s,87s,76s,65s,AQo+,KQo:0.75,AA:0.5"),
    ("77+,A9s+,A5s:0.5,KTs+,QTs+,JTs,T9s,98s,87s,AJo+,KJo:0.25,KQo:0.5",
     "33+,AJs+,A5s:0.25,KTs+,Q9s+,JTs,T9s,98s,87s,76s,65s,AJo+,QQ+:0.5")
]


def generate():
    rng = Random(SEED)
    for i,texture in enumerate(('aab','abc','aba','abca','abbb','aabb')):
        while True:
            suits = rng.sample('cdhs',4)
            ranks = rng.sample('23456789TJQKA',len(texture))
            if i == 1 or i == 5:
                ranks[-1] = ranks[0]
            cards = [r+suits[ord(s)-97] for r,s in zip(ranks,texture)]
            if not {'2c','3c'}.intersection(cards):
                break
        oop,ip = weights[i%3]
        if i>=3:
            ip,oop = oop,ip
        p = [84,108,132,156,144,116][i]
        cap = 5*p+rng.randrange(1,p)
        a,b = p//3, 5*p//6
        x,y = 2*p//5, 4*p//5
        if i < 3:
            lines = [
                [a,3*a,3*a,3*a+p,3*a+p,cap],
                [b,b,b,b+p,b+p,b+p,cap],
                [0,x,x,x+p,x+p,x+2*p],
                [0,y,2*y,2*y,2*y,cap],
                [0,0,p//2,3*p//2,3*p//2,cap],
                [0,0,0,2*p//3,2*p//3,p],
            ]
            lines.append([[0,x,3*x,cap], [0,0,p,3*p], [a,a,a,2*a,5*a]][i])
        else:
            lines = []
            for h in [[0,0],[a,a],[a,4*a,4*a],[b,b],[0,x,x],[0,y,y],[0,y,3*y,3*y]]:
                z = h[-1]
                q = p+2*z
                lo,hi = z+q//4, min(cap,z+3*q//4)
                lines.extend([h+[lo,min(cap,lo+q//2)], h+[z,hi]])
                if i==4 or h[0]==0:
                    lines.append(h+[z,lo,min(cap,z+q)])
                if i==3 or h[0]!=0:
                    lines.append(h+[hi])
            if i==5:
                lines.extend([[0,x,3*x,cap],[b,3*b,3*b,3*b,cap]])
        yield dict(id=f'd{i+1}',board=' '.join(cards),pot=p,stack=cap,oop=oop,ip=ip,
                   lines=lines,iterations=32 if i<3 else 48,budgetMs=3000 if i<3 else 1000)


if __name__ == '__main__':
    print(json.dumps(list(generate()),indent=2))
