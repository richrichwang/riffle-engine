"""Check the DEVELOPMENT-ONLY scripted opponents: legal, deterministic, fast, and unusual as described.

    python3 competition/dev24/test_opponents.py                       # stand-in rules, no engine
    python3 competition/dev24/test_opponents.py --engine CACHE        # also the pinned engine

The first form plays the bots against each other on the stand-in skeleton of
replay24, which has the pinned skeleton's state rules. The second also plays
each bot against Riffle's default player in the pinned engine through the
runner's audited match (confirm.run_match), where any action the engine refuses
or replaces becomes a failure row. It needs pkrbot, a compiler and the MIT cache.
"""
from collections import Counter
from pathlib import Path
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parent / "replay24")]
ENGINE = "--engine" in sys.argv
if not ENGINE:
    sys.path.insert(0, str(HERE.parent / "replay24" / "standin"))
    from skeleton import actions, states
    import replay
import opponents                                                  # noqa: E402

NAMES = ["dev-sizes", "dev-click", "dev-toss", "dev-medley"]
assert list(opponents.BOTS) == NAMES and all(opponents.is_local(name) for name in NAMES)
assert not opponents.is_local("4") and not opponents.is_local(5) and not opponents.is_local("5")
digests = [opponents.digest(name) for name in NAMES]
assert len(set(digests)) == 4 and all(len(d) == 64 and set(d) <= set("0123456789abcdef") for d in digests)
assert opponents.digest("dev-toss") == opponents.digest("dev-toss")
for stranger in ("4", "dev-nobody", ""):
    try:
        opponents.digest(stranger)
        raise AssertionError(stranger)
    except ValueError:
        pass
# The coarse hand classes the bots share.
assert opponents.made(["Ah", "Ad", "Ac", "As", "2d"])[0] == 7 and opponents.made(["Ah", "Ad", "Ac", "2s", "2d"])[0] == 6
assert opponents.made(["Ah", "9h", "7h", "3h", "2h", "Kd"]) == (5, 12)
assert opponents.made(["Ah", "2d", "3c", "4s", "5d"]) == (4, 3) and opponents.made(["9h", "Td", "Jc", "Qs", "Kd"]) == (4, 11)
assert opponents.made(["Ah", "Ad", "Ac", "9s", "2d"])[0] == 3 and opponents.made(["Ah", "Ad", "9c", "9s", "2d"]) == (2, 12)
assert opponents.made(["Ah", "Ad", "8c", "9s", "2d"]) == (1, 12) and opponents.made(["Ah", "Kd", "8c", "9s", "2d"]) == (0, 12)
assert opponents.score(["Ah", "Ad", "Kc"], []) > opponents.score(["7h", "2d", "4c"], [])
assert opponents.score(["Ah", "Ad"], ["As", "7c", "2d", "9h"]) > opponents.score(["Kh", "Qd"], ["As", "7c", "2d", "9h"])
assert all(0 <= opponents.score(h, b) <= 1 for h, b in ((["2c", "3d"], ["4h", "5s", "6c", "7d", "8h", "9c"]),
                                                         (["Ac", "Ad", "Ah"], [])))
# The discard rules, on a hand and board where they all differ.
hand, board = ["Kh", "7d", "2c"], ["9s", "4h"]
assert [rule(hand, board, None) for rule in (opponents.toss_highest, opponents.toss_lowest, opponents.toss_middle)] == [0, 2, 1]
assert opponents.toss_highest(["Kh", "Kd", "2c"], board, None) == 2          # the pair stays
assert opponents.toss_highest(["Kh", "7d", "2c"], ["Ks", "4h"], None) == 1   # and so does a card the board pairs
assert opponents.toss_keeping_best(["Kh", "Kd", "2c"], board, None) == 2


# The screening matrix: two books give 42 policies, one of them the plain incumbent.
import matrix                                                     # noqa: E402
chosen = matrix.policies(["q0.h4.bin", "/somewhere/q15.h4.bin"])
labels = [label for label, _, _, _ in chosen]
assert len(chosen) == len(set(labels)) == 42 and labels[:4] == ["match", "match-nolp", "ens", "ens-nolp"]
assert [item for item in chosen if item[1] == "match"] == [("match", "match", None, {}),
                                                           ("match-nolp", "match", None, {"RIFFLE_LEAD_PROTECTION": "0"})]
