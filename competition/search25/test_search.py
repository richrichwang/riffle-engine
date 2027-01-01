"""Checks for the search modes: the river tree, the kernel, the clock budget and the player.

    python3 competition/search25/test_search.py [CACHE]

Builds search25/kernel.cpp into a scratch folder (g++ and pkrbot are needed, as
for test_player.py) and runs on the stand-in skeleton of replay24. With CACHE, a
sources.py cache directory, it also plays a short match in the pinned engine.
"""
import ctypes as ct
import json
import os
from pathlib import Path
import random
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
CODE = HERE.parent
sys.path[:0] = [str(CODE), str(CODE / "replay24")]

import match  # noqa: E402
import replay  # noqa: E402

CACHE = None
BOARD = ["2s", "Th", "Ac", "Qc", "6h", "4d"]


def setUpModule():
    global player, actions, states, model, scratch
    temp = tempfile.TemporaryDirectory()
    unittest.addModuleCleanup(temp.cleanup)
    scratch = Path(temp.name)
    for name in list(os.environ):
        if name.startswith("RIFFLE_"):
            del os.environ[name]
    match.build(scratch, ["search"])
    player, actions, states = replay.setup(CODE, scratch / "equity.so", CODE / "replay24" / "standin")
    from search25 import model
    model.Search(player.kernel, player.IDS, 1)      # declares the kernel's argument types
    # A failure inside the search must fail a test here, not fall back quietly.
    os.environ["RIFFLE_SEARCH_STRICT"] = "1"


def ids(cards):
    return [player.IDS[c] for c in cards]


def river(paid, board=BOARD, hands=((), ())):
    stack = 400 - paid
    return states.RoundState(1, 6, [0, 0], [stack, stack], [list(h) for h in hands], list(board), None)


def solve(tree, hero, seat, board=BOARD, low=(0., 0.), floor=(0., 0.), factors=None, iterations=200,
          stop_ms=60000., flags=3):
    kernel = player.kernel
    rows = tree.rows if hasattr(tree, "rows") else tree
    flat = [x for row in rows for x in row]
    out = (ct.c_double * (model.HEADER + len(rows) * model.MAX_ACTIONS))()
    code = kernel.search_river((ct.c_int * 6)(*ids(board)), (ct.c_int * 2)(*ids(hero)), seat,
                               (ct.c_double * 4)(*low, *floor), (ct.c_double * 40)(*(factors or [1.] * 40)),
                               (ct.c_int * len(flat))(*flat), len(rows), iterations, stop_ms, flags, out)
    return code, out


def head_decisions(fixture):
    return sum(actor == row["hero"] for row in fixture for actor, _ in row["moves"])


def strategy(tree, out, node):
    start = model.HEADER + node * model.MAX_ACTIONS
    return dict(zip(tree.moves[node], out[start:start + len(tree.moves[node])]))


