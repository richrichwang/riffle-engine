"""Regression suite for the MIT bot. Run directly with a sources.py cache directory."""

import ctypes as ct
from itertools import combinations
import os
from pathlib import Path
import random
import sys
import tempfile
import unittest

import pkrbot

from match import build, commitment
from sources import prepare


def setUpModule():
    global player, RoundState, GameState, TerminalState
    scratch = tempfile.TemporaryDirectory()
    unittest.addModuleCleanup(scratch.cleanup)
    root = Path(scratch.name)
    prepare(Path(sys.argv[1]), [], stage=root)
    build(root)
    os.environ["RIFFLE_KERNEL"] = str(root / "equity.so")
    sys.path.insert(0, str(root / "0/python_skeleton"))
    import player
    from skeleton.states import RoundState, GameState, TerminalState
    player.kernel.hand_rank.argtypes = [ct.POINTER(ct.c_int), ct.c_int]
    player.kernel.hand_rank.restype = ct.c_int


class EngineTest(unittest.TestCase):
    def test_rank(self):
        # Assert the complete order including ties, not just category agreement.
        cards = list(player.IDS)
        deck = [pkrbot.Card(c) for c in cards]
        rng = random.Random(141)
        for size in (6, 7, 8):
            scores = {}
            for _ in range(20000):
                ids = rng.sample(range(52), size)
                ref = pkrbot.evaluate([deck[c] for c in ids])
                ours = player.kernel.hand_rank((ct.c_int * size)(*ids), size)
                self.assertEqual(scores.setdefault(ref, ours), ours,
                                 " ".join(cards[c] for c in ids))
            ordered = [scores[key] for key in sorted(scores)]
            self.assertEqual(ordered, sorted(set(ordered)))

    def test_rank_edges(self):
        def category(s):
            ids = [player.IDS[c] for c in s.split()]
            return player.kernel.hand_rank((ct.c_int * 8)(*ids), len(ids)) >> 20

        self.assertEqual(category("Ac 2c 3c 4c 5c 6h 6d 6s"), 8)
        self.assertEqual(category("Ac Ad Ah As 2c 2d 2h 2s"), 7)
        self.assertEqual(category("Ac Ad Ah 2h 2c 7h Jh 8h"), 6)
        self.assertEqual(category("Ac Ad Ah 2h 2c 2d Jh 8h"), 6)
        self.assertEqual(category("Ac Ad 2h 2c Jh Jc 8h 8c"), 2)

    def test_exact_river(self):
        rng = random.Random(106)
        deck = {card: pkrbot.Card(card) for card in player.IDS}
        for _ in range(20):
            shown = rng.sample(list(deck), 8)
            hero, board = shown[:2], shown[2:]
            rank = pkrbot.evaluate([deck[c] for c in shown])
            public = [deck[c] for c in board]
            credit = 0
            for a, b in combinations([deck[c] for c in deck if c not in shown], 2):
                other = pkrbot.evaluate(public + [a, b])
                credit += (rank > other) + .5 * (rank == other)
            for seed in (0, 7):
                got = player.equities(hero, board, 0, seed, 1, 0., 0., 0.)
                self.assertAlmostEqual(got, credit / 946)

    def test_discard(self):
        hand = ["Ac", "7s", "8s"]
        for seat, public in [(1, ["6s", "5s"]), (0, ["6s", "5s", "2d"])]:
            def evaluate(h):
                return player.equities(h, public, seat, 11, 8000, .65, .2, 0.)
            values = evaluate(hand)
            self.assertEqual(values, list(reversed(evaluate(hand[::-1]))))
            self.assertTrue(all(0. <= x <= 1. for x in values))
            self.assertGreater(max(values) - min(values), .01)
            self.assertEqual(values.index(max(values)), 0)  # Release the ace, protect both spades.
        with self.assertRaises(ValueError):
            player.equities(["Ac", "Ac", "4s"], [], 0, 1, 2, 0., 0., 0.)

    def test_lock(self):
        for seat in (0, 1):
            for count in range(1, 1001):
                self.assertEqual(player.blinds_left(count, seat),
                                 sum(1 + (seat + i) % 2 for i in range(count)))
            p = player.Player(seed=111)
            stacks, cards = [399, 398], [[], []]
            cards[seat] = ["5s", "3h", "9h"]
            state = RoundState(seat, 0, [1, 2], stacks, cards, [], None)
            p.handle_new_round(GameState(1 + seat, 60., 1000), state, seat)
            self.assertFalse(p.lock)
            game = GameState(2 + seat, 60., 1000)
            p.handle_new_round(game, state, seat)
            self.assertTrue(p.lock)
            self.assertIsInstance(p.get_action(game, state, seat), player.FoldAction)
            forced = RoundState(seat, 2 if seat == 0 else 3, [0, 0], stacks,
                                cards, ["7c", "2c"], None)
            self.assertIsInstance(p.get_action(game, forced, seat), player.CheckAction)

    def test_toss_owner(self):
        for seat in (0, 1):
            p = player.Player(seed=111)
            game = GameState(0, 60., 1)
            state = RoundState(2, 6, [0, 0], [390, 390], [["4d", "5d"], ["8h", "8d"]],
                               ["Jc", "Th", "2c", "Ac", "2s", "3h"], None)
            p.handle_new_round(game, state, seat)
            p.handle_round_over(game, TerminalState([10, -10], state), seat)
            self.assertEqual(p.low_seen, 5 + int(seat == 0))
            self.assertEqual(p.revealed, 9)

    def test_commitment(self):
        state = RoundState(1, 5, [120, 30], [200, 290], [[], ["4d", "5d"]],
                           ["Jc", "Th", "2c", "Ac", "2s"], None)
        self.assertEqual(commitment(player, state, player.CallAction()), "5-call")
        self.assertEqual(commitment(player, state, player.RaiseAction(210)), "5-raise")
        self.assertIsNone(commitment(player, state, player.FoldAction()))
        less = state._replace(pips=[119, 30], stacks=[201, 290])
        self.assertIsNone(commitment(player, less, player.CallAction()))

    def test_bounds_and_information(self):
        # A straight flush against every live hand. A short stack forces a
        # smaller raise than the policy's desired pot fraction.
        game = GameState(0, 60., 1)
        state = RoundState(1, 6, [0, 0], [13, 13], [[], ["As", "Ks"]],
                           ["Qs", "Js", "Ts", "2c", "3d", "4c"], None)
        agent = player.Player(seed=91)
        agent.handle_new_round(game, state, 1)
        self.assertEqual(agent.get_action(game, state, 1), player.RaiseAction(13))
        facing = state._replace(pips=[13, 0], stacks=[0, 13])
        self.assertIsInstance(agent.get_action(game, facing, 1), player.CallAction)
        agent.handle_round_over(game, TerminalState([13, -13], facing), 1)
        self.assertEqual(agent.revealed, 8)  # Unseen cards never update the discard model.

    def test_guard(self):
        from unittest.mock import patch
        game = GameState(0, 60., 1)
        # A 340-chip shove into a pot of 120. Raw odds are 42.5 percent.
        state = RoundState(2, 6, [0, 340], [340, 0], [["Ac", "Kh"], []],
                           ["Qd", "Js", "Td", "2c", "3d", "4c"], None)

        def respond(mode, shown_share, equity):
            agent = player.Player(mode=mode, seed=41)
            agent.showdown_sum = agent.showdown_count * shown_share
            agent.handle_new_round(game, state, 0)
            with patch.object(player, "equities", return_value=equity):
                return agent.get_action(game, state, 0)

        self.assertIsInstance(respond("chips", .64, .54), player.CallAction)
        self.assertIsInstance(respond("guard", .64, .54), player.FoldAction)
        self.assertIsInstance(respond("guard", .52, .54), player.CallAction)
        self.assertIsInstance(respond("guard", .64, .90), player.CallAction)


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0]], verbosity=2)