assert ("candp-q15-t150-nolp", "candidate-priced", "/somewhere/q15.h4.bin",
        {"RIFFLE_TRANSLATE_BP": "150", "RIFFLE_LEAD_PROTECTION": "0"}) in chosen
assert sum(mode == "ensemble" for _, mode, _, _ in chosen) == 8 and sum(bool(book) for _, _, book, _ in chosen) == 32
assert len(matrix.policies(["q0.h4.bin"], [])) == 2 + 2 + 4 and len(matrix.policies([], [150])) == 2 + 4
for bad in ((["q0.h4.bin", "q0.other.bin"], [50]), (["q0.h4.bin"], [0]), (["q0.h4.bin"], [50, 50]), (["q0.h4.bin"], [6000])):
    try:
        matrix.policies(*bad)
        raise AssertionError(bad)
    except ValueError:
        pass


def unusual(share):
    """Not within two points of half pot or pot."""
    return abs(share - .5) > .02 and abs(share - 1.) > .02


if not ENGINE:
    opponents.attach(actions)

    def play(names, seed, hands=600):
        """Two scripted bots against each other on the stand-in rules. Returns what each one did."""
        bots = [opponents.BOTS[name](seed + i) for i, name in enumerate(names)]
        taken = [[], []]
        for n in range(hands):
            cards = replay.deal(seed, n)
            seats = [bots[n % 2], bots[1 - n % 2]]
            game = states.GameState(0, 60., n + 1)
            state = states.RoundState(0, 0, [1, 2], [399, 398], [cards[:3], cards[3:6]], [], None)
            for seat, bot in enumerate(seats):
                bot.handle_new_round(game, replay.view(state, seat), seat)
            raises = Counter()
            while True:
                seat = state.button % 2
                who = bots.index(seats[seat])
                legal = state.legal_actions()
                held = list(state.hands[seat])
                action = seats[seat].get_action(game, replay.view(state, seat), seat)
                assert replay.legal(state, action, actions), (names, n, state, action)
                assert not (isinstance(action, actions.FoldAction) and actions.CheckAction in legal), "folded for free"
                note = dict(hand=n, street=state.street, code=replay.code(action))
                if isinstance(action, actions.RaiseAction):
                    low, high = state.raise_bounds()
                    due = state.pips[1 - seat] - state.pips[seat]
                    pot = 800 - sum(state.stacks)
                    raises[seat, state.street] += 1
                    note.update(low=low, high=high, amount=action.amount, nth=raises[seat, state.street],
                                share=(action.amount - state.pips[1 - seat]) / (pot + due))
                if isinstance(action, actions.DiscardAction):
                    ranks = [opponents.rank(c) for c in held]
                    seen = Counter(opponents.rank(c) for c in (*held, *state.board))
                    note.update(highest=ranks[action.card] == max(ranks), lowest=ranks[action.card] == min(ranks),
                                spread=len(set(ranks)) == 3 and all(seen[r] == 1 for r in ranks),
                                by_rule=action.card == opponents.toss_highest(held, list(state.board), None))
                taken[who].append(note)
                after = replay.advance(state, action, cards, states)
                if isinstance(after, states.TerminalState):
                    break
                state = after
            for seat, bot in enumerate(seats):
                bot.handle_round_over(game, after, seat)
        return taken

    started, decisions, runs = time.perf_counter(), 0, {}
    for a in NAMES:
        for b in NAMES:
            runs[a, b] = play([a, b], 2400)
            decisions += sum(map(len, runs[a, b]))
    elapsed = time.perf_counter() - started
    assert decisions > 40000 and elapsed / decisions < 0.002, (decisions, elapsed)     # well under 2 ms a decision
    # Deterministic given the seed, and the seed matters.
    assert play(["dev-medley", "dev-sizes"], 2400) == runs["dev-medley", "dev-sizes"]
    assert play(["dev-click", "dev-toss"], 2400) == runs["dev-click", "dev-toss"]
    assert play(["dev-medley", "dev-sizes"], 2401) != runs["dev-medley", "dev-sizes"]

    def of(name, kind):
        letter = dict(raise_="r", discard="d")[kind]
        return [note for (a, b), sides in runs.items() for who, side in ((a, sides[0]), (b, sides[1])) if who == name
                for note in side if note["code"][0] == letter]

    # dev-sizes: sizes off the menu, small and large, when the rules leave it room.
    free = [r for r in of("dev-sizes", "raise_") if r["low"] < r["amount"] < r["high"]]
    assert len(free) > 1500 and all(unusual(r["share"]) for r in free)
    assert sum(r["share"] < .25 for r in free) > 200 and sum(r["share"] > 1.2 for r in free) > 200
    assert len({round(r["share"], 1) for r in free}) >= 9
    # dev-click: always the legal minimum, and many times in one street.
    clicks = of("dev-click", "raise_")
    assert len(clicks) > 3000 and all(r["amount"] == r["low"] for r in clicks)
    assert max(r["nth"] for r in clicks) >= 5 and sum(r["nth"] >= 3 for r in clicks) > 200
    # dev-toss: bets half pot or pot, gives up its highest card unless that card pairs.
    plain = [r for r in of("dev-toss", "raise_") if r["low"] < r["amount"] < r["high"]]
    assert len(plain) > 300 and not any(unusual(r["share"]) for r in plain)
    tossed = [d for d in of("dev-toss", "discard") if d["spread"]]       # three ranks, none of them paired
    assert len(tossed) > 1000 and all(d["highest"] for d in tossed)
    assert all(d["by_rule"] for d in of("dev-toss", "discard"))
    kept = [d for d in of("dev-sizes", "discard") if d["spread"]]
    assert sum(d["highest"] for d in kept) / len(kept) < .2          # the ordinary rule rarely does that
    # dev-medley: all of it, in one match.
    mixed, drops = of("dev-medley", "raise_"), [d for d in of("dev-medley", "discard") if d["spread"]]
    assert sum(r["amount"] == r["low"] for r in mixed) > 300 and sum(unusual(r["share"]) for r in mixed) > 300
    share = lambda key: sum(d[key] for d in drops) / len(drops)          # noqa: E731
    assert .25 < share("highest") < .6 and .25 < share("lowest") < .6 and share("highest") + share("lowest") < .95
    print(f"scripted opponents: legal, deterministic and as described on the stand-in rules "
          f"({decisions:,} decisions, {1e6 * elapsed / decisions:.0f} microseconds each)")