class TreeTest(unittest.TestCase):
    def follow(self, tree, node, state):
        """Every action of the tree is legal in the rules, and every leaf pays what the rules pay."""
        actor, count, _, first = tree.rows[node]
        self.assertEqual(state.button % 2, actor)
        self.assertEqual(count, len(tree.moves[node]))
        self.assertLessEqual(count, model.MAX_ACTIONS)
        legal = state.legal_actions()
        wagers = [m for m in tree.moves[node] if type(m) is int]
        self.assertEqual(wagers, sorted(set(wagers)))
        for offset, move in enumerate(tree.moves[node]):
            child = tree.rows[first + offset]
            if move == "f":
                self.assertIn(actions.CallAction, legal)
                after = state.proceed(actions.FoldAction())
                self.assertEqual(child[:3], [actor, 0, -after.deltas[actor]])
            elif move == "k":
                action = actions.CheckAction() if actions.CheckAction in legal else actions.CallAction()
                self.assertIn(type(action), legal)
                after = state.proceed(action)
                if isinstance(after, states.TerminalState):
                    self.assertEqual(after.previous_state.stacks[0], after.previous_state.stacks[1])
                    self.assertEqual(child[:3], [2, 0, 400 - after.previous_state.stacks[0]])
                else:
                    self.follow(tree, first + offset, after)
            else:
                self.assertIn(actions.RaiseAction, legal)
                low, high = state.raise_bounds()
                self.assertTrue(low <= move <= high, (move, low, high))
                self.follow(tree, first + offset, state.proceed(actions.RaiseAction(move)))

    def test_default_tree(self):
        tree = model.Tree(10, 390)
        self.assertEqual(tree.rows[0][:2], [1, 3])
        self.assertEqual(tree.moves[0], ("k", 10, 20))
        self.assertEqual(tree.focus, 0)
        self.assertLess(len(tree.rows), 80)
        self.follow(tree, 0, river(10))

    def test_every_depth_is_legal(self):
        for paid in (2, 3, 6, 20, 77, 150, 260, 330, 390, 398, 399):
            for options in ({}, dict(bet_sizes=(.33, .75, 1.5), raise_sizes=(.5, 1.), raises=4, shove=400.),
                            dict(bet_sizes=(1.,), raises=1, shove=0.)):
                tree = model.Tree(paid, 400 - paid, **options)
                self.follow(tree, 0, river(paid))

    def test_real_lines_are_in_the_tree(self):
        rng = random.Random(25)
        seen = 0
        for trial in range(400):
            paid = rng.choice((2, 4, 9, 30, 88, 200, 351, 396))
            state, path = river(paid), []
            for _ in range(rng.randrange(1, 5)):
                legal = state.legal_actions()
                if actions.RaiseAction in legal and rng.random() < .75:
                    low, high = state.raise_bounds()
                    amount = rng.choice((low, high, rng.randint(low, high), rng.randint(low, min(high, 3 * low))))
                    action, token = actions.RaiseAction(amount), amount
                elif actions.CheckAction in legal and not path:
                    action, token = actions.CheckAction(), "k"
                else:
                    break
                state = state.proceed(action)
                path.append(token)
            tree = model.Tree(paid, 400 - paid, path)
            self.assertIsNotNone(tree.focus, (paid, path))
            self.assertEqual(tree.locate(tuple(path)), tree.focus)
            self.assertEqual(tree.rows[tree.focus][0], state.button % 2)
            self.assertEqual(model.river_line(state)[1], tuple(path))
            self.follow(tree, 0, river(paid))
            seen += len(path) > 1
        self.assertGreater(seen, 60)

    def test_an_unlisted_wager_replaces_the_nearest_size(self):
        tree = model.Tree(10, 390, (13,))
        self.assertEqual(tree.moves[0], ("k", 13, 20))
        self.assertEqual(tree.rows[tree.focus][0], 0)
        self.assertEqual(tree.moves[tree.focus][:2], ("f", "k"))
        tree = model.Tree(10, 390, ("k", 390))
        self.assertIn(390, tree.moves[tree.rows[0][3]])
        self.assertEqual(tree.moves[tree.focus], ("f", "k"))

    def test_impossible_lines_have_no_focus(self):
        for path in ((1,), ("k", "k"), (10, "k"), (10, 12), (391,), ("k", "k", 5)):
            self.assertIsNone(model.Tree(10, 390, path).focus, path)
        with self.assertRaises(ValueError):
            model.Tree(10, 380)

    def test_rooted_at_a_later_decision(self):
        rng = random.Random(26)
        for trial in range(200):
            paid = rng.choice((2, 9, 30, 88, 200, 351, 396))
            state, path = river(paid), []
            for _ in range(rng.randrange(0, 4)):
                legal = state.legal_actions()
                if actions.RaiseAction in legal and rng.random() < .8:
                    low, high = state.raise_bounds()
                    action = actions.RaiseAction(rng.choice((low, high, rng.randint(low, high))))
                    path.append(action.amount)
                elif actions.CheckAction in legal and not path:
                    action = actions.CheckAction()
                    path.append("k")
                else:
                    break
                state = state.proceed(action)
            seat = state.button % 2
            wagers = sum(type(token) is int for token in path)
            tree = model.Tree(paid, 400 - paid, start=(seat, tuple(state.pips), wagers, bool(path)))
            self.assertEqual((tree.focus, tree.rows[0][0]), (0, seat))
            self.follow(tree, 0, state)
            # The same decision inside the tree of the whole street offers the same actions.
            whole = model.Tree(paid, 400 - paid, path)
            self.assertEqual(whole.moves[whole.focus], tree.moves[0])
        for start in ((2, (0, 0), 0, False), (0, (5, 0), 1, True), (1, (0, 500), 1, True)):
            with self.assertRaises(ValueError):
                model.Tree(10, 390, start=start)
        with self.assertRaises(ValueError):
            model.Tree(10, 390, (10,), start=(1, (0, 0), 0, False))

    def test_locate(self):
        tree = model.Tree(10, 390)
        self.assertEqual(tree.locate(()), 0)
        self.assertIsNone(tree.locate((11,)))
        node = tree.locate(("k", 20))
        self.assertEqual(tree.rows[node][0], 1)
        self.assertIsNone(tree.locate(("k", "k")))


