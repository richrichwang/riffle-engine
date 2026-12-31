#!/usr/bin/env python3
"""Third evaluation of river playbook certificates, written from scratch.

Reads only the five files of a game directory (game.json, full0/1.json,
book0/1.json). Imports nothing from the repository. numpy only.

  python3 third.py <dir> [<dir> ...]         one JSON line per directory
  python3 third.py --selftest                brute-force check of the best response

Decoder used for every policy file ("riffle-1"): for a hand h, find the one
rule whose `hands` lists h; at decision k (position in `decisions`) play action
a with probability rows[k][a] / (denominator or 1). No fill-in for reachable
hands: a reachable hand without exactly one rule is an error. Rows are NOT
normalised. Unreachable hands (zero weight, or blocked by every weighted
opposing hand) can never be dealt; they are given a uniform row here on
purpose, so that any dependence on the other evaluators' fill-in would show.
"""
import itertools
import json
import math
import sys
from pathlib import Path

import numpy as np

RANKS = "23456789TJQKA"
SUITS = "shdc"


def card(name):
    if len(name) != 2 or name[0] not in RANKS or name[1] not in SUITS:
        raise ValueError("bad card " + repr(name))
    return (RANKS.index(name[0]), SUITS.index(name[1]))


def rank7(cards):
    """Comparable strength of the best five of seven (rank, suit) cards."""
    ranks = sorted((r for r, _ in cards), reverse=True)
    counts = {}
    for r in ranks:
        counts[r] = counts.get(r, 0) + 1

    def straight_high(rs):
        s = set(rs)
        for top in range(12, 3, -1):
            if all((top - k) in s for k in range(5)):
                return top
        if {12, 0, 1, 2, 3} <= s:
            return 3
        return None

    flush = None
    for s in range(4):
        suited = sorted((r for r, t in cards if t == s), reverse=True)
        if len(suited) >= 5:
            flush = suited
    if flush is not None:
        sh = straight_high(flush)
        if sh is not None:
            return (8, sh)
    groups = sorted(counts.items(), key=lambda kv: (-kv[1], -kv[0]))
    quads = [r for r, c in groups if c == 4]
    trips = [r for r, c in groups if c == 3]
    pairs = [r for r, c in groups if c == 2]
    if quads:
        q = quads[0]
        return (7, q, max(r for r in ranks if r != q))
    if trips and (len(trips) > 1 or pairs):
        t = trips[0]
        rest = [r for r in trips[1:]] + pairs
        return (6, t, max(rest))
    if flush is not None:
        return (5, *flush[:5])
    sh = straight_high(ranks)
    if sh is not None:
        return (4, sh)
    if trips:
        t = trips[0]
        kick = [r for r in ranks if r != t][:2]
        return (3, t, *kick)
    if len(pairs) >= 2:
        a, b = pairs[0], pairs[1]
        kick = max(r for r in ranks if r != a and r != b)
        return (2, a, b, kick)
    if pairs:
        a = pairs[0]
        kick = [r for r in ranks if r != a][:3]
        return (1, a, *kick)
    return (0, *ranks[:5])


def js_round(x):
    return math.floor(x + 0.5)


class Node:
    __slots__ = ("kind", "seat", "line", "actions", "children", "folder", "loss", "amount")


def build_tree(pot, stack, bet_sizes, raise_sizes, max_raises):
    """The betting tree implied by the menu in the game file."""
    half = pot / 2

    def fold(folder, loss):
        n = Node(); n.kind = "fold"; n.folder = folder; n.loss = loss
        return n

    def show(amount):
        n = Node(); n.kind = "showdown"; n.amount = amount
        return n

    def facing(seat, line, paid, owed, raises):
        n = Node(); n.kind = "decision"; n.seat = seat; n.line = tuple(line)
        n.actions = ["fold", "call"]
        n.children = [fold(seat, half + paid), show(half + owed)]
        if raises < max_raises and owed < stack:
            made = set()
            for size in raise_sizes:
                want = js_round(owed + size * (pot + 2 * owed))
                total = min(max(want, owed + (owed - paid)), stack)
                if total <= owed or total in made:
                    continue
                made.add(total)
                name = "raise to %s" % fmt(total)
                n.actions.append(name)
                n.children.append(facing(1 - seat, line + [name], owed, total, raises + 1))
        return n

    def opening(seat, line):
        n = Node(); n.kind = "decision"; n.seat = seat; n.line = tuple(line)
        n.actions = ["check"]
        n.children = [opening(1, line + ["check"]) if seat == 0 else show(half)]
        made = set()
        for size in bet_sizes[seat]:
            bet = min(js_round(size * pot), stack)
            if bet <= 0 or bet in made:
                continue
            made.add(bet)
            name = "bet %s" % fmt(bet)
            n.actions.append(name)
            n.children.append(facing(1 - seat, line + [name], 0, bet, 0))
        return n

    return opening(0, [])


