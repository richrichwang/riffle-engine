"""Check the two published fixtures and independently scored teaching games."""
import json
import argparse
from pathlib import Path
from math import isclose

here = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--wizard', type=Path, default=here / 'wizard.json')
parser.add_argument('--pio', type=Path, default=here / 'pio.json')
args = parser.parse_args()
a,b = map(json.loads,(here/'flops.ndjson').read_text().splitlines())
expected = [
    (a, 'Qs 8d 7s',60,60,[498,322],0.0344748743619,31.6099820931),
    (b, 'Qs Jh 2h',180,220,[273,416],0.103561821538,105.120677064)
]
for r,board,pot,steps,hands,gap,value in expected:
    assert r['board']==board and r['pot']==pot and r['hands']==hands
    assert r['iterations']==steps and r['threads']==9 and r['storage']=='compact'
    assert 0<r['setup']<r['clock']<=r['elapsed']
    assert isclose(sum(r['ev']),pot,abs_tol=1e-6)
    assert isclose((pot-sum(r['floorEV']))/2,r['exploitability'],abs_tol=1e-7)
    assert isclose(r['exploitability'],gap,abs_tol=1e-7)
    assert isclose(r['ev'][0],value,abs_tol=1e-7)
    print(board,steps,'steps,',round(gap,8),'chip gap,',round(r['elapsed']/1000,3),'seconds')
assert isclose(b['openingBet'],0.5529356434988689,abs_tol=1e-9)
assert b['floorEV'][0] < 105.11 < 105.115 < 180-b['floorEV'][1]
root = json.loads((here/'root.json').read_text())
assert root['player']==0 and root['actions']==['check','bet 94']
assert len({row[0] for row in root['rows']})==len(root['rows'])==273
for hand,check,bet in root['rows']:
    assert 0<=check<=1 and 0<=bet<=1 and isclose(check+bet,1.,abs_tol=1e-8)
    if hand=='QhQd':assert isclose(bet,0.83673,abs_tol=0.00001)
for label,n in [('deuces2m',2_000_000),('deuces20m',20_000_000)]:
    r=json.loads((here/(label+'.json')).read_text())
    assert r['stats']['rows']==96 and r['stats']['deals']==n and r['stats']['saturatedVisits']==0
    assert r['teaching']['gap']==0 and isclose(r['teaching']['ipEV'],123900/1830)
    for z in [r['teaching'],r['sampled']]:
        assert z['count']==1830 and z['ipFloor']<=z['ipEV']<=z['ipCeiling']
        assert isclose((z['ipCeiling']-z['ipFloor'])/2,z['gap'],abs_tol=1e-10)
        assert z['ipFloor']<=r['teaching']['ipEV']<=z['ipCeiling']
    print(label, r['sampled'])

def check_wizard(record):
    """Independently price the betting player's choices, in chips, with no hand evaluator."""
    name, game = record['name'], record['game']
    bet, ref = record['riffle'], record['analytical']
    menu = record['amounts']
    traps = name == 'traps'
    p = 5 / 11 if name == 'quiz' else .5
    t = .1 if traps else 0
    pot = 100 if traps else 10
    assert game['board'] == '2s 2h 2d 3c 3s' and game['pot'] == pot
    assert menu == (list(range(1,201)) if traps else [7] if name == 'quiz' else [10])
    assert record['deals'] == (144 if traps else 66 if name == 'quiz' else 72)
    assert record['bettor'] == int(traps)
    values, bluffs = bet['valueBets'], bet['bluffBets']
    assert len(menu) == len(values) == len(bluffs)
    assert min(values + bluffs) >= 0 and max(sum(values), sum(bluffs)) <= 1 + 1e-10

    # The pot here is net of future costs. All hands at a given rank have
    # identical blockers against the other seat's disjoint private ranks.
    hold = p * pot * (1 - t) * (1 - sum(values))
    versus = floor = hold
    action_ev = []
    for b, v, w in zip(menu, values, bluffs):
        md = pot / (pot + b)
        # Against the teaching defense, every pure bluff has zero value.
        gain = (1 - md) * pot + (md - t) * (pot + b) - t * b
        action_ev.append(gain * p)
        versus += p * v * gain
        # Against a best response, the trap calls. Each bluff catcher selects
        # one action after combining all value and bluff hands at this size.
        value_mass, bluff_mass = p * v, (1 - p) * w
        lose_call = -b * (value_mass + bluff_mass)
        fold = pot * (value_mass + bluff_mass)
        call = (pot + b) * value_mass - b * bluff_mass
        floor += t * lose_call + (1 - t) * min(fold, call)
    i = action_ev.index(max(action_ev))
    b = menu[i]
    assert ref['bet'] == b and ref['gap'] < 1e-10
    assert isclose(max(action_ev), ref['ev'], abs_tol=1e-9)
    assert isclose(ref['price'], b / (pot + 2*b))
    assert isclose(ref['call'], (pot / (pot + b) - t) / (1-t))
    assert isclose(ref['bluff'], p * b / ((1-p) * (pot+b)))
    assert isclose(versus, bet['evVersusReference'][int(traps)], abs_tol=1e-9)
    # Only the trap game forces a check before the bettor acts.
    if traps:
        assert isclose(floor, bet['floor'], abs_tol=1e-8)
    assert bet['floor'] - 1e-9 <= ref['ev'] <= bet['ceiling'] + 1e-9
    assert isclose(bet['ceiling'] - bet['floor'], 2 * bet['gap'], abs_tol=1e-9)
    assert isclose((sum(bet['evVersusReference']) - pot) / 2, bet['seatAverageEdge'], abs_tol=1e-10)
    assert isclose(sum(b*v for b,v in zip(menu,values)) / sum(values), bet['meanBet'])
    assert bet['modalBet'] == menu[values.index(max(values))]
    assert abs(bet['bluffFraction'] - ref['price']) < 1e-5
    assert abs(bet['callCatcher'] - ref['call']) < 1e-4
    assert abs(bet['meanBet'] - b) < .5
    assert bet['gap'] < (.002 if traps else 1e-6)
    print(name, game['iterations'], 'steps, mean value bet', round(bet['meanBet'], 6),
          'EV', round(bet['ev'], 8), 'chip gap', round(bet['gap'], 9))

wizard = json.loads(args.wizard.read_text())
assert [(r['name'], r['game']['iterations']) for r in wizard] == [
    ('even', 25000), ('quiz', 25000), ('traps', 25000), ('traps', 100000)]
for row in wizard:
    check_wizard(row)

pio = json.loads(args.pio.read_text())
assert pio['runouts'] == 45 * 44 and len(pio['results']) == 8
assert pio['line'] == ['bet 50', 'raise to 150', 'fold'] and pio['ev'] == [-50, 150]
for rank, expected, hands in [('A', 123956613, [242, 389]), ('2', 190261566, [302, 455])]:
    results = [r for r in pio['results'] if r['flop'].startswith(rank)]
    assert {r['flop'] for r in results} == {
        ' '.join(rank + s for s in suits) for suits in ['cdh','cds','chs','dhs']}
    for r in results:
        assert r['matchups'] == expected and r['hands'] == hands
        assert isclose(r['mass'] * pio['runouts'], expected, rel_tol=1e-12)
    print(rank * 3, 'all four suit choices,', expected, 'weighted matchups each')
