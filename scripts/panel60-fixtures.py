#!/usr/bin/env python3
"""Generate the 60-tree solver panel and its ordered reserve list.

    python3 scripts/panel60-fixtures.py            # the panel (fixed seed)
    python3 scripts/panel60-fixtures.py --pilot    # pilot trees, different seed

30 flops and 30 turns. 15 of each street go to weston/OpenSolver and 15 to
poker-flopsolve, five per board-texture class. Five reserve trees per street
per peer follow, in the order they are to be used.

Every tree is a street-menu tree in Riffle's convention. A candidate is
rejected unless every bet and raise in it is a whole number of chips before
any rounding and no raise is lifted to the minimum raise. Two sizes may
coincide only when both reach the stack. Engines therefore cannot disagree
about rounding.
OpenSolver trees also carry the same tree as cumulative wager lines.

No solver runs here. Boards used by any archived fixture, or equal to one
after relabeling suits, are excluded, as are repeats inside the output.
Pilot trees also exclude every panel and reserve board.

Standard library only. Run from the repository root of a git checkout.
"""
import argparse
from fractions import Fraction
import hashlib
from itertools import combinations, permutations
import json
from pathlib import Path
from random import Random
import re
import subprocess
import sys

PANEL_SEED = 2026123060
PILOT_SEED = 2026123061
ROOT = Path(__file__).resolve().parents[1]
RANKS = "23456789TJQKA"
SUITS = "shdc"
PEERS = {"O": "opensolver", "P": "poker-flopsolve"}
PROTOCOL = {
    # One update covers both seats. Clocks include setup.
    "opensolver": {"threads": 4, "flop": {"iterations": 32, "budgetMs": 3000},
                   "turn": {"iterations": 48, "budgetMs": 1000}},
    "poker-flopsolve": {"threads": 1, "flop": {"iterations": 20, "budgetMs": 4000},
                        "turn": {"iterations": 56, "budgetMs": 4000}},
}
TEXTURES = {
    "flop": ["rainbow", "suited", "paired"],
    "turn": ["unpaired", "three-suited", "paired"],
}
RUNOUTS = {"flop": [1, 49, 2352], "turn": [1, 48]}
# Size limits, chosen from pilot trees only (see research/solver/panel60.md).
# "physical" counts decisions over every runout. "entries" is hands x actions
# x runouts summed over decisions with a choice. The flop ceiling is the size
# of the archived menu20 flops, where both programs completed many updates
# inside a four-second budget; the largest pilot flop above it (26.6 million
# entries) completed two to five on a busy machine and overran the budget.
LIMITS = {
    "flop": {"physical": (12000, 130000), "entries": 13_000_000, "hands": (45, 90)},
    "turn": {"physical": (400, 16000), "entries": 4_000_000, "hands": (80, 170)},
}
MAX_LINES = 1000
# Effective stack over pot. Three-street trees grow quickly with depth: in the
# pilot no flop at 5 pots deep fitted the size limits in 4,000 draws, so flops stop at 3.
SPRS = {"flop": [Fraction(3, 4), Fraction(1), Fraction(3, 2), Fraction(2), Fraction(3)],
        "turn": [Fraction(1), Fraction(3, 2), Fraction(5, 2), Fraction(4), Fraction(6)]}
MAX_TRIES = 200000
POTS = [128, 192, 256, 320, 384, 512, 640, 768]
BETS = [Fraction(1, 4), Fraction(1, 2), Fraction(3, 4), Fraction(1), Fraction(5, 4), Fraction(3, 2)]
BET_WEIGHTS = [2, 5, 4, 4, 1, 1]
RAISES = [Fraction(1, 2), Fraction(3, 4), Fraction(1), Fraction(64)]
RAISE_WEIGHTS = [5, 2, 3, 2]
SCAN = (".json", ".ndjson", ".md", ".ts", ".tsx", ".mjs", ".js", ".py", ".txt", ".csv", ".sh", ".html")
OWN = ("scripts/panel60", "research/solver/panel60")


def card_id(text):
    return RANKS.index(text[0]) * 4 + SUITS.index(text[1])


def canonical(cards):
    """Smallest relabeling of the suits of a set of card ids."""
    best = None
    for perm in permutations(range(4)):
        key = tuple(sorted((c >> 2) * 4 + perm[c & 3] for c in cards))
        if best is None or key < best:
            best = key
    return best