def fmt(x):
    return str(int(x)) if float(x).is_integer() else repr(float(x))


def decisions_of(root):
    out = []

    def walk(n):
        if n.kind != "decision":
            return
        out.append(n)
        for c in n.children:
            walk(c)

    walk(root)
    return out


def check_legal(root, pot, stack):
    """No-limit legality of every action, from chip amounts in the names."""
    def walk(n, paid, owed):
        if n.kind != "decision":
            return
        for a, c in zip(n.actions, n.children):
            if a == "check":
                assert owed == 0
                walk(c, 0, 0)
            elif a.startswith("bet "):
                t = float(a[4:]); assert owed == 0 and 0 < t <= stack
                assert c.kind == "decision"; walk(c, 0, t)
            elif a == "fold":
                assert owed > 0 and c.kind == "fold" and c.loss == pot / 2 + paid and c.folder == n.seat
            elif a == "call":
                assert owed > 0 and c.kind == "showdown" and c.amount == pot / 2 + owed
            elif a.startswith("raise to "):
                t = float(a[9:])
                assert owed > 0 and owed < t <= stack and (t - owed >= owed - paid or t == stack)
                walk(c, owed, t)
            else:
                raise AssertionError("unknown action " + a)
    walk(root, 0, 0)


def load_game(path):
    g = json.loads(Path(path).read_text())
    board = [card(c) for c in g["board"]]
    assert len(set(board)) == 5
    hands = []
    for rng in g["ranges"]:
        hs = []
        for name, w in rng:
            a, b = card(name[:2]), card(name[2:])
            assert len(name) == 4 and a != b and a not in board and b not in board
            assert isinstance(w, (int, float)) and w >= 0 and math.isfinite(w)
            hs.append((name, (a, b), float(w), rank7(board + [a, b])))
        assert len({frozenset(h[1]) for h in hs}) == len(hs), "duplicate hand"
        hands.append(hs)
    n0, n1 = len(hands[0]), len(hands[1])
    C = np.zeros((n0, n1))
    S = np.zeros((n0, n1))
    for i, (_, ci, _, ri) in enumerate(hands[0]):
        for j, (_, cj, _, rj) in enumerate(hands[1]):
            if ci[0] in cj or ci[1] in cj:
                continue
            C[i, j] = 1.0
            S[i, j] = (ri > rj) - (ri < rj)
    w = [np.array([h[2] for h in hs]) for hs in hands]
    mass = float(w[0] @ C @ w[1])
    assert mass > 0
    reach = [
        (w[0] > 0) & ((C @ (w[1] > 0).astype(float)) > 0),
        (w[1] > 0) & ((C.T @ (w[0] > 0).astype(float)) > 0),
    ]
    root = build_tree(g["pot"], g["stack"], g["betSizes"], g["raiseSizes"], g["maxRaises"])
    check_legal(root, g["pot"], g["stack"])
    return dict(pot=g["pot"], stack=g["stack"], board=g["board"], hands=hands, C=C, S=S, w=w,
                mass=mass, reach=reach, root=root, decisions=decisions_of(root))


