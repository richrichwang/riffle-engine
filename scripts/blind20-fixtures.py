"""Fixed-seed unseen six-game panel. No calls to either engine."""
from random import Random
import json

rng = Random(2026122920)
pairs = [
    ("66+,ATs+,A5s:0.5,A4s:0.25,K9s+,QTs+,JTs,T9s,98s,AJo+,KQo:0.5",
     "44+,A9s+,A5s,A4s,KTs+,Q9s+,J9s+,T9s,98s,87s,76s,AQo+,KQo:0.5,AA:0.25,AKo:0.25"),
    ("77+,A8s+,A3s:0.25,A5s,KTs+,QTs+,J9s+,T8s+,98s,87s,AJo+,KQo,KJo:0.25",
     "33+,ATs+,A5s,K9s+,Q9s+,JTs,T9s,98s,87s,76s,65s,AJo+,KK+:0.25"),
    ("55+,A9s+,A5s,KTs+,QTs+,JTs,T9s,98s,87s,76s,AJo+,KQo:0.5",
     "66+,A6s+,A4s,K9s+,Q9s+,J9s+,T9s,98s,87s,65s,AJo+,KQo:0.5,QQ+:0.25,AKs:0.5")
]
textures = ['abc', 'aba', 'aaa', 'aabc', 'abab', 'abcd']

def game(i):
    while True:
        suits = rng.sample('shdc', 4)
        ranks = rng.sample('23456789TJQKA', len(textures[i]))
        if i == 3:
            ranks[3] = ranks[0]
        board = [r + suits[ord(c)-97] for r,c in zip(ranks,textures[i])]
        if set(board).isdisjoint({'2c', '3c'}):
            break
    oop, ip = pairs[i % 3]
    if i >= 3:
        oop, ip = ip, oop
    pot = [96, 128, 72, 160, 120, 104][i]
    stack = [440, 636, 264, 880, 528, 672][i]
    # Names describe the starting street only. Lines are cumulative per seat.
    a,b = rng.choice([pot//4,pot//3]),rng.choice([2*pot//3,3*pot//4,pot])
    x = pot//2
    r = a*3
    s = x*3
    if i < 3:
        lines = [
            [0,0,0,pot//2,pot//2,2*pot],
            [0,0,pot//3,pot,pot,stack],
            [a,a,a+pot,a+pot,stack],
            [a,r,r,r,stack],
            [b,b,b,3*b,3*b,stack],
            [0,x,x,x+pot,x+pot,x+pot,stack],
            [0,x,s,s,stack]
        ]
        if i == 0:
            lines.append([0,0,0,pot,3*pot])
        if i == 1:
            lines.extend([[a,a,a,2*a,4*a], [0,pot,pot,2*pot,2*pot,4*pot]])
        if i == 2:
            lines.append([b,stack])
    else:
        lines = []
        for h in [[0,0],[a,a],[a,r,r],[b,b],[0,x,x],[0,x,s,s],[0,b,b]]:
            prev = h[-1]
            small = prev + (pot + 2*prev)//3
            big = min(stack,prev+pot+2*prev)
            lines.extend([h+[small,min(stack,prev+3*(small-prev))],h+[prev,big]])
            if i != 4 or h[0] == 0:
                lines.append(h+[big])
            if i > 3:
                lines.append(h+[prev,small,min(stack,prev+2*(small-prev)),stack])
        if i == 3:
            lines.extend([[0,0,0,pot//4,pot,stack], [0,x,stack]])
        if i == 5:
            lines.extend([[0,0,pot//2,pot,2*pot,stack], [b,3*b,3*b,stack]])
    return dict(id="h"+str(i+1), board=" ".join(board), pot=pot, stack=stack,
                oop=oop, ip=ip, lines=lines, iterations=32 if i<3 else 48,
                budgetMs=3000 if i<3 else 1000)

if __name__ == "__main__":
    print(json.dumps([game(i) for i in range(6)], indent=2))