def archived_boards():
    """Every flop and turn that appears in a tracked text file, up to suit relabeling."""
    files = subprocess.run(["git", "ls-files"], cwd=ROOT, text=True, stdout=subprocess.PIPE, check=True).stdout.split("\n")
    card = "[2-9TJQKA][shdc]"
    pattern = re.compile(rf"(?<![A-Za-z0-9])({card}(?:[ ,]?{card}){{2,4}})(?![A-Za-z0-9])")
    found = set()
    for name in sorted(files):
        if not name.endswith(SCAN) or name.startswith(OWN):
            continue
        path = ROOT / name
        if not path.is_file():
            continue
        for match in pattern.finditer(path.read_text(errors="ignore")):
            ids = [card_id(x) for x in re.findall(card, match.group(1))]
            if len(set(ids)) != len(ids):
                continue
            for n in (3, 4):
                if len(ids) >= n:
                    found.add(canonical(ids[:n]))
    return found


# --------------------------------------------------------------------------
# Ranges: explicit classes with weights, no overlapping entries.
def classes(rng, tight):
    """One seat's range. Tight ranges suit three-street trees, wide ones turn trees."""
    out = {}
    weight = lambda: rng.choice([0.25, 0.5, 0.75])
    some = lambda names, low, high: rng.sample(names, rng.randrange(low, high + 1))
    floor = rng.randrange(4, 9) if tight else rng.randrange(0, 7)  # lowest pair
    for r in range(floor, 13):
        out[RANKS[r] * 2] = 1
    for name in some(["AA", "KK", "QQ"], 0, 2):
        out[name] = weight()
    low = rng.randrange(8, 11) if tight else rng.randrange(5, 9)  # lowest suited ace kicker
    for r in range(low, 12):
        out["A" + RANKS[r] + "s"] = 1
    for name in some(["A5s", "A4s", "A3s", "A2s"], 0 if tight else 1, 2 if tight else 3):
        out[name] = rng.choice([1, weight()])
    kickers = ((9, 11), (9, 10), (8, 9)) if tight else ((7, 10), (7, 10), (7, 9))
    for high, (a, b) in zip("KQJ", kickers):
        for r in range(rng.randrange(a, b + 1), RANKS.index(high)):
            out[high + RANKS[r] + "s"] = 1
    for name in some(["T9s", "98s", "87s", "76s", "65s", "54s", "T8s", "97s"], 0 if tight else 2, 3 if tight else 5):
        out[name] = rng.choice([1, 1, weight()])
    off = ["AKo", "AQo", "AJo", "KQo", "ATo", "KJo", "QJo"]
    for i, name in enumerate(off[: rng.randrange(1, 4) if tight else rng.randrange(2, 7)]):
        out[name] = 1 if i < 1 else rng.choice([1, weight(), weight()])
    return out


def combos(table, board):
    """Live combinations of each class once the board is removed."""
    dead, total = set(board), 0
    for name in table:
        a, b = RANKS.index(name[0]), RANKS.index(name[1])
        if a == b:
            pairs = [(a * 4 + s, a * 4 + t) for s, t in combinations(range(4), 2)]
        elif name[2] == "s":
            pairs = [(a * 4 + s, b * 4 + s) for s in range(4)]
        else:
            pairs = [(a * 4 + s, b * 4 + t) for s in range(4) for t in range(4) if s != t]
        total += sum(1 for x, y in pairs if x not in dead and y not in dead)
    return total


def order(name):
    a, b = RANKS.index(name[0]), RANKS.index(name[1])
    return (0 if a == b else 1 if name[2] == "s" else 2, -a, -b)


def text(table):
    return ",".join(k if w == 1 else f"{k}:{w}" for k, w in sorted(table.items(), key=lambda kv: order(kv[0])))


def ranges(rng, board, street):
    low, high = LIMITS[street]["hands"]
    while True:
        pair = [classes(rng, street == "flop"), classes(rng, street == "flop")]
        counts = [combos(t, board) for t in pair]
        fractional = [sum(1 for w in t.values() if w != 1) for t in pair]
        if all(low <= n <= high for n in counts) and min(fractional) >= 2 and pair[0] != pair[1]:
            return [text(t) for t in pair], counts


# --------------------------------------------------------------------------
# Boards by texture class.
def texture(cards, street):
    ranks = [c >> 2 for c in cards]
    most = max([c & 3 for c in cards].count(s) for s in range(4))
    if len(set(ranks)) < len(ranks):
        return "paired"
    if street == "flop":
        return "rainbow" if most == 1 else "suited"
    return "three-suited" if most >= 3 else "unpaired"


def board(rng, street, wanted, used, monotone=None):
    n = 3 if street == "flop" else 4
    while True:
        cards = rng.sample(range(52), n)
        if texture(cards, street) != wanted:
            continue
        if monotone is not None and (len({c & 3 for c in cards}) == 1) != monotone:
            continue
        key = canonical(cards)
        if key in used or (n == 4 and any(canonical(c) in used for c in combinations(cards, 3))):
            continue
        return cards, key


