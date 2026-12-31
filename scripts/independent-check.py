#!/usr/bin/env python3
"""Check Riffle's evaluators against plain enumeration on small games.

    python3 scripts/independent-check.py [--games FILE] [--out FILE] [--no-native]

Run from the repository root after `npm ci`. Without --games this starts
scripts/independent-export.mjs, which builds each game, scores policies with
Riffle's evaluators and prints what they report. Everything below is a second
implementation that shares no code with the engine: its own hand ranking, its
own betting tree, its own deal enumeration and its own best response. It needs
only the Python standard library.

For every policy the reference computes, from chip accounting:
  * each seat's expected value, once by a walk over the public tree and once
    by dealing every pair of private hands and every runout separately;
  * each seat's guaranteed value against a best response;
  * on the smallest river games, the best response again by trying every
    pure strategy.
River games use exact rational arithmetic. Turn and flop games use doubles.

A value agrees when it is within 0.00001 of the starting pot.
"""
import argparse
from fractions import Fraction
from functools import lru_cache
from itertools import combinations, product
import json
import math
from pathlib import Path
import subprocess
import sys

TOLERANCE = 1e-5  # fraction of the starting pot
SELF = 1e-9  # agreement between the reference's own two methods, in doubles
ROOT = Path(__file__).resolve().parents[1]


# --------------------------------------------------------------------------
# Hand ranking. Card id = 4 * rank + suit, rank 0 is the deuce.
def rank5(cards):
    ranks = sorted((c >> 2 for c in cards), reverse=True)
    flush = len({c & 3 for c in cards}) == 1
    counts = {}
    for r in ranks:
        counts[r] = counts.get(r, 0) + 1
    groups = sorted(counts.items(), key=lambda item: (item[1], item[0]), reverse=True)
    shape = tuple(n for _, n in groups)
    order = tuple(r for r, _ in groups)
    high = None
    if len(counts) == 5:
        if ranks[0] - ranks[4] == 4:
            high = ranks[0]
        elif ranks == [12, 3, 2, 1, 0]:
            high = 3  # the wheel
    if high is not None and flush:
        return (8, high)
    if shape == (4, 1):
        return (7,) + order
    if shape == (3, 2):
        return (6,) + order
    if flush:
        return (5,) + tuple(ranks)
    if high is not None:
        return (4, high)
    if shape == (3, 1, 1):
        return (3,) + order
    if shape == (2, 2, 1):
        return (2,) + order
    if shape == (2, 1, 1, 1):
        return (1,) + order
    return (0,) + tuple(ranks)


@lru_cache(maxsize=None)
def best_of(seven):
    return max(rank5(five) for five in combinations(seven, 5))


def strength(board, hand):
    return best_of(tuple(sorted(board + hand)))


# --------------------------------------------------------------------------
# Betting tree for one street, from the documented sizing rules.
def js_round(x):
    return math.floor(x + 0.5)


def label(x):
    return str(int(x)) if x == int(x) else repr(float(x))


def street_tree(pot, stack, menu):
    """pot and stack as they stand when the street begins. Amounts are per street."""
    bets, raise_sizes, cap = menu["betSizes"], menu["raiseSizes"], menu["maxRaises"]

    def facing(player, paid, owed, raises):
        node = {
            "kind": "decision", "player": player, "actions": ["fold", "call"],
            "children": [{"kind": "fold", "folder": player, "paid": paid},
                         {"kind": "close", "owed": owed}],
            "state": (paid, owed, raises),
        }
        if raises < cap and owed < stack:
            extend(node, [js_round(owed + size * (pot + 2 * owed)) for size in raise_sizes])
        return node

    def extend(node, requests, forced=False):
        paid, owed, raises = node["state"]
        made = {float(a.split()[-1]) for a in node["actions"] if a[0] in "br"}
        for requested in requests:
            if owed > 0:
                total = requested if forced else min(max(requested, owed + (owed - paid)), stack)
                if total <= owed or total in made:
                    continue
                text, child = "raise to " + label(total), facing(1 - node["player"], owed, total, raises + 1)
            else:
                total = requested if forced else min(requested, stack)
                if total <= 0 or total in made:
                    continue
                text, child = "bet " + label(total), facing(1 - node["player"], 0, total, 0)
            made.add(total)
            node["actions"].append(text)
            node["children"].append(child)

    def opening(player):
        node = {
            "kind": "decision", "player": player, "actions": ["check"],
            "children": [opening(1) if player == 0 else {"kind": "close", "owed": 0}],
            "state": (0, 0, 0),
        }
        extend(node, [js_round(size * pot) for size in bets[player]])
        return node

    root = opening(0)
    root["extend"] = extend
    return root