class KernelTest(unittest.TestCase):
    def labels(self, board, pair, third):
        out = (ct.c_int * 4)()
        kernel = player.kernel
        count = kernel.search_labels((ct.c_int * 6)(*ids(board)), len(board), *ids(pair), player.IDS[third], out)
        return count, list(out[:max(count, 0)])

    def beliefs(self, seat, low=0., floor=0., factors=None, board=BOARD):
        kernel = player.kernel
        kernel.search_range.argtypes = [ct.POINTER(ct.c_int), ct.c_int, ct.c_double, ct.c_double,
                                        ct.POINTER(ct.c_double), ct.POINTER(ct.c_double)]
        kernel.search_range.restype = ct.c_int
        out = (ct.c_double * 2704)()
        count = kernel.search_range((ct.c_int * 6)(*ids(board)), seat, low, floor,
                                    (ct.c_double * 20)(*(factors or [1.] * 20)), out)
        return count, list(out)

    def test_labels(self):
        count, strong = self.labels(BOARD, ["As", "Ad"], "Ah")
        self.assertEqual((count, strong), (4, [4, 4, 4, 4]))
        count, weak = self.labels(BOARD, ["7d", "3s"], "5c")
        self.assertEqual((count, weak[1:]), (4, [0, 0, 0]))
        self.assertEqual(self.labels([], ["As", "Ad"], "Ah"), (1, [4]))
        self.assertEqual(self.labels(BOARD[:4], ["Kd", "Ks"], "Ac")[0], 2)
        self.assertEqual(self.labels(BOARD, ["As", "2s"], "Ac")[0], -1)      # holds a public card
        self.assertEqual(self.labels(BOARD[:3], ["As", "Ad"], "2s")[0], -1)
        self.assertEqual(self.labels(BOARD, ["As", "Ad"], "As")[0], -1)

    def test_range_is_a_distribution_over_legal_pairs(self):
        public = set(ids(BOARD))
        for seat in (0, 1):
            for low, floor in ((0., 0.), (.6, .1), (.9, 0.)):
                count, weights = self.beliefs(seat, low, floor)
                self.assertEqual(count, 46 * 45 // 2)
                self.assertAlmostEqual(sum(weights), 1., places=12)
                for a in range(52):
                    for b in range(52):
                        legal = b < a and a not in public and b not in public
                        self.assertEqual(weights[a * 52 + b] > 0, legal)
        count, weights = self.beliefs(1)
        self.assertAlmostEqual(max(weights), 1 / 1035, places=14)      # first tosser, no model: uniform
        count, weights = self.beliefs(0, .9, 1.)
        self.assertAlmostEqual(min(w for w in weights if w), 1 / 1035, places=14)

    def test_range_follows_the_factors(self):
        factors = [1.] * 15 + [0., 0., 0., 0., 1.]
        count, weights = self.beliefs(1, factors=factors)
        kept = [i for i, w in enumerate(weights) if w]
        self.assertTrue(150 < len(kept) < 260)       # the top fifth of 1,035 pairs, ties kept whole
        for i in kept:
            a, b = divmod(i, 52)
            self.assertEqual(self.labels(BOARD, [replay.DECK[a], replay.DECK[b]], BOARD[2])[1][3], 4)
        count, mixed = self.beliefs(1, floor=.2, factors=factors)
        self.assertAlmostEqual(min(w for w in mixed if w), .2 / 1035, places=14)
        self.assertEqual(self.beliefs(1, factors=[0.] * 20)[0], 0)
        self.assertEqual(self.beliefs(2)[0], -1)
        self.assertEqual(self.beliefs(1, low=1.)[0], -1)

    def test_checked_down_value_is_the_equity_kernel(self):
        """One check each and a showdown: the value must be pot share times equity, with the
        same discard model as the existing kernel, for either seat."""
        for hand in (["As", "Kh"], ["7d", "3s"], ["Qd", "Qh"], ["5c", "3c"]):
            for seat, low in ((0, 0.), (0, .6), (1, 0.), (1, .6)):
                for paid in (2, 57, 400 - 1):
                    rows = [[1, 1, 0, 1], [0, 1, 0, 2], [2, 0, paid, 0]]
                    lows = [0., 0.]
                    lows[1 - seat] = low
                    code, out = solve(rows, hand, seat, low=lows, iterations=1)
                    self.assertEqual(code, 1)
                    share = player.equities(hand, BOARD, seat, 1, 1, low, 0., 0., reply=seat == 1)
                    self.assertAlmostEqual(out[3], paid * (2 * share - 1), places=9)
                    self.assertAlmostEqual(out[2], 0., places=9)

    def test_solution(self):
        tree = model.Tree(20, 380)
        hero = ["As", "Kh"]
        code, rough = solve(tree, hero, 1, iterations=20)
        self.assertEqual(code, 20)
        code, out = solve(tree, hero, 1, iterations=600)
        self.assertEqual(code, 600)
        self.assertLess(out[2], rough[2])
        self.assertLess(out[2], .002 * 40)            # under 0.2% of the pot
        self.assertGreaterEqual(out[2], -1e-9)
        self.assertEqual((out[4], out[5]), (1035, 1035))
        for node, (actor, count, _, _) in enumerate(tree.rows):
            total = sum(strategy(tree, out, node).values()) if count else 0.
            self.assertAlmostEqual(total, 1. if count and actor == 1 else 0., places=9)
        # The same game from the other seat has the same exploitability and the opposite owner of rows.
        code, other = solve(tree, ["7d", "3s"], 0, iterations=600)
        self.assertAlmostEqual(other[2], out[2], places=9)
        self.assertEqual(sum(strategy(tree, other, 0).values()), 0.)

    def test_the_best_and_the_worst_hand(self):
        board = ["As", "Ks", "Qs", "Js", "2d", "3c"]
        tree = model.Tree(20, 380, (40,))
        self.assertEqual(tree.rows[tree.focus][0], 0)
        code, out = solve(tree, ["Ts", "9s"], 0, board=board, iterations=300)
        plan = strategy(tree, out, tree.focus)
        self.assertLess(plan["f"], 1e-3)
        self.assertGreater(out[3], 20.)
        # This hand plays the board: it beats nothing and ties the hands that also play it.
        code, out = solve(tree, ["4h", "5d"], 0, board=["Ah", "Kd", "Qs", "Jc", "9d", "8c"], iterations=300)
        plan = strategy(tree, out, tree.focus)
        self.assertLess(plan["k"], .02)                # so it does not call a bet
        self.assertTrue(-20.001 < out[3] < -8., out[3])

    def test_clock_and_refusals(self):
        tree = model.Tree(20, 380)
        code, out = solve(tree, ["As", "Kh"], 1, iterations=5000, stop_ms=1e-6)
        self.assertEqual(code, 1)
        code, out = solve(tree, ["As", "Kh"], 1, iterations=100000, stop_ms=30., flags=0)
        self.assertTrue(1 < code < 100000)
        self.assertLess(out[1], 250.)                  # one iteration past the stop, on a busy machine
        self.assertEqual(out[2], -1.)
        self.assertEqual(solve(tree, ["As", "Ac"], 1)[0], -2)          # a public card in hand
        self.assertEqual(solve(tree, ["As", "Kh"], 2)[0], -1)
        self.assertEqual(solve(tree, ["As", "Kh"], 1, iterations=0)[0], -1)
        self.assertEqual(solve(tree, ["As", "Kh"], 1, factors=[0.] * 40)[0], -3)
        for rows in ([[2, 0, 5, 0]],                                   # no decision
                     [[1, 2, 0, 1], [2, 0, 5, 0]],                     # child out of range
                     [[1, 2, 0, 1], [2, 0, 5, 0], [0, 1, 0, 1]],       # a cycle
                     [[1, 2, 0, 1], [2, 0, 0, 0], [2, 0, 5, 0]],       # a leaf that pays nothing
                     [[1, 7, 0, 1]] + [[2, 0, 5, 0]] * 7,              # too many actions
                     [[1, 1, 0, 2], [2, 0, 5, 0], [2, 0, 5, 0]]):      # an orphan
            self.assertEqual(solve(rows, ["As", "Kh"], 1)[0], -4, rows)


class BudgetTest(unittest.TestCase):
    def budget(self, clock=60., cap=.4, hands=0, each=0.):
        """A budget at the start of a hand, after `hands` earlier hands that cost `each` seconds."""
        budget = model.Budget(8., cap)
        budget.open(clock + each * hands + 1.)        # the first hand: one second of start-up
        for left in range(hands, -1, -1):
            budget.open(clock + each * left)
        return budget

    def test_full_solve_on_a_fresh_clock(self):
        budget = self.budget()
        iterations, stop = budget.plan(1, 45, 100)
        self.assertEqual(iterations, 100)
        self.assertLessEqual(stop, 400.)
        self.assertGreater(stop, 100 * model.Budget.UNIT * 45 * 1000)
        self.assertIsNone(model.Budget(8., .4).plan(0, 45, 100))      # no clock reported yet

    def test_the_start_up_is_not_a_rate(self):
        budget = model.Budget(8., .4)
        budget.open(60.)
        budget.open(57.)                    # three seconds to import and load: once, not per hand
        self.assertEqual((budget.base, budget.counted), (0., 0))
        self.assertIsNotNone(budget.plan(1, 45, 100))
        budget.open(56.99)
        self.assertEqual(budget.counted, 1)
        self.assertAlmostEqual(budget.base, .01)

    def test_skips_when_the_clock_is_short(self):
        self.assertIsNone(self.budget(7.9).plan(990, 45, 100))
        slow = self.budget(20., hands=100, each=.4)         # 40 s gone in 100 hands
        self.assertIsNone(slow.plan(101, 45, 100))
        self.assertIsNotNone(slow.plan(999, 45, 100))       # but the last hand can have it

    def test_search_time_is_not_counted_as_the_rest(self):
        budget = self.budget()
        budget.charge(.3)
        budget.open(59.69)                   # .31 s gone, .3 of it inside the search
        self.assertAlmostEqual(budget.base, .01)
        self.assertAlmostEqual(budget.spent, .3)
        self.assertEqual(budget.in_hand, 0.)

    def test_fewer_iterations_before_none(self):
        budget = self.budget()
        budget.unit = 100e-6            # a slow machine: 4.5 ms an iteration on 45 nodes
        iterations, stop = budget.plan(1, 45, 100)
        self.assertTrue(model.FEWEST <= iterations < 100)
        self.assertLessEqual(stop, 400.)
        budget.unit = 2e-3
        self.assertIsNone(budget.plan(1, 45, 100))

    def test_one_bad_measurement_does_not_end_the_search(self):
        budget = self.budget()
        budget.record(150., 1, 40)               # the process lost the processor: 3,750 us per iteration-node
        self.assertLessEqual(budget.unit, 1.4 * model.Budget.UNIT + 1e-12)
        self.assertIsNotNone(budget.plan(10, 40, 100))
        for _ in range(40):                      # a machine that really is that slow is believed in the end
            budget.record(150., 1, 40)
        self.assertIsNone(budget.plan(10, 40, 100))
        for _ in range(150):                     # and skipped solves let it try again later
            if budget.plan(10, 40, 100):
                break
        else:
            self.fail("the search never tried again")

    def test_whole_matches_keep_the_margin(self):
        """Simulated matches where the rest of the bot and the machine cost more than assumed,
        every hand wants one or two solves and the match never locks. The clock must end
        with most of the margin, and a normal machine must still solve."""
        for base, eager, true, startup in ((.003, 1, 16e-6, .3), (.003, 2, 16e-6, .3), (.012, 1, 20e-6, 1.),
                                           (.036, 1, 60e-6, 3.), (.036, 2, 60e-6, 1.), (.012, 2, 400e-6, 1.),
                                           (.050, 1, 20e-6, 1.), (.003, 1, 80e-6, 2.)):
            budget = model.Budget(8., .4)
            clock, solved, full = 60., 0, 0
            for played in range(1000):
                budget.open(clock)
                clock -= base + (startup if not played else 0.)
                for _ in range(eager):
                    plan = budget.plan(played, 45, 100)
                    if plan is None:
                        continue
                    # The kernel stops at the first iteration past its hard stop.
                    done = min(plan[0], int(plan[1] / 1000 / (true * 45)) + 1)
                    kernel = done * true * 45 + .001
                    budget.charge(kernel + .0005)
                    clock -= kernel + .0008
                    budget.record(1000 * kernel, done, 45)
                    solved += 1
                    full += done == 100
            self.assertGreater(clock, 6. if base < .05 else 0., (base, eager, true, solved))
            if true < 30e-6 and base < .02:
                self.assertGreater(solved, 300, (base, eager, true))
            if (base, eager, true) == (.003, 1, 16e-6):
                self.assertGreater(full, 200)


class LinesTest(unittest.TestCase):
    def test_own_counts_replace_the_prior(self):
        from belief22.model import Event
        own, theirs = model.Lines(player.kernel, player.IDS, own=True), model.Lines(player.kernel, player.IDS)
        bet = Event(4, "medium", 0., True, 0, False)
        check = bet._replace(move="check")
        forced = Event(5, "check", 0., False, 0, False)
        before = own.likelihood(bet, 4)
        self.assertEqual(before, theirs.likelihood(bet, 4))
        self.assertAlmostEqual(sum(own.likelihood(bet._replace(move=m), 2)
                                   for m in ("check", "small", "medium", "large")), 1.)
        for _ in range(60):
            own.observe([bet, forced], [0, 4, 4])
            own.observe([check, forced], [0, 0, 0])
        self.assertGreater(own.likelihood(bet, 4), .8)
        self.assertLess(own.likelihood(bet, 0), before)
        self.assertEqual(own.likelihood(forced, 3), 1.)
        self.assertEqual(own.actions, {"medium": 60, "check": 60})
        self.assertFalse(own.shown or own.actual)
        theirs.observe([bet], None)
        self.assertEqual(theirs.actual[model.context(bet), "total"], 1)
        self.assertFalse(theirs.shown)
        theirs.observe([bet], [0, 4])
        self.assertEqual(theirs.shown[model.context(bet), 4, "medium"], 1)
        factors = list(own.factors([bet]))
        self.assertEqual(len(factors), 20)
        self.assertEqual(factors[:5] + factors[10:], [1.] * 15)
        self.assertEqual(max(factors[5:10]), factors[9])


class PlayerTest(unittest.TestCase):
    def closed_loop(self, mode, hands, seed):
        """Hero against replay24's scripted bettor on the stand-in rules. Returns the hero."""
        hero = player.Player(mode=mode, seed=seed)
        villain = replay.Sizer(player, actions, seed + 1000)
        bankroll = 0
        for n in range(hands):
            seat, cards = n % 2, replay.deal(seed, n)
            game = states.GameState(bankroll, 60., n + 1)
            state = states.RoundState(0, 0, [1, 2], [399, 398], [cards[:3], cards[3:6]], [], None)
            hero.handle_new_round(game, replay.view(state, seat), seat)
            while True:
                actor = state.button % 2
                action = (hero.get_action(game, replay.view(state, seat), seat) if actor == seat
                          else villain.act(state, actor))
                self.assertTrue(replay.legal(state, action, actions), (n, state.street, action))
                after = replay.advance(state, action, cards, states)
                if isinstance(after, states.TerminalState):
                    last = after.previous_state
                    deltas, shown = replay.settle(player, last, after)
                    break
                state = after
            hero.handle_round_over(game, states.TerminalState(deltas, replay.view(last, seat, shown)), seat)
            bankroll += deltas[seat]
        return hero

    def test_default_has_no_search(self):
        self.assertIsNone(player.Player(mode="match", seed=1).search)
        self.assertEqual(player.SEARCH, {"search": "match", "search-candidate": "candidate"})

    def test_the_default_searches_only_when_facing_a_wager(self):
        self.assertEqual(model.options({})["scope"], "facing")
        os.environ["RIFFLE_SEARCH_TIMED"] = "0"
        try:
            tally = self.closed_loop("search", 240, 2501).search.summary()
        finally:
            del os.environ["RIFFLE_SEARCH_TIMED"]
        self.assertGreater(tally["solves"], 8)
        self.assertGreater(tally["out_of_scope"], 8)
        self.assertEqual(tally["solves"], tally["played"])           # nothing to reuse: one facing decision, one solve
        self.assertEqual({kind.split(">")[0] for kind in tally["swaps"]} - {"call", "fold", "raise"}, set())
        self.assertEqual(tally.get("errors", 0), 0)

    def test_closed_loop_is_legal_and_solves(self):
        os.environ.update(RIFFLE_SEARCH_TIMED="0", RIFFLE_SEARCH_SCOPE="all")
        try:
            hero = self.closed_loop("search", 240, 2501)
        finally:
            del os.environ["RIFFLE_SEARCH_TIMED"], os.environ["RIFFLE_SEARCH_SCOPE"]
        tally = hero.search.summary()
        self.assertGreater(tally["solves"], 20)
        self.assertGreater(tally["played"], 20)
        self.assertGreater(tally["changed"], 0)
        self.assertGreaterEqual(tally["decisions"], tally["played"])
        for name in ("errors", "unmapped", "no_time", "cut_short"):
            self.assertEqual(tally.get(name, 0), 0, name)
        self.assertEqual(tally["iterations"], 100 * tally["solves"])
        self.assertGreater(sum(tally["own_actions"].values()), 200)
        self.assertGreater(sum(tally["their_actions"].values()), 200)
        self.assertEqual(sum(tally["swaps"].values()), tally["played"])
        self.assertEqual(sum(n for n, _ in tally["hands"].values()), 240)
        self.assertEqual(sum(n for kind, n in tally["swaps"].items() if kind.split(">")[0] != kind.split(">")[1])
                         <= tally["changed"], True)

    def test_scope(self):
        os.environ["RIFFLE_SEARCH_TIMED"] = "0"
        try:
            totals = {}
            for scope in ("all", "facing", "open"):
                os.environ["RIFFLE_SEARCH_SCOPE"] = scope
                totals[scope] = self.closed_loop("search", 80, 2504).search.summary()
        finally:
            del os.environ["RIFFLE_SEARCH_TIMED"], os.environ["RIFFLE_SEARCH_SCOPE"]
        self.assertFalse(any(kind.startswith("check>") for kind in totals["facing"]["swaps"]))
        self.assertTrue(all(kind.startswith(("check>", "raise>")) for kind in totals["open"]["swaps"]))
        self.assertGreater(totals["facing"]["out_of_scope"], 0)
        self.assertGreater(totals["open"]["out_of_scope"], 0)
        self.assertNotIn("out_of_scope", totals["all"])

    def test_rooted_at_the_node(self):
        os.environ.update(RIFFLE_SEARCH_TIMED="0", RIFFLE_SEARCH_ROOT="node", RIFFLE_SEARCH_SCOPE="all")
        try:
            hero = self.closed_loop("search", 160, 2505)
        finally:
            del os.environ["RIFFLE_SEARCH_TIMED"], os.environ["RIFFLE_SEARCH_ROOT"], os.environ["RIFFLE_SEARCH_SCOPE"]
        tally = hero.search.summary()
        self.assertGreater(tally["solves"], 15)
        self.assertEqual(tally["solves"], tally["played"])       # one solve per decision, none reused
        for name in ("errors", "unmapped", "reused"):
            self.assertEqual(tally.get(name, 0), 0, name)

    def test_timed_closed_loop(self):
        hero = self.closed_loop("search", 240, 2503)
        tally = hero.search.summary()
        self.assertGreater(tally["solves"], 8)
        self.assertEqual(tally.get("errors", 0), 0)
        self.assertGreaterEqual(tally["iterations"], tally["solves"])

    def test_only_river_decisions_change(self):
        """Open loop on the recorded hands. Off the river, under a locked lead and on the last
        hand the search hands back the very action it was given."""
        head, fixture, _ = replay.load_fixture(CODE / "replay24" / "fixture.ndjson")
        seen, original = [], model.Search.act

        def spy(search, game_state, state, active, base, low, locked, remaining):
            answer = original(search, game_state, state, active, base, low, locked, remaining)
            seen.append((state.street, locked, remaining, answer is base))
            return answer

        model.Search.act = spy
        try:
            env = {"RIFFLE_SEARCH_TIMED": "0"}
            found, report = replay.run_path(player, actions, states, fixture, "search", env, head["seed"])
            again, _ = replay.run_path(player, actions, states, fixture, "search", env, head["seed"])
        finally:
            model.Search.act = original
        self.assertEqual(report["illegal"], 0)
        self.assertEqual(report["decisions"], head_decisions(fixture))
        self.assertEqual(len(seen), 2 * report["decisions"])
        self.assertTrue(all(same for street, locked, remaining, same in seen
                            if street != 6 or locked or remaining <= 1))
        self.assertGreater(sum(not same for *_, same in seen), 20)
        self.assertEqual(again, found)             # the same seed plays the same actions
        base, _ = replay.run_path(player, actions, states, fixture, "match", {}, head["seed"])
        gaps = replay.differing(found, base)["by_street"]
        self.assertGreater(gaps["6"][1], 0)

    def test_switches(self):
        self.assertEqual(model.options({})["iterations"], 100)
        chosen = model.options({"RIFFLE_SEARCH_BETS": "1,0.33", "RIFFLE_SEARCH_MIN_POT": "40"})
        self.assertEqual((chosen["bet_sizes"], chosen["min_pot"]), ((.33, 1.), 40))
        for bad in ({"RIFFLE_SEARCH_ITERATIONS": "3"}, {"RIFFLE_SEARCH_BETS": "0"}, {"RIFFLE_SEARCH_FLOOR": "2"},
                    {"RIFFLE_SEARCH_BETS": "1,2,3,4"}, {"RIFFLE_SEARCH_SCOPE": "river"},
                    {"RIFFLE_SEARCH_ROOT": "flop"}):
            with self.assertRaises(ValueError):
                model.options(bad)

    def test_short_match_in_the_pinned_engine(self):
        if CACHE is None:
            self.skipTest("needs a sources.py cache directory")
        from sources import prepare
        root = scratch / "engine"
        root.mkdir()
        prepare(CACHE, ["1"], stage=root)
        match.build(root, ["search"])
        (root / "measure").touch()
        sys.path.insert(0, str(root / "0"))
        import engine
        hands, engine.NUM_ROUNDS = engine.NUM_ROUNDS, 150
        # Lead protection off so that all 150 hands are played and the river is reached often.
        os.environ.update(RIFFLE_SEARCH_MEASURE="1", RIFFLE_LEAD_PROTECTION="0")
        try:
            for seat in (0, 1):
                row = match.play(engine, root, "1", "search", 2502, seat)
                tally = json.loads((root / "metrics.json").read_text())["search"]
                self.assertGreater(tally["solves"], 5)
                self.assertNotIn("error", tally)
                self.assertLess(row["seconds"][0], 30.)
                if tally["iterations"] == 100 * tally["solves"]:      # every solve had the time it asked for
                    self.assertLess(tally["exploitability_of_pot"]["median"], .01)
        finally:
            engine.NUM_ROUNDS = hands
            del os.environ["RIFFLE_SEARCH_MEASURE"], os.environ["RIFFLE_LEAD_PROTECTION"]


if __name__ == "__main__":
    if len(sys.argv) > 1 and Path(sys.argv[1]).is_dir():
        CACHE = Path(sys.argv.pop(1))
    unittest.main()