# --------------------------------------------------------------------------
# The betting tree, in exact arithmetic. Mirrors research/solver/river.ts.
class Irregular(Exception):
    pass


def whole(x):
    if x.denominator != 1:
        raise Irregular("fractional chips")
    return int(x)


def shape(pot, stack, menus, first, hands, want_lines):
    """Decision counts per street, policy entries and, on request, wager lines."""
    last = len(menus) - 1
    boards = RUNOUTS[first]
    stats = {"decisions": [0] * len(menus), "choices": [0] * len(menus), "entries": 0,
             "raises": 0, "allIns": 0, "sized": 0, "leaves": 0, "physical": 0}
    lines = []
    limit = LIMITS[first]["physical"][1]

    def node(s, player, actions):
        stats["decisions"][s] += 1
        stats["physical"] += boards[s]
        if stats["physical"] > limit:
            raise Irregular("too large")
        if actions > 1:
            stats["choices"][s] += 1
            stats["entries"] += actions * boards[s] * hands[player]

    def close(s, pot0, stack0, base, owed, line):
        if s == last or stack0 == owed:
            stats["leaves"] += 1
            if want_lines:
                if len(lines) >= MAX_LINES:
                    raise Irregular("too many lines")
                lines.append(line)
            return
        street(s + 1, pot0 + 2 * owed, stack0 - owed, base + owed, line)

    def facing(s, pot0, stack0, base, player, paid, owed, raised, line):
        menu = menus[s]
        totals = []
        if raised < menu["maxRaises"] and owed < stack0:
            for size in menu["raiseSizes"]:
                requested = whole(owed + size * (pot0 + 2 * owed))
                if requested < owed + (owed - paid):
                    raise Irregular("below the minimum raise")
                total = min(requested, stack0)
                if total in totals and total == stack0:
                    continue  # two sizes that both reach the stack are one all-in
                if total <= owed or total in totals:
                    raise Irregular("sizes collapse")
                totals.append(total)
        node(s, player, 2 + len(totals))
        close(s, pot0, stack0, base, owed, line + [base + owed])
        for total in totals:
            stats["raises"] += 1
            stats["allIns"] += total == stack0
            facing(s, pot0, stack0, base, 1 - player, owed, total, raised + 1, line + [base + total])

    def street(s, pot0, stack0, base, line):
        menu = menus[s]

        def opening(player, line):
            totals = []
            for size in menu["betSizes"][player]:
                total = min(whole(size * pot0), stack0)
                if total in totals and total == stack0:
                    continue
                if total <= 0 or total in totals:
                    raise Irregular("sizes collapse")
                totals.append(total)
            node(s, player, 1 + len(totals))
            stats["sized"] += len(totals) > 1
            if player == 0:
                opening(1, line + [base])
            else:
                close(s, pot0, stack0, base, 0, line + [base])
            for total in totals:
                stats["allIns"] += total == stack0
                facing(s, pot0, stack0, base, 1 - player, 0, total, 0, line + [base + total])

        opening(0, line)

    street(0, pot, stack, 0, [])
    return stats, lines


def menu(rng, street_index, streets, thin):
    """One street's sizes. `thin` (deep three-street trees) keeps most streets to one size."""
    first = street_index == 0
    deep = streets == 3
    second = (0.25 if first else 0.15) if thin else (0.5 if first else 0.35)

    def sizes():
        k = 1 + sum(rng.random() < second for _ in range(1 if deep else 2))
        picked = set()
        while len(picked) < k:
            picked.add(rng.choices(BETS, BET_WEIGHTS)[0])
        return sorted(picked)

    if thin:
        weights = [5, 3, 0]
    elif first:
        weights = [1, 7, 0 if deep else 4]
    else:
        weights = [2, 6, 0 if deep else 3]
    cap = rng.choices([0, 1, 2], weights)[0]
    picked = set()
    if cap:
        k = 1 + (rng.random() < (0.25 if deep else 0.5))
        while len(picked) < k:
            picked.add(rng.choices(RAISES, RAISE_WEIGHTS)[0])
    return {"betSizes": [sizes(), sizes()], "raiseSizes": sorted(picked), "maxRaises": cap}


def number(x):
    return int(x) if x.denominator == 1 else float(x)