def decode(game, path, seat):
    """Minimal third-party decoder of a riffle-1 file. Returns {line: array[n, A]}."""
    raw = Path(path).read_text()
    b = json.loads(raw)
    assert b["format"] == "riffle-1" and b["seat"] == seat
    assert b["pot"] == game["pot"] and b["stack"] == game["stack"] and b["board"] == game["board"]
    den = b["denominator"]
    assert isinstance(den, int) and den >= 0
    mine = [d for d in game["decisions"] if d.seat == seat]
    listed = {tuple(d["line"]): (k, d["actions"]) for k, d in enumerate(b["decisions"])}
    assert len(listed) == len(b["decisions"]) == len(mine), "decision list differs from the tree"
    for d in mine:
        assert d.line in listed and listed[d.line][1] == d.actions, "decision %r differs" % (d.line,)
    names = [h[0] for h in game["hands"][seat]]
    index = {name: i for i, name in enumerate(names)}
    n = len(names)
    table = {d.line: np.full((n, len(d.actions)), np.nan) for d in mine}
    seen = np.zeros(n, dtype=int)
    worst_sum = 0.0
    for rule in b["rules"]:
        assert len(rule["rows"]) == len(b["decisions"])
        rows = []
        for k, row in enumerate(rule["rows"]):
            assert len(row) == len(b["decisions"][k]["actions"])
            assert all(isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0 for v in row)
            if den:
                assert all(isinstance(v, int) for v in row) and sum(row) == den
            worst_sum = max(worst_sum, abs(math.fsum(row) / (den or 1) - 1))
            rows.append(np.array(row, dtype=float) / (den or 1))
        for name in rule["hands"]:
            assert name in index, "hand %s is not in the range" % name
            i = index[name]
            seen[i] += 1
            for d in mine:
                table[d.line][i] = rows[listed[d.line][0]]
    live = game["reach"][seat]
    assert np.all(seen[live] == 1), "reachable hand missing or listed twice"
    assert np.all(seen[~live] == 0), "unreachable hand listed"
    for d in mine:
        table[d.line][~live] = 1.0 / len(d.actions)
    return dict(table=table, bytes=len(raw.encode()), rules=len(b["rules"]), den=den,
                worst_sum=worst_sum, compact=json.dumps(b, separators=(",", ":")) , raw=raw,
                single=all(len(r["hands"]) == 1 for r in b["rules"]))


def value0(game, p0, p1):
    """Seat 0's share of the pot when both policies are fixed."""
    C, S = game["C"], game["S"]

    def walk(n, r0, r1):
        if n.kind == "fold":
            return (-n.loss if n.folder == 0 else n.loss) * float(r0 @ C @ r1)
        if n.kind == "showdown":
            return n.amount * float(r0 @ S @ r1)
        t = (p0 if n.seat == 0 else p1)[n.line]
        s = 0.0
        for a, c in enumerate(n.children):
            s += walk(c, r0 * t[:, a], r1) if n.seat == 0 else walk(c, r0, r1 * t[:, a])
        return s

    return game["pot"] / 2 + walk(game["root"], game["w"][0], game["w"][1]) / game["mass"]


def floor(game, p, mine, want_reply=False):
    """Seat p's share when the other seat plays a best response to `mine`."""
    q = 1 - p
    Cq = game["C"].T if p == 0 else game["C"]          # [q hands, p hands]
    Sq = -game["S"].T if p == 0 else game["S"]         # sign from q's side
    reply = {}

    def walk(n, reach):
        if n.kind == "fold":
            return (-n.loss if n.folder == q else n.loss) * (Cq @ reach)
        if n.kind == "showdown":
            return n.amount * (Sq @ reach)
        if n.seat == p:
            t = mine[n.line]
            out = 0.0
            for a, c in enumerate(n.children):
                out = out + walk(c, reach * t[:, a])
            return out
        vals = np.stack([walk(c, reach) for c in n.children])
        reply[n.line] = vals.argmax(axis=0)
        return vals.max(axis=0)

    v = walk(game["root"], game["w"][p])
    f = game["pot"] / 2 - float(game["w"][q] @ v) / game["mass"]
    return (f, reply) if want_reply else f


def evaluate(directory):
    d = Path(directory)
    game = load_game(d / "game.json")
    full = [decode(game, d / ("full%d.json" % p), p) for p in (0, 1)]
    book = [decode(game, d / ("book%d.json" % p), p) for p in (0, 1)]
    pot = game["pot"]
    v0 = value0(game, full[0]["table"], full[1]["table"])
    seats = []
    for p in (0, 1):
        base_value = v0 if p == 0 else pot - v0
        mixed = (value0(game, book[0]["table"], full[1]["table"]) if p == 0
                 else pot - value0(game, full[0]["table"], book[1]["table"]))
        bf = floor(game, p, full[p]["table"])
        f = floor(game, p, book[p]["table"])
        seats.append(dict(
            seat=p, baseValue=base_value, baseFloor=bf, value=mixed, floor=f,
            floorDrop=bf - f,
            valueOK=mixed >= base_value - 0.01 * abs(base_value),
            floorOK=f >= bf - 0.01 * abs(bf),
            absoluteOK=(bf - f) <= 0.001 * pot,
            valueRetention=mixed / base_value if base_value else None,
            floorRetention=f / bf if bf else None,
            bytes=book[p]["bytes"], fullBytes=full[p]["bytes"], rules=book[p]["rules"],
            denominator=book[p]["den"], worstRowSumError=book[p]["worst_sum"],
            fullIsCompactJson=full[p]["compact"] == full[p]["raw"],
            bookIsCompactJson=book[p]["compact"] == book[p]["raw"],
            fullOneHandPerRule=full[p]["single"],
            liveHands=int(game["reach"][p].sum()), rangeHands=len(game["hands"][p]),
        ))
    base_x = (pot - seats[0]["baseFloor"] - seats[1]["baseFloor"]) / 2
    x = (pot - seats[0]["floor"] - seats[1]["floor"]) / 2
    out = dict(
        dir=str(d), pot=pot, decisions=len(game["decisions"]), seats=seats,
        baseExploitability=base_x, exploitability=x, increase=x - base_x,
        solvedOK=base_x <= 0.0005 * pot, pairOK=(x - base_x) <= 0.001 * pot,
        bytes=seats[0]["bytes"] + seats[1]["bytes"],
        fullBytes=seats[0]["fullBytes"] + seats[1]["fullBytes"],
    )
    out["ratio"] = out["fullBytes"] / out["bytes"]
    out["verified"] = bool(out["solvedOK"] and out["pairOK"] and all(
        s["valueOK"] and s["floorOK"] and s["absoluteOK"] for s in seats))
    return out


