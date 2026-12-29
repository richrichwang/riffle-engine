"""Offline unit checks. Use the same pinned fixture cache as match.py."""
import itertools
from pathlib import Path
import random
import sys
import tempfile
import unittest

import eval7

from fixtures import prepare
from match import build
from report import audit


class TestRiver(unittest.TestCase):
    def test_terminal(self):
        cards = "Ah Qh 2s 3c 6d".split()
        self.assertFalse(terminal(cards[:4]))
        self.assertFalse(terminal(cards))
        self.assertFalse(terminal(cards + ["5h"]))
        self.assertTrue(terminal(cards + ["5h", "6s"]))

    def test_out_of_turn(self):
        for invalid in (["Kd"], ["2d", "Ks"], "2d 3h 4d 5c 6s 7d".split()):
            with self.assertRaises(ValueError):
                calc.equity(["Ad", "Kd"], invalid, 7)
        with self.assertRaises(ValueError):
            calc.equity(["Ad", "Kd"], ["Ad", "Qc", "Ac"], 7)

    def test_nuts_and_board_tie(self):
        self.assertEqual(calc.equity(["Ac", "Kc"], "Tc Jc Qc 5d 7s".split(), 9), 1.)
        self.assertEqual(calc.equity(["Ah", "Kd"], "Tc Jc Qc Kc Ac".split(), 3), .5)

    def test_blockers(self):
        hand, board = ["Ad", "Jh"], "Ac 9h 7h 8s 5c".split()
        free = sorted(set(IDS) - set(hand + board))
        fixed = eval7.evaluate(list(map(eval7.Card, hand + board)))
        shares = []
        for holes in itertools.combinations(free, 2):
            opp = eval7.evaluate(list(map(eval7.Card, board + list(holes))))
            shares.append(1 if fixed > opp else .5 if fixed == opp else 0)
        self.assertAlmostEqual(calc.equity(hand, board, 9), sum(shares) / len(shares))

    def test_rank_all_suits(self):
        double_flush = "Td Jd Qd Kd Ad Ah Qh 2h 5h 7h".split()
        self.assertEqual(calc.rank(double_flush), calc.rank(double_flush[:5]))
        rng = random.Random(120)
        for n in range(7, 13):
            for _ in range(8):
                cards = rng.sample(list(IDS), n)
                best = max(itertools.combinations(cards, 5),
                           key=lambda x: eval7.evaluate(list(map(eval7.Card, x))))
                self.assertEqual(calc.rank(cards), calc.rank(best))

    def test_red_runout(self):
        args = (["Ad", "2d"], "2c 3c 5s 7s 9h Th 3d".split(), 51, .1, .6)
        eq = calc.equity(*args)
        self.assertGreater(eq, 0)
        self.assertLess(eq, 1)
        self.assertEqual(eq, calc.equity(*args))

    def test_blind_budget(self):
        for seat in range(2):
            for n in range(1, 1001):
                total = sum(1 + (i + seat) % 2 for i in range(n))
                self.assertEqual(blinds_left(n, seat), total)

    def test_lock(self):
        state = RoundState(0, 0, [1, 2], [399, 398], [["Ac", "Ad"], []], [], None)
        for mode, money, lock in [("match", 1, False), ("match", 2, True), ("chips", 2, False)]:
            bot = Riffle(binary, mode, 71)
            game = GameState(money, 30., 1000)
            bot.handle_new_round(game, state, 0)
            self.assertEqual(bot.lock, lock)
            self.assertEqual(isinstance(bot.get_action(game, state, 0), FoldAction), lock)

    def test_log(self):
        row = dict(seed=1, mode="match", seat=0, deals="0"*64, hands=1000, chips=120,
                   seconds=[.1, .2], rank_mismatches=0, showdowns=7, actions=[{"F": 993}, {}])
        other = dict(row, seat=1)
        audit([row, other])
        for cases in ([row], [row, row], [row, dict(other, deals="1"*64)],
                      [row, dict(other, hands=999)], [row, dict(other, seconds=[30., 1.])]):
            with self.assertRaises(ValueError):
                audit(cases)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        prepare(Path(sys.argv.pop(1)), stage=root)
        build(root)
        sys.path.insert(0, str(root / "0/python_skeleton"))
        from adapter import IDS, Evaluator, Riffle, blinds_left, terminal
        from skeleton.actions import FoldAction
        from skeleton.states import GameState, RoundState
        binary = root / "river.so"
        calc = Evaluator(binary)
        unittest.main()