def tree(rng, peer, street, wanted, used, spr, monotone=None):
    """One accepted tree. Rejection sampling inside a stream of its own."""
    streets = 3 if street == "flop" else 2
    low, high = LIMITS[street]["physical"]
    tries = 0
    cards, key = board(rng, street, wanted, used, monotone)
    while True:
        tries += 1
        if tries > MAX_TRIES:
            raise RuntimeError("no tree within the size limits")
        if tries % 50 == 1:  # a fresh pair of ranges every 50 menus
            (oop, ip), hands = ranges(rng, cards, street)
        pot = rng.choice(POTS)
        stack = pot * spr
        if stack.denominator != 1:
            continue
        menus = [menu(rng, s, streets, streets == 3 and spr >= 3) for s in range(streets)]
        if not any(m["maxRaises"] for m in menus) or not any(len(b) > 1 for m in menus for b in m["betSizes"]):
            continue
        try:
            stats, lines = shape(pot, int(stack), menus, street, hands, peer == "opensolver")
        except Irregular:
            continue
        if not low <= stats["physical"] <= high or stats["entries"] > LIMITS[street]["entries"]:
            continue
        if not stats["raises"] or not stats["sized"]:
            continue
        break
    plain = [{"betSizes": [[number(x) for x in side] for side in m["betSizes"]],
              "raiseSizes": [number(x) for x in m["raiseSizes"]], "maxRaises": m["maxRaises"]} for m in menus]
    config = {"board": " ".join(RANKS[c >> 2] + SUITS[c & 3] for c in cards), "oop": oop, "ip": ip,
              "pot": pot, "stack": int(stack), **plain[0]}
    if streets == 3:
        config["turn"] = plain[1]
    config["river"] = plain[-1]
    row = {"peer": peer, "street": street, "texture": wanted, "spr": number(spr), "config": config,
           **PROTOCOL[peer][street], "threads": PROTOCOL[peer]["threads"],
           "shape": {"hands": hands, "decisions": stats["decisions"], "choices": stats["choices"],
                     "runouts": RUNOUTS[street], "physicalDecisions": stats["physical"],
                     "policyEntries": stats["entries"], "raises": stats["raises"], "allIns": stats["allIns"],
                     "showdownLines": stats["leaves"], "menuTries": tries}}
    if peer == "opensolver":
        row["lines"] = lines
    return row, key


def generate(seed, prefix, used):
    """Panel then reserve. `used` holds canonical boards that may not appear."""
    used = set(used)
    panel, reserve = [], []
    for letter, peer in PEERS.items():
        for street in ("flop", "turn"):
            sprs = {}
            for wanted in TEXTURES[street]:
                order_rng = Random(f"{seed}:{peer}:{street}:{wanted}:spr")
                sprs[wanted] = order_rng.sample(SPRS[street], 5)
            index = 0
            for wanted in TEXTURES[street]:
                for i in range(5):
                    rng = Random(f"{seed}:{peer}:{street}:{wanted}:{i}")
                    # Of the five suited flops, the last is monotone and the others two-tone.
                    mono = i == 4 if (street, wanted) == ("flop", "suited") else None
                    row, key = tree(rng, peer, street, wanted, used, sprs[wanted][i], mono)
                    used.add(key)
                    index += 1
                    panel.append({"id": f"{prefix}{letter}{street[0].upper()}{index:02d}", **row})
            for i in range(5):
                wanted = TEXTURES[street][i % 3]
                rng = Random(f"{seed}:{peer}:{street}:reserve:{i}")
                row, key = tree(rng, peer, street, wanted, used, SPRS[street][rng.randrange(5)])
                used.add(key)
                reserve.append({"id": f"{prefix}{letter}{street[0].upper()}R{i + 1}", "reserveOrder": i + 1, **row})
    return panel, reserve, used


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pilot", action="store_true", help="pilot trees from a different seed")
    args = parser.parse_args()
    archived = archived_boards()
    digest = hashlib.sha256(json.dumps(sorted(archived)).encode()).hexdigest()
    panel, reserve, used = generate(PANEL_SEED, "", archived)
    purpose, seed = "panel", PANEL_SEED
    if args.pilot:
        panel, reserve, _ = generate(PILOT_SEED, "X", used)
        purpose, seed = "pilot", PILOT_SEED
    json.dump({
        "format": 1, "purpose": purpose, "seed": seed,
        "rule": "Replace a panel tree only for an incompatibility found by the pre-test structural audit, "
                "with the lowest-numbered unused reserve tree of the same peer and street. "
                "Crashes, timeouts and out-of-memory during measured runs stay in the denominator.",
        "protocol": PROTOCOL,
        "excludedBoards": {"count": len(archived), "sha256": digest},
        "panel": panel, "reserve": reserve,
    }, sys.stdout, indent=1)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