def selftest():
    """Best response against exhaustive search over every pure reply, tiny games."""
    rng = np.random.default_rng(7)
    worst = 0.0
    for trial in range(40):
        pot, stack = 100, int(rng.choice([40, 100, 250]))
        root = build_tree(pot, stack, [[0.5], [0.75]], [1.0], int(rng.integers(0, 2)))
        deck = [(r, s) for r in range(13) for s in range(4)]
        order = rng.permutation(52)
        board = [deck[i] for i in order[:5]]
        rest = [deck[i] for i in order[5:]]
        hands = []
        for p in (0, 1):
            hs = []
            for k in range(3):
                idx = rng.choice(len(rest), 2, replace=False)
                a, b = rest[idx[0]], rest[idx[1]]
                if any(frozenset((a, b)) == frozenset(h[1]) for h in hs):
                    continue
                hs.append(("x", (a, b), float(rng.choice([0.25, 0.5, 1.0])), rank7(board + [a, b])))
            hands.append(hs)
        n0, n1 = len(hands[0]), len(hands[1])
        C = np.zeros((n0, n1)); S = np.zeros((n0, n1))
        for i, (_, ci, _, ri) in enumerate(hands[0]):
            for j, (_, cj, _, rj) in enumerate(hands[1]):
                if ci[0] in cj or ci[1] in cj:
                    continue
                C[i, j] = 1; S[i, j] = (ri > rj) - (ri < rj)
        w = [np.array([h[2] for h in hs]) for hs in hands]
        mass = float(w[0] @ C @ w[1])
        if mass <= 0:
            continue
        game = dict(pot=pot, stack=stack, C=C, S=S, w=w, mass=mass, root=root,
                    decisions=decisions_of(root))
        for p in (0, 1):
            q = 1 - p
            mine = {}
            for d in game["decisions"]:
                if d.seat == p:
                    t = rng.random((len(hands[p]), len(d.actions))) ** 3
                    mine[d.line] = t / t.sum(axis=1, keepdims=True)
            theirs = [d for d in game["decisions"] if d.seat == q]
            slots = [(d, j) for d in theirs for j in range(len(hands[q]))]
            if np.prod([len(d.actions) for d, _ in slots], dtype=float) > 300000:
                continue
            best = math.inf
            for choice in itertools.product(*[range(len(d.actions)) for d, _ in slots]):
                pure = {d.line: np.zeros((len(hands[q]), len(d.actions))) for d in theirs}
                for (d, j), a in zip(slots, choice):
                    pure[d.line][j, a] = 1
                v = value0(game, mine, pure) if p == 0 else pot - value0(game, pure, mine)
                best = min(best, v)
            f = floor(game, p, mine)
            worst = max(worst, abs(best - f))
    print(json.dumps(dict(selftest="best response equals exhaustive pure-reply minimum",
                          worstDifference=worst, ok=worst < 1e-9)))


if __name__ == "__main__":
    if sys.argv[1:] == ["--selftest"]:
        selftest()
    else:
        for directory in sys.argv[1:]:
            try:
                print(json.dumps(evaluate(directory)))
            except Exception as error:  # report, never silently skip
                print(json.dumps(dict(dir=directory, error=repr(error))))
            sys.stdout.flush()
