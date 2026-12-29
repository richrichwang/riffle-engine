"""Offline kernel, legal-action, deal replay and statistics checks."""

import ctypes as ct
import hashlib
import json
import random
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

from report import summarize
from sources import verify

CACHE = Path(sys.argv.pop(1)).resolve()
verify(CACHE)
sys.path.insert(0, str(CACHE / "engine/python_skeleton"))
import eval7
from skeleton.actions import BidAction, CheckAction, FoldAction

from player import IDS, Player


class Checks(unittest.TestCase):
    def setUp(self):
        self.policy = Player(CACHE / "auction.so", 1337)
        self.policy.handle_new_round(SimpleNamespace(bankroll=0, round_num=1), None, 0)

    def test_lock_handles_free_flop_bid(self):
        for seat in (0, 1):
            game = SimpleNamespace(bankroll=1 + seat, round_num=1000)
            self.policy.handle_new_round(game, None, seat)
            self.assertFalse(self.policy.lock)
            game.bankroll += 1
            self.policy.handle_new_round(game, None, seat)
            self.assertTrue(self.policy.lock)
            for action in (BidAction(0), FoldAction(), CheckAction()):
                state = SimpleNamespace(legal_actions=lambda action=action: {type(action)})
                self.assertEqual(self.policy.get_action(game, state, seat), action)

    def test_equity(self):
        equity = self.policy.equity
        with self.assertRaises(ValueError):
            equity(["2h", "2h"], [], 2, False)
        royal = ["Th", "Jh", "Qh", "Kh", "Ah"]
        self.assertEqual(equity(["2s", "7c"], royal, 3, False), [0.5, 0.5])
        self.assertEqual(equity(["Th", "2s", "9c"], ["7d"] + royal[1:], 2, False), [1.0, 1.0])
        win, lose = equity(["4d", "7h"], ["As", "6c", "2s"], 2, True)
        self.assertTrue(0 < lose < win < 1)

    def test_rank(self):
        rng = random.Random(1488)
        ids = list(IDS)
        kernel = ct.CDLL(str(CACHE / "auction.so")).hand_rank

        def scores(cards):
            values = [IDS[c] for c in cards]
            return (
                kernel((ct.c_int * 8)(*values), len(values)),
                eval7.evaluate([eval7.Card(c) for c in cards]),
            )

        for _ in range(4000):
            cards = rng.sample(ids, 11)
            x, y = scores(cards[:8]), scores(cards[:5] + cards[8:])
            self.assertEqual((x[0] > y[0], x[0] == y[0]), (x[1] > y[1], x[1] == y[1]))

    def test_seat_checks(self):
        base = {
            "hands": 1000,
            "chips": 120,
            "deals": "a",
            "seed": 1,
            "seat": 0,
            "seconds": [2, 3],
            "auctions": 0,
        }
        other = dict(base, seat=1, chips=-40)
        good = summarize([base, other])
        self.assertEqual(good["bb100"], 2.0)
        self.assertEqual(good["matchWDL"], [1, 0, 1])
        self.assertEqual(good["pairWDL"], [1, 0, 0])
        for bad in (
            [base],
            [base, base],
            [base, dict(other, deals="b")],
            [base, dict(other, seconds=[1, 32])],
        ):
            with self.assertRaises(ValueError):
                summarize(bad)

    def test_deal_fingerprints(self):
        rows = Path(__file__).resolve().parents[3] / "research/solver/champions14modern.ndjson"
        if not rows.is_file():
            self.skipTest("No published records")
        inputs = [json.loads(line) for line in rows.read_text().splitlines()]
        summarize(inputs)
        for row in inputs[::2]:
            random.seed(row["seed"])
            digest = hashlib.sha256()
            for _ in range(row["hands"]):
                deck = eval7.Deck()
                deck.shuffle()
                sequence = "|".join(
                    "dealt [" + " ".join(map(str, deck.deal(2))) + "]" for _ in range(2)
                )
                digest.update(sequence.encode())
            self.assertEqual(digest.hexdigest(), row["deals"])


if __name__ == "__main__":
    unittest.main()