def add_wagers(root, wagers, stack, cap):
    """Extra totals at named decisions, appended after the menu's own actions."""
    for wager in wagers:
        node = root
        for action in wager["line"]:
            node = node["children"][node["actions"].index(action)]
            assert node["kind"] == "decision"
        paid, owed, raises = node["state"]
        total = wager["total"]
        assert 0 < total <= stack
        if owed > 0:
            assert raises < cap and total > owed
            assert total >= owed + (owed - paid) or total == stack
        root["extend"](node, [total], forced=True)


# --------------------------------------------------------------------------
class Game:
    def __init__(self, record):
        self.id = record["id"]
        self.P = record["pot"]
        self.S = record["stack"]
        self.board = tuple(record["board"])
        self.menus = record["menus"]
        self.wagers = record["addWagers"]
        self.hands, self.weights = [], []
        for seat in record["ranges"]:
            hands = [tuple(sorted(entry["hand"])) for entry in seat]
            assert len(set(hands)) == len(hands), "duplicate hand"
            for a, b in hands:
                assert a != b and 0 <= a < 52 and 0 <= b < 52
                assert a not in self.board and b not in self.board, "hand uses a board card"
            self.hands.append(hands)
            self.weights.append([entry["weight"] for entry in seat])
        assert len(set(self.board)) == len(self.board) == 6 - len(self.menus)
        # compatible[q][k] lists the other seat's hands that can be dealt with hand k of seat q
        self.compatible = [
            [[i for i, other in enumerate(self.hands[1 - q]) if not set(hand) & set(other)]
             for hand in self.hands[q]]
            for q in (0, 1)
        ]
        self.trees = {}

    def tree(self, street, c):
        key = (street, c)
        if key not in self.trees:
            root = street_tree(self.P + 2 * c, self.S - c, self.menus[street])
            if self.wagers:
                assert len(self.menus) == 1 and c == 0
                add_wagers(root, self.wagers, self.S, self.menus[0]["maxRaises"])
            self.trees[key] = root
        return self.trees[key]

    def mass(self, num):
        w0, w1 = ([num(x) for x in w] for w in self.weights)
        return sum(w0[k] * w1[i] for k in range(len(w0)) for i in self.compatible[0][k])

    def decisions(self):
        """Every public decision: (actions so far, board) -> (player, actions)."""
        found = {}

        def visit(street, c, node, line, board):
            if node["kind"] == "fold":
                return
            if node["kind"] == "close":
                c2 = c + node["owed"]
                if len(board) < 5 and self.S - c2 > 0:
                    for x in range(52):
                        if x not in board:
                            visit(street + 1, c2, self.tree(street + 1, c2), line, board + (x,))
                return
            found[(line, board)] = (node["player"], tuple(node["actions"]))
            for action, child in zip(node["actions"], node["children"]):
                visit(street, c, child, line + (action,), board)

        visit(0, 0, self.tree(0, 0), (), self.board)
        return found

    def terminals(self):
        """River only: each terminal line with the engine's centred payoff."""
        out = {}

        def visit(node, line):
            if node["kind"] == "fold":
                out[line] = ("fold", node["folder"], self.P / 2 + node["paid"])
            elif node["kind"] == "close":
                out[line] = ("showdown", None, self.P / 2 + node["owed"])
            else:
                for action, child in zip(node["actions"], node["children"]):
                    visit(child, line + (action,))

        visit(self.tree(0, 0), ())
        return out

    # ---- values for every hand of seat q against a fixed policy of seat p ----
    def against(self, p, fixed, responder, num, choices=None):
        """Expected value of seat q = 1 - p. responder None means best response.

        The public tree is walked once. At a terminal every pair of private hands
        is compared directly. Returns chips won out of the starting pot.
        """
        q = 1 - p
        own, other = self.hands[q], self.hands[p]
        compatible = self.compatible[q]
        zero, P, S = num(0), self.P, self.S

        def live(board):
            return [k for k, hand in enumerate(own) if hand[0] not in board and hand[1] not in board]

        def showdown(board, c, reach):
            out = [zero] * len(own)
            theirs = [strength(board, hand) if reach[i] != 0 else None for i, hand in enumerate(other)]
            win, lose, tie = num(P + c), num(-c), num(P) / 2
            for k in live(board):
                mine, total = strength(board, own[k]), zero
                for i in compatible[k]:
                    if reach[i] != 0:
                        total += reach[i] * (win if mine > theirs[i] else lose if mine < theirs[i] else tie)
                out[k] = total
            return out

        def deal(street, c, line, board, reach):
            cards = [x for x in range(52) if x not in board]
            out = [zero] * len(own)
            for x in cards:
                dealt = [zero if x in other[i] else reach[i] for i in range(len(other))]
                nxt = board + (x,)
                if S - c > 0:
                    child = walk(street + 1, c, self.tree(street + 1, c), line, nxt, dealt)
                elif len(nxt) < 5:
                    child = deal(street + 1, c, line, nxt, dealt)
                else:
                    child = showdown(nxt, c, dealt)
                for k in live(nxt):
                    out[k] += child[k]
            # Given both private hands, each of the remaining cards is equally likely.
            n = len(cards) - 4
            return [v / n for v in out]

        def walk(street, c, node, line, board, reach):
            if node["kind"] == "fold":
                paid = c + node["paid"]
                payoff = num(P + paid) if node["folder"] == p else num(-paid)
                out = [zero] * len(own)
                for k in live(board):
                    out[k] = payoff * sum((reach[i] for i in compatible[k]), zero)
                return out
            if node["kind"] == "close":
                c2 = c + node["owed"]
                return showdown(board, c2, reach) if len(board) == 5 else deal(street, c2, line, board, reach)
            actions, player = node["actions"], node["player"]
            if player == p:
                out = [zero] * len(own)
                rows = [fixed.row(line, board, player, actions, other[i], num) if reach[i] != 0 else None
                        for i in range(len(other))]
                for j, child in enumerate(node["children"]):
                    split = [reach[i] * rows[i][j] if rows[i] is not None else zero for i in range(len(other))]
                    if any(split):
                        value = walk(street, c, child, line + (actions[j],), board, split)
                        for k in range(len(own)):
                            out[k] += value[k]
                return out
            values = [walk(street, c, child, line + (actions[j],), board, reach)
                      for j, child in enumerate(node["children"])]
            out = [zero] * len(own)
            for k in live(board):
                if responder is None:
                    best = max(range(len(actions)), key=lambda j: values[j][k])
                    out[k] = values[best][k]
                    if choices is not None:
                        choices[(line, board, own[k])] = best
                else:
                    row = responder.row(line, board, player, actions, own[k], num)
                    out[k] = sum((row[j] * values[j][k] for j in range(len(actions))), zero)
            return out

        start = [num(w) for w in self.weights[p]]
        values = walk(0, 0, self.tree(0, 0), (), self.board, start)
        weights = [num(w) for w in self.weights[q]]
        return sum((weights[k] * values[k] for k in range(len(own))), zero) / self.mass(num)

    # ---- the same expectation, one deal at a time ----
    def dealt(self, policies, num):
        """(EV of seat 0, EV of seat 1), dealing every hand pair and runout separately."""
        zero, P, S = num(0), self.P, self.S
        half = num(P) / 2

        def play(street, c, node, line, board, hands):
            if node["kind"] == "fold":
                paid = c + node["paid"]
                pair = [num(P + paid), num(P + paid)]
                pair[node["folder"]] = num(-paid)
                return pair
            if node["kind"] == "close":
                return runout(street, c + node["owed"], line, board, hands)
            actions, player = node["actions"], node["player"]
            row = policies[player].row(line, board, player, actions, hands[player], num)
            total = [zero, zero]
            for j, child in enumerate(node["children"]):
                if row[j] != 0:
                    u = play(street, c, child, line + (actions[j],), board, hands)
                    total[0] += row[j] * u[0]
                    total[1] += row[j] * u[1]
            return total

        def runout(street, c, line, board, hands):
            if len(board) == 5:
                a, b = strength(board, hands[0]), strength(board, hands[1])
                return [num(P + c), num(-c)] if a > b else [num(-c), num(P + c)] if a < b else [half, half]
            cards = [x for x in range(52) if x not in board and x not in hands[0] and x not in hands[1]]
            total = [zero, zero]
            for x in cards:
                nxt = board + (x,)
                if S - c > 0:
                    u = play(street + 1, c, self.tree(street + 1, c), line, nxt, hands)
                else:
                    u = runout(street + 1, c, line, nxt, hands)
                total[0] += u[0]
                total[1] += u[1]
            return [total[0] / len(cards), total[1] / len(cards)]

        totals = [zero, zero]
        for k, first in enumerate(self.hands[0]):
            for i in self.compatible[0][k]:
                weight = num(self.weights[0][k]) * num(self.weights[1][i])
                if weight == 0:
                    continue
                u = play(0, 0, self.tree(0, 0), (), self.board, (first, self.hands[1][i]))
                # Chips are conserved in every deal: the two shares add up to the pot.
                assert abs(u[0] + u[1] - P) <= 1e-9 * P, "a deal does not sum to the pot"
                totals[0] += weight * u[0]
                totals[1] += weight * u[1]
        mass = self.mass(num)
        return [totals[0] / mass, totals[1] / mass]

    def exhaustive(self, q, fixed, num):
        """Best value for seat q over every pure strategy. River games only."""
        infosets = []

        def collect(node, line):
            if node["kind"] != "decision":
                return
            if node["player"] == q:
                for hand in self.hands[q]:
                    infosets.append(((line, self.board, hand), len(node["actions"])))
            for action, child in zip(node["actions"], node["children"]):
                collect(child, line + (action,))

        collect(self.tree(0, 0), ())
        count = math.prod(n for _, n in infosets)
        if count > 300000:
            return None, count
        best = None
        for choice in product(*(range(n) for _, n in infosets)):
            pure = Pure({key: j for (key, _), j in zip(infosets, choice)})
            policies = [None, None]
            policies[q], policies[1 - q] = pure, fixed
            value = self.dealt(policies, num)[q]
            best = value if best is None or value > best else best
        return best, count