else:
    import pkrbot
    import confirm
    import match
    cache = Path(sys.argv[sys.argv.index("--engine") + 1]).resolve()
    work = Path(tempfile.mkdtemp())
    confirm.build_kernel(work / "kernel", ["match"])
    engine = None

    def play(name, seed, hands=150, seat=0):
        global engine
        root = Path(tempfile.mkdtemp(dir=work))
        confirm.prepare(cache, [], stage=root)
        (root / "equity.so").write_bytes((work / "kernel" / "equity.so").read_bytes())
        (root / "measure").touch()
        if engine is None:
            sys.path.insert(0, str(root / "0"))
            import engine as pinned
            engine = pinned
        spec = dict(stage="test", seed=seed, opponent=name, seat=seat, label="match", hands=hands,
                    policy=dict(mode="match", env={}, books={}), cache=str(cache), books=str(work))
        return confirm.run_match(engine, match, pkrbot, root, spec)

    for name in NAMES:
        first, again, other = play(name, 770001), play(name, 770001), play(name, 770002, seat=1)
        for row in (first, again, other):
            # Nothing refused or replaced by the pinned engine, no crash, the clock barely touched.
            assert row["status"] == "ok" and "failure" not in row and row["exits"] == [0, 0], (name, row.get("failure"))
            assert row["hands"] == 150 and row["deals"] == row["deals_expected"] and row["opponent"] == name
            assert row["opponent_digest"] == opponents.digest(name) and row["seconds"][1] < 5
            assert row["strategy"] == dict(lead_protection=True, locked_hands=row["strategy"]["locked_hands"],
                                           translate_bp=None)
        same = ("chips", "deals", "actions", "queries")
        assert [first[k] for k in same] == [again[k] for k in same], name          # deterministic given the seed
        assert (first["chips"], first["actions"]) != (other["chips"], other["actions"])
        theirs = first["actions"][1]
        assert theirs.get("D", 0) > 20 and sum(theirs.values()) > 200, (name, theirs)
        if name == "dev-click":
            assert theirs.get("R", 0) > theirs.get("C", 0), theirs
        print(f"{name}: 3 matches of 150 hands in the pinned engine, no failure; actions {theirs}; "
              f"clock {first['seconds'][1]:.2f} s")
    print("scripted opponents: legal and deterministic in the pinned engine")