# --------------------------------------------------------------------------
class Exported:
    """A policy written out by the engine: one row per hand at each decision."""

    def __init__(self, decisions):
        self.table = {}
        for d in decisions:
            rows = {tuple(sorted(hand)): row for hand, row in zip(d["h"], d["r"])}
            self.table[(tuple(d["l"]), tuple(d["b"]))] = (d["p"], tuple(d["a"]), rows)
        self.cache = {}

    def states(self):
        return {key: (player, actions) for key, (player, actions, _) in self.table.items()}

    def row(self, line, board, player, actions, hand, num):
        key = (line, board, hand, num)
        if key not in self.cache:
            entry = self.table.get((line, board))
            if entry is None:
                # The wide evaluator does not report decisions with a single action.
                assert len(actions) == 1, f"no policy at {line} {board}"
                self.cache[key] = [num(1)]
            else:
                assert entry[0] == player and list(entry[1]) == list(actions), f"menu differs at {line}"
                self.cache[key] = [num(x) for x in entry[2][hand]]
        return self.cache[key]


def fnv(text):
    h = 0x811C9DC5
    for ch in text:
        h = ((h ^ ord(ch)) * 0x01000193) & 0xFFFFFFFF
    return h


class External:
    """The fixed pseudo-random policy, recomputed here from the same key."""

    def __init__(self, salt, sigma):
        self.salt = salt
        self.back = [0, 1, 2, 3]
        if sigma:
            for old, new in enumerate(sigma):
                self.back[new] = old
        self.cache = {}

    def original(self, card):
        return (card & ~3) | self.back[card & 3]

    def row(self, line, board, player, actions, hand, num):
        key = (line, board, hand, num)
        if key not in self.cache:
            a, b = sorted(self.original(c) for c in hand)
            text = "|".join([self.salt, "/".join(line), ",".join(str(self.original(c)) for c in board), f"{a},{b}"])
            weights = [fnv(f"{text}#{j}") % 4 for j in range(len(actions))]
            total = sum(weights)
            mix = [w / total for w in weights] if total else [1 / len(actions)] * len(actions)
            self.cache[key] = [num(x) for x in mix]
        return self.cache[key]


class Pure:
    def __init__(self, choices):
        self.choices = choices

    def row(self, line, board, player, actions, hand, num):
        chosen = self.choices[(line, board, hand)]
        return [num(1) if j == chosen else num(0) for j in range(len(actions))]


# --------------------------------------------------------------------------
def reference(game, policy, exact, deep):
    num = Fraction if exact else float
    P = game.P
    ev = [game.against(1, policy, policy, num), game.against(0, policy, policy, num)]
    choices = [{}, {}]
    # floor[p] is what seat p keeps when seat 1 - p answers with a best response.
    best = [game.against(0, policy, None, num, choices[1]), game.against(1, policy, None, num, choices[0])]
    floor = [P - best[0], P - best[1]]
    notes = {"zero_sum": float(abs(ev[0] + ev[1] - P)) / P}
    by_deal = game.dealt([policy, policy], num)
    notes["tree_vs_deal"] = max(abs(float(ev[s] - by_deal[s])) for s in (0, 1)) / P
    if deep:
        # The recorded best response, replayed one deal at a time, must earn the same value.
        gaps = []
        for q in (0, 1):
            pair = [None, None]
            pair[q], pair[1 - q] = Pure(choices[q]), policy
            gaps.append(abs(float(game.dealt(pair, num)[q] - best[1 - q])))
        notes["best_response_replay"] = max(gaps) / P
    if exact:
        ev_f = [game.against(1, policy, policy, float), game.against(0, policy, policy, float)]
        best_f = [game.against(0, policy, None, float), game.against(1, policy, None, float)]
        notes["double_vs_exact"] = max(
            [abs(ev_f[s] - float(ev[s])) for s in (0, 1)] + [abs(best_f[s] - float(best[s])) for s in (0, 1)]
        ) / P
    return {
        "ev": [float(x) for x in ev],
        "floorEV": [float(x) for x in floor],
        "exploitability": float(P - floor[0] - floor[1]) / 2,
        "notes": notes,
        "best": best,
        "num": num,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--games", type=Path, help="output of independent-export.mjs (default: run it)")
    parser.add_argument("--out", type=Path, help="write one JSON result per line")
    parser.add_argument("--no-native", action="store_true")
    parser.add_argument("--native", help="path to an existing native executable")
    args = parser.parse_args()
    if args.games:
        text = args.games.read_text()
    else:
        command = ["node", "--import", "tsx", "scripts/independent-export.mjs"]
        if args.no_native:
            command.append("--no-native")
        if args.native:
            command += ["--native", args.native]
        text = subprocess.run(command, cwd=ROOT, check=True, stdout=subprocess.PIPE, text=True).stdout
    records = [json.loads(line) for line in text.splitlines() if line.strip()]
    results, failures, engine_external = [], [], {}

    def report(row):
        results.append(row)
        if row["status"] == "fail":
            failures.append(row)
        detail = row.get("detail", "")
        print(f'{row["status"].upper():7} {row["game"]:38} {row["check"]:44} {detail}', flush=True)

    for record in records:
        if record["kind"] != "game":
            continue
        game = Game(record)
        gid, P = record["id"], game.P
        exact = len(game.board) == 5
        legal = game.decisions()
        # 1. Same game: decisions, legal actions and terminal payoffs.
        if record["engineTerminals"] is not None:
            mine = game.terminals()
            theirs = {}
            for t in record["engineTerminals"]:
                theirs[tuple(t["l"])] = (t["kind"], t.get("folder"), t.get("loss", t.get("amount")))
            same = mine.keys() == theirs.keys() and all(
                mine[k][0] == theirs[k][0] and mine[k][1] == theirs[k][1] and abs(mine[k][2] - theirs[k][2]) < 1e-12
                for k in mine
            )
            report({"game": gid, "check": "terminal lines and payoffs", "status": "pass" if same else "fail",
                    "detail": f"{len(mine)} terminals"})
        for policy in record["policies"]:
            name = policy["name"]
            if "skipped" in policy:
                report({"game": gid, "check": name, "status": "skipped", "detail": policy["skipped"]})
                continue
            if "decisions" in policy:
                model = Exported(policy["decisions"])
                states = model.states()
            else:
                model = External(policy["salt"], policy["sigma"])
                states = {(tuple(s["l"]), tuple(s["b"])): (s["p"], tuple(s["a"])) for s in policy["states"]}
            extra = [k for k in states if legal.get(k) != states[k]]
            missing = [k for k, (_, actions) in legal.items() if len(actions) > 1 and k not in states]
            report({"game": gid, "check": f"{name}: decisions and legal actions",
                    "status": "fail" if extra or missing else "pass",
                    "detail": f"{len(states)} engine decisions, {len(legal)} in the reference"
                              + (f", {len(extra)} differ, {len(missing)} missing" if extra or missing else "")})
            if extra or missing:
                continue
            deep = len(legal) <= 6000
            ref = reference(game, model, exact, deep)
            notes = ref["notes"]
            # Two routes to the same number must match: exactly with rationals, to 1e-9 of pot in doubles.
            own = max(notes.get("tree_vs_deal", 0), notes.get("best_response_replay", 0))
            limit = 0 if exact else SELF
            # The two seats' values are computed separately and must add up to the pot. Exported
            # probabilities are doubles whose rows sum to one only to rounding, hence 1e-12.
            conserved = notes["zero_sum"] <= (1e-12 if exact else SELF)
            report({"game": gid, "check": f"{name}: reference agrees with itself",
                    "status": "pass" if own <= limit and conserved else "fail",
                    "reference": {k: ref[k] for k in ("ev", "floorEV", "exploitability")}, "notes": notes,
                    "detail": ("exact rationals" if exact else "doubles") + f", two methods differ by {own:.1e} of pot, "
                              f"seat values miss the pot by {notes['zero_sum']:.1e}"
                              + ("" if deep else ", best-response replay skipped (large tree)")})
            if record["exhaustive"] and "convergence" not in policy:
                for q in (0, 1):
                    value, count = game.exhaustive(q, model, ref["num"])
                    if value is None:
                        report({"game": gid, "check": f"{name}: every pure reply, seat {q}", "status": "skipped",
                                "detail": f"{count} pure strategies"})
                        continue
                    gap = abs(float(value - ref["best"][1 - q])) / P
                    report({"game": gid, "check": f"{name}: every pure reply, seat {q}",
                            "status": "pass" if gap <= limit else "fail",
                            "detail": f"{count} pure strategies, gap {gap:.1e} of pot"})
            for entry in policy["engine"]:
                worst = 0.0
                for field in ("ev", "floorEV"):
                    for seat in (0, 1):
                        worst = max(worst, abs(entry[field][seat] - ref[field][seat]) / P)
                gap = abs(entry["exploitability"] - max(0.0, ref["exploitability"])) / P
                total = abs(entry["ev"][0] + entry["ev"][1] - P) / P
                ordered = all(entry["floorEV"][s] <= entry["ev"][s] + TOLERANCE * P for s in (0, 1))
                ok = worst <= TOLERANCE and gap <= TOLERANCE and total <= TOLERANCE and ordered
                report({"game": gid, "check": f'{name}: {entry["evaluator"]}', "status": "pass" if ok else "fail",
                        "engine": entry, "reference": {k: ref[k] for k in ("ev", "floorEV", "exploitability")},
                        "largest_gap_of_pot": max(worst, gap), "zero_sum_gap_of_pot": total,
                        "detail": f"largest gap {max(worst, gap):.2e} of pot, EV sum off by {total:.1e}, "
                                  f"exploitability {100 * ref['exploitability'] / P:.4f}% of pot"})
                if name == "external":
                    engine_external[gid] = (record, entry)
            if "convergence" in policy:
                value = policy["convergence"]["analyticValue"]
                inside = ref["floorEV"][0] <= value[0] + 1e-9 and ref["floorEV"][1] <= value[1] + 1e-9
                report({"game": gid, "check": "convergence: floors bracket the analytic value",
                        "status": "pass" if inside else "fail",
                        "detail": f"floors {ref['floorEV'][0]:.6f} and {ref['floorEV'][1]:.6f}, value {value[0]} and {value[1]}, "
                                  f"exploitability {100 * ref['exploitability'] / P:.5f}% of pot"})

    # 2. Relabeled suits must not change any value. A showdown-only game swaps EV with the seats.
    for gid, (record, entry) in engine_external.items():
        base = engine_external.get(record["base"])
        if record["variant"] == "suits" and base:
            other = base[1]
            gap = max(
                [abs(entry[f][s] - other[f][s]) for f in ("ev", "floorEV") for s in (0, 1)]
                + [abs(entry["exploitability"] - other["exploitability"])]
            ) / record["pot"]
            report({"game": gid, "check": "suit relabeling leaves engine values unchanged",
                    "status": "pass" if gap <= TOLERANCE else "fail", "detail": f"largest change {gap:.1e} of pot"})
        if record["variant"] == "seats" and base and not any(sum(map(len, m["betSizes"])) for m in record["menus"]):
            other = base[1]
            gap = max(abs(entry["ev"][s] - other["ev"][1 - s]) for s in (0, 1)) / record["pot"]
            report({"game": gid, "check": "seat reversal swaps EV when nobody can bet",
                    "status": "pass" if gap <= TOLERANCE else "fail", "detail": f"largest change {gap:.1e} of pot"})

    # 3. Malformed inputs.
    for record in records:
        if record["kind"] != "malformed":
            continue
        for item in record["results"]:
            report({"game": "malformed input", "check": item["name"],
                    "status": "pass" if item["refused"] else "fail", "detail": item["detail"]})

    games = [r for r in records if r["kind"] == "game"]
    counts = {s: sum(r["status"] == s for r in results) for s in ("pass", "fail", "skipped")}
    summary = {
        "summary": True,
        "base_games": sum(1 for r in games if not r["variant"]),
        "variant_games": sum(1 for r in games if r["variant"]),
        "checks": counts,
        "tolerance_of_pot": TOLERANCE,
        "largest_engine_gap_of_pot": max((r.get("largest_gap_of_pot", 0) for r in results), default=0),
    }
    print(json.dumps(summary))
    if args.out:
        with args.out.open("w") as stream:
            for row in results + [summary]:
                clean = {k: v for k, v in row.items()}
                stream.write(json.dumps(clean, default=str) + "\n")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
