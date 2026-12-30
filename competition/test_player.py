"""Regression suite for the MIT bot. Run directly with a sources.py cache directory."""

import ctypes as ct
from itertools import combinations, permutations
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
    build(root, ["line", "selective"])
    os.environ["RIFFLE_KERNEL"] = str(root / "equity.so")
    sys.path.insert(0, str(root / "0/python_skeleton"))
    import player
    from skeleton.states import RoundState, GameState, TerminalState
    player.kernel.hand_rank.argtypes = [ct.POINTER(ct.c_int), ct.c_int]
    player.kernel.hand_rank.restype = ct.c_int
    player.kernel.reply_distribution.argtypes = [
        ct.POINTER(ct.c_int), ct.POINTER(ct.c_int), ct.c_double, ct.POINTER(ct.c_double)
    ]
    player.kernel.reply_distribution.restype = None


def reply_distribution(hand, visible, low):
    triple = ct.c_int * 3
    result = (ct.c_double * 3)()
    player.kernel.reply_distribution(triple(*(player.IDS[c] for c in hand)),
                                     triple(*(player.IDS[c] for c in visible)), low, result)
    return list(result)


class EngineTest(unittest.TestCase):
    def test_visible_line_without_phantom_checks(self):
        from belief22.model import history
        s = RoundState(0, 0, [1, 2], [399, 398], [["Ah","2h","4d"], ["Kh","3c","8h"]], [], None)
        for move in (player.CallAction(), player.RaiseAction(8), player.RaiseAction(30), player.CallAction()):
            s = s.proceed(move)
        s = s._replace(board=["8s","3d"])
        for move in (player.DiscardAction(1), player.CheckAction(), player.DiscardAction(1),
                     player.CheckAction(), player.CheckAction(), player.RaiseAction(18),
                     player.CallAction()):
            s = s.proceed(move)
        s = s._replace(board=s.board + ["Qc"])
        s = s.proceed(player.CheckAction()).proceed(player.CheckAction())
        s = s._replace(board=s.board + ["Jh"])
        s = s.proceed(player.RaiseAction(36))
        events = history(s,0)
        self.assertEqual([(e.street, e.move) for e in events],
                         [(0,"large"),(0,"call"),(4,"check"),(4,"call"),(5,"check"),(6,"small")])
        self.assertEqual([(e.street, e.move) for e in history(s,1)],
                         [(0,"call"),(0,"large"),(4,"small"),(5,"check")])
        self.assertEqual(history(s,1)[2].checked_to, True)
        self.assertEqual(events[1].depth, 2)
        end = s.proceed(player.CallAction())
        self.assertEqual(history(end.previous_state,0,True,True), events)
        theirs = history(end.previous_state,1,True,True)
        self.assertEqual(theirs[-1].move, "call")
        self.assertAlmostEqual(theirs[-1].price, 36/168)
        self.assertEqual(history(s,1,True,False)[-1].move, 'fold')

    def test_belief_exact_river_no_hidden_access(self):
        from belief22.model import Belief
        from math import fsum
        model = Belief(player.kernel,player.IDS)
        hand = ["As","Kh"]
        public = ["2s","Th","Ac","Qc","6h","4d"]
        state = RoundState(2, 6, [0,0], [370,370], [hand,[]], public, None)

        def rank(cards):
            return pkrbot.evaluate([pkrbot.Card(c) for c in cards])

        ours = rank(hand+public)
        expected = [0.,0.,0.]
        for a,b in combinations([c for c in player.IDS if c not in hand+public],2):
            theirs = rank(public+[a,b])
            expected[0 if ours>theirs else 1 if ours==theirs else 2] += 1/946
        out, posterior = model.range_at(state,0,0.,41)
        for a,b in zip(out,expected):
            self.assertAlmostEqual(a,b,places=12)
        self.assertAlmostEqual(fsum(posterior),1.)
        self.assertEqual(sum(w>0 for w in posterior),946)
        for i,w in enumerate(posterior):
            a,b = divmod(i,52)
            dead = {player.IDS[c] for c in hand+public}
            self.assertAlmostEqual(w, 1/946 if a>b and a not in dead and b not in dead else 0.)
        trick = state._replace(hands=[hand,["Ad","2h"]])
        out2, posterior2 = model.range_at(trick,0,0.,1234)
        self.assertEqual(list(posterior), list(posterior2))
        self.assertEqual(out,out2)
        with self.assertRaises(ValueError):
            model.range_at(state._replace(board=public[:-1]+[hand[0]]),0,.5,4)
        with self.assertRaises(ValueError):
            model.range_at(state,0,1.,4)

    def test_belief_prior_and_opponent_tilt(self):
        from belief22.model import Belief
        model = Belief(player.kernel,player.IDS)
        # Same river, opponent can check or bet first. Their bet should
        # add more weight to stronger holdings than a check does.
        state = RoundState(1,6,[0,0],[350,350],[["Ah","9s"],[]],
                           ["2s","Th","Ac","Qc","6h","4d"], None)
        paused = state.proceed(player.CheckAction())
        push = state.proceed(player.RaiseAction(180))
        a,_ = model.range_at(paused,0,.4,1)
        b,_ = model.range_at(push,0,.4,1)
        self.assertGreater(a[0],b[0])
        before = model.range_at(push,0,.4,1)[0]
        model.learn(push,0)  # We folded. Opponent still hidden.
        self.assertEqual(model.n_reveals,0)
        self.assertEqual(model.shown,{})
        # This opening bet was made from a position without a call price.
        self.assertEqual(before,model.range_at(push,0,.4,1)[0])
        called = push.proceed(player.CallAction()).previous_state
        reveal = called._replace(hands=[state.hands[0],["Ad","As"]])
        origlow = 1.5*5/8-.5
        _, posterior = model.range_at(push,0,origlow,1)
        pair = 52*player.IDS["As"]+player.IDS["Ad"]
        import math
        model.learn(reveal,0)
        self.assertAlmostEqual(model.line_bits,-math.log2(posterior[pair]))
        self.assertEqual(model.n_reveals,1)
        self.assertEqual(model.actions['large'],2)
        self.assertLess(model.range_at(push,0,.4,1)[0][0],before[0])
        # When the opponent replied second, the prior matches the
        # existing conditional discard model if there are no bets.
        swap = state._replace(hands=[[],state.hands[0]])
        result, posterior = model.range_at(swap,1,.4,1)
        self.assertAlmostEqual(result[0]+result[1]*.5,
                               player.equities(state.hands[0],state.board,1,7,1,.4,0,0,reply=True))
        self.assertAlmostEqual(sum(posterior),1.)

    def test_line_ties_and_horizon(self):
        from belief22.model import Belief, Horizon, value
        model = Belief(player.kernel,player.IDS)
        state = RoundState(2,6,[0,350],[350,0],[["Ad","Kh"],[]],
                           ["As","Ks","Qs","Js","Ts","8c"], None)
        result,_ = model.range_at(state,0,.4,8)
        self.assertAlmostEqual(result[1],1.)
        h = Horizon()
        # Tie returns zero net. A fold here leaves the bot down 50.
        self.assertIsInstance(h.choose(state,0,12,1,result,player.FoldAction()),player.CallAction)
        self.assertIsInstance(h.choose(state,0,60,1,(.95,0,.05),player.CallAction()),player.FoldAction)
        self.assertIsInstance(h.choose(state,0,-220,1,(.01,0,.99),player.FoldAction()),player.CallAction)
        self.assertIsInstance(h.choose(state,0,-500,1,(.95,0,.05),player.FoldAction()),player.FoldAction)
        self.assertIsInstance(h.choose(state,0,100,7,(.91,0,.09),player.CallAction()),player.FoldAction)
        # With hundreds of hands left, the same call has a positive value.
        self.assertIsInstance(h.choose(state,0,100,900,(.91,0,.09),player.CallAction()),player.CallAction)
        # A non-closing call on an earlier street has no such guarantee.
        open_turn = state._replace(street=5, pips=[0,20], stacks=[350,330])
        self.assertIsInstance(h.choose(open_turn,0,60,1,(0.,0.,1.),player.CallAction()),player.CallAction)
        self.assertEqual((h.tests,h.changed),(6,4))
        for n in range(0,12):
            for seat in (0,1):
                self.assertEqual(value(1+player.blinds_left(n,seat),n,seat,20),1.)
                for lead in range(-25,26):
                    self.assertAlmostEqual(value(lead,n,seat,20)+value(-lead,n,1-seat,20),1.)
                    self.assertLessEqual(value(lead,n,seat,20),value(lead+1,n,seat,20))

    def test_blend_forecast_guarantee(self):
        from belief22.model import Belief
        from math import log2
        state = RoundState(1,6,[0,0],[350,350],[["Ah","9s"],[]],
                           ["2s","Th","Ac","Qc","6h","4d"], None)
        push = state.proceed(player.RaiseAction(180))
        revealed = push.proceed(player.CallAction()).previous_state._replace(
            hands=[state.hands[0],["Ad","As"]])
        mix = Belief(player.kernel,player.IDS,blend=True)
        plain = Belief(player.kernel,player.IDS)
        evidence = 0
        pair = 52*player.IDS["As"]+player.IDS["Ad"]
        for i in range(16):
            low = min(.96,max(0.,1.5*mix.low_count/(8+mix.n_reveals)-.5))
            p = mix.range_at(push,0,low,1)[1]
            self.assertAlmostEqual(sum(p),1.)
            if i == 0:
                prior = plain.range_at(state,0,low,1)[1]
                line = plain.range_at(push,0,low,1)[1]
                self.assertAlmostEqual(p[pair],.5*(prior[pair]+line[pair]))
            evidence -= log2(p[pair])
            mix.learn(revealed,0)
            self.assertAlmostEqual(mix.mixture_bits, evidence)
            self.assertLessEqual(mix.mixture_bits,1+min(mix.prior_bits,mix.line_bits)+1e-10)
        # Large cumulative losses must not underflow the normalization.
        mix.prior_bits,mix.line_bits = 15000,20000
        self.assertEqual(mix.mix([.2],[.8]),[.2])

    def test_trained_policy_preserves_evidence_for_fallback(self):
        from unittest.mock import patch
        game = GameState(0, 60., 1)
        bot = player.Player(mode="priced", seed=77)
        s = RoundState(2, 4, [0, 2], [398, 396], [["Ad","7s"], []],
                       ["6s","5c","Kh","8s"], None)
        bot.handle_new_round(game, s, 0)
        with patch.object(bot.trained, "choose", side_effect=[player.RaiseAction(6), None]):
            raise_to = bot.get_action(game, s, 0)
            self.assertTrue(bot.seen_bet and bot.pending)
            pressure = bot.post
            self.assertGreater(pressure, 0)
            old = bot.responses
            reply = s.proceed(raise_to).proceed(player.RaiseAction(17))
            with patch.object(player, "equities", return_value=.40) as estimate:
                bot.get_action(game, reply, 0)
            self.assertGreaterEqual(estimate.call_args.args[7], pressure * .65)
            self.assertEqual(bot.responses, old+1)
            self.assertFalse(bot.pending)

    def test_selective_close_discard_and_real_lookup(self):
        from math import nextafter
        from unittest.mock import patch
        game = GameState(0, 60., 1)
        agent = player.Player(mode="selective", seed=41)
        self.assertGreater(agent.trained.hands, 0)
        for seat in (1, 0):
            hands = [[], []]
            hands[seat] = ["Ad", "7s", "8s"]
            board = ["6s", "5c", "Kh"][:3-seat]
            state = RoundState(seat, len(board), [0,0], [398,398], hands, board, None)
            # Exercise the compiled menu and the packaged policy before
            # forcing specific recommendations at the equity boundary.
            choice = agent.trained.choose(state, seat, random.Random(17))
            self.assertIsInstance(choice, player.DiscardAction)
            self.assertIn(choice.card, range(3))
            for scores, expected in [([.70,.70,.10], 1), ([.70,.696,.10], 1),
                                     ([.005,0.,0.], 1), ([nextafter(.005,1.),0.,0.], 0),
                                     ([.70,.691,.10], 0)]:
                agent.handle_new_round(game, state, seat)
                count = agent.switches[state.street]
                with (patch.object(player, "equities", return_value=scores),
                      patch.object(agent.trained, "choose", return_value=player.DiscardAction(1))):
                    action = agent.get_action(game, state, seat)
                self.assertIsInstance(action, player.DiscardAction)
                self.assertEqual(action.card, expected)
                self.assertEqual(agent.switches[state.street]-count, int(expected == 1))
                self.assertFalse(agent.pending)

    def test_selective_call_fold_boundaries_and_expensive_shoves(self):
        from unittest.mock import patch
        agent = player.Player(mode="selective", seed=5)
        board = ["Qd","Js","Td","2c","3d","4c"]
        game = GameState(0, 60., 1)

        def decision(price, edge, recommendation, expected, switch):
            # Each seat has already put in 60 chips. At price 340 only
            # a fold or call is legal and both actions have empty payloads.
            state = RoundState(2, 6, [0,price], [340,340-price], [["Ac","Kh"],[]],
                               board, None)
            cutoff = price / (120 + 2*price)
            agent.handle_new_round(game, state, 0)
            count = agent.switches[6]
            with (patch.object(player, "equities", return_value=cutoff + edge),
                  patch.object(agent.trained, "choose", return_value=recommendation)):
                action = agent.get_action(game, state, 0)
            self.assertIsInstance(action, expected)
            self.assertEqual(agent.switches[6]-count, switch)
            self.assertFalse(agent.pending)

        for price in (7, 200, 340):
            decision(price, -.001, player.CallAction(), player.FoldAction, 0)
            decision(price, .001, player.FoldAction(), player.CallAction, 0)
        decision(6, -.0124, player.CallAction(), player.CallAction, 1)
        decision(6, .0124, player.FoldAction(), player.FoldAction, 1)
        decision(6, -.0126, player.CallAction(), player.FoldAction, 0)
        decision(6, .0126, player.FoldAction(), player.CallAction, 0)
        decision(6, -.001, None, player.FoldAction, 0)
        decision(6, .001, player.CallAction(), player.CallAction, 0)

    def test_selective_caps_incremental_risk_and_protects_value(self):
        from math import nextafter
        from unittest.mock import patch
        trained = player.Player(mode="selective", seed=57).trained
        state = RoundState(1, 4, [0,0], [390,390], [[],["Ac","Kh"]],
                           ["Qd","Js","Tc","2h"], None)

        def pick(s, baseline, proposal, equity, change=False):
            self.assertIn(type(proposal), s.legal_actions())
            if isinstance(proposal, player.RaiseAction):
                lo, hi = s.raise_bounds()
                self.assertLessEqual(lo, proposal.amount)
                self.assertLessEqual(proposal.amount, hi)
            with patch.object(trained, "choose", return_value=proposal):
                action = trained.selective(s, s.button%2, random.Random(2), equity, baseline)
            self.assertIs(action, proposal if change else baseline)

        check, raise_to = player.CheckAction(), player.RaiseAction
        lower = .63 - .025
        pick(state, check, raise_to(12), lower, True)
        pick(state, check, raise_to(12), nextafter(lower,0.))
        pick(state, check, raise_to(12), nextafter(.63,0.), True)
        pick(state, check, raise_to(12), .63)
        pick(state, check, raise_to(13), .62)
        pick(state, check, raise_to(390), .62)
        pick(state, raise_to(11), check, .72)
        pick(state, raise_to(11), raise_to(390), .72)
        # Even within the absolute cap, a proposal cannot risk more than
        # a pot. With an existing wager the cap is on additional chips.
        small = state._replace(stacks=[398,398])
        pick(small, check, raise_to(4), .62, True)
        pick(small, check, raise_to(5), .62)
        facing = state._replace(button=3, pips=[12,8], stacks=[378,382])
        pick(facing, player.CallAction(), raise_to(20), .82, True)
        pick(facing, player.CallAction(), raise_to(21), .82)
        pick(facing, player.FoldAction(), raise_to(20), .82)
        # Blind and preflop thresholds differ from the post-discard rule.
        pre = RoundState(0, 0, [1,2], [399,398], [["Ac","Kh","7s"],[]], [], None)
        pick(pre, player.CallAction(), raise_to(5), .51, True)
        pick(pre, player.CallAction(), raise_to(6), .51)
        pick(pre, player.CallAction(), raise_to(5), .52)

    def test_selective_lead_lock_and_rng_isolation(self):
        from unittest.mock import patch
        base = player.Player(mode="match", seed=874)
        bot = player.Player(mode="selective", seed=874)
        pre = RoundState(0,0,[1,2],[399,398],[["Ac","Kh","7s"],[]],[],None)
        game = GameState(0,60.,1)
        for agent in (bot,base):
            agent.handle_new_round(game,pre,0)
            agent.get_action(game,pre,0)
        self.assertEqual(bot.rng.getstate(),base.rng.getstate())
        locked = GameState(2,60.,1000)
        bot.handle_new_round(locked,pre,0)
        with patch.object(bot.trained, "choose", side_effect=AssertionError("locked lookup")):
            self.assertIsInstance(bot.get_action(locked,pre,0), player.FoldAction)
        self.assertIsNone(bot.estimated)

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

    def test_reply_distribution_information_and_prior(self):
        visible = ["6s", "5c", "8h"]
        suits = str.maketrans("cdhs", "hsdc")
        for hand in (["Ac", "7s", "8s"], ["7h", "7c", "Kh"], ["7d", "7c", "7s"]):
            zero = reply_distribution(hand, visible, 0.)
            ranks = [player.IDS[c] // 4 for c in hand]
            ties = ranks.count(min(ranks))
            for low in (0., .6, .96, 1.):
                p = reply_distribution(hand, visible, low)
                self.assertAlmostEqual(sum(p), 1., places=13)
                for i, prob in enumerate(p):
                    minimum = (ranks[i] == min(ranks)) / ties
                    prior = (1 - low) / 3 + low * minimum
                    self.assertTrue(.3 * prior <= prob <= 1.)
                    self.assertAlmostEqual(prob - zero[i], .3 * (prior - 1/3), places=13)
                for perm in permutations(range(3)):
                    moved = [hand[i].translate(suits) for i in perm]
                    swapped = [visible[i].translate(suits) for i in (1, 0, 2)]
                    q = reply_distribution(moved, swapped, low)
                    for i, prob in zip(perm, q):
                        self.assertAlmostEqual(p[i], prob, places=13)
        # The first two public cards are exchangeable. The third came from
        # our opponent and can carry different evidence even on the same set.
        high = ["Ac", "7s", "8s"]
        self.assertNotEqual(reply_distribution(high, visible, .6),
                            reply_distribution(high, visible[::-1], .6))

    def test_reply_shared_runout_and_all_nine_action_pairs(self):
        hand, board = ["Ac", "7s", "8s"], ["6s", "5c"]
        deck = list(player.IDS)
        cards = {c: pkrbot.Card(c) for c in deck}
        low = .6

        def rank(h):
            return pkrbot.evaluate([cards[c] for c in h])

        def deal(seed):
            # Replay a single kernel draw solely to check the nine payouts
            # against the official evaluator on exactly the same five cards.
            state = seed
            live = set(hand + board)
            mask = (1 << 64) - 1
            while len(live) < 10:
                state ^= state >> 12
                state ^= (state << 25) & mask
                state ^= state >> 27
                word = ((state * 2685821657736338717) & mask) >> 32
                c = deck[(word * 52) >> 32]
                if c not in live:
                    live.add(c)
                    yield c

        for seed in range(1, 33):
            draw = list(deal(seed))
            opponent, runout = draw[:3], draw[3:]
            ours = [rank(hand + board + [c] + runout) for c in opponent]
            shares = player.equities(hand, board, 1, seed, 1, low, 0., 0., reply=True)
            for card, actual in zip(hand, shares):
                response = reply_distribution(opponent, board + [card], low)
                theirs = rank(opponent + board + [card] + runout)
                expected = sum(p * ((r > theirs) + .5 * (r == theirs))
                               for r, p in zip(ours, response))
                self.assertTrue(0. <= actual <= 1. + 1e-14)
                self.assertAlmostEqual(actual, expected, places=13)

    def test_reply_roles_and_dispatch(self):
        hand, board = ["Ac", "7s", "8s"], ["6s", "5c", "8h", "Ac", "2d", "7d"]
        before = (23, 512, .6, .25, .42)
        for h, b, seat in [(hand, [], 1), (hand, board[:3], 0)] + [
                (hand[1:], board[:n], 0) for n in (4, 5, 6)]:
            self.assertEqual(player.equities(h, b, seat, *before, reply=True),
                             player.equities(h, b, seat, *before))
        p = player.equities(hand, board[:2], 1, *before, reply=True)
        self.assertNotEqual(p, player.equities(hand, board[:2], 1, *before))
        self.assertEqual(p, player.equities(hand[::-1], board[1::-1], 1,
                                            *before, reply=True)[::-1])
        from unittest.mock import patch
        game = GameState(0, 60., 1)
        state = RoundState(1, 2, [0, 0], [398, 398], [[], hand], board[:2], None)
        for mode, enabled in (("match", False), ("reply", True), ("reply-chips", True)):
            agent = player.Player(mode=mode, seed=8)
            agent.handle_new_round(game, state, 1)
            with patch.object(player, "equities", wraps=player.equities) as estimate:
                action = agent.get_action(game, state, 1)
                self.assertEqual(estimate.call_args.kwargs["reply"], enabled)
                self.assertIsInstance(action, player.DiscardAction)
                self.assertIn(action.card, range(3))

    def test_reply_river_enumerates_blocked_pairs_and_visible_reply(self):
        deck = {c: pkrbot.Card(c) for c in player.IDS}
        hand = ["7s", "8s"]
        public = ["6s", "5c", "Ac", "8h", "2d", "7d"]
        low = .64
        for board in (public, public[:2] + public[3:1:-1] + public[4:]):
            # Seat 1 discarded first. Only the initial public pair and
            # board[2] were visible when the opponent exposed board[3].
            rank = pkrbot.evaluate([deck[c] for c in board + hand])
            pairs = list(combinations([c for c in deck if c not in hand + board], 2))
            self.assertEqual(len(pairs), 946)
            credit = mass = 0.
            for a, b in pairs:
                weight = reply_distribution([a, b, board[3]], board[:3], low)[2]
                opponent = pkrbot.evaluate([deck[c] for c in board + [a, b]])
                credit += weight * ((rank > opponent) + .5 * (rank == opponent))
                mass += weight
            for seed in (0, 71):
                actual = player.equities(hand, board, 1, seed, 1, low, 0., 0., reply=True)
                self.assertTrue(0. <= actual <= 1.)
                self.assertAlmostEqual(actual, credit / mass, places=12)
            old = player.equities(hand, board, 1, 71, 1, low, 0., 0.)
            self.assertGreater(abs(old - actual), 1e-5)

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


    def test_final_hand_payoffs_and_legal_sizes(self):
        state = RoundState(4, 6, [10, 30], [370, 350], [["Ac", "Kh"], []],
                           ["Qd", "Js", "Td", "2c", "3d", "4c"], None)
        for bank in range(-401, 402):
            for candidate in (player.CallAction(), player.FoldAction()):
                action = player.last_hand_action(state, 0, bank, candidate)
                self.assertIn(type(action), state.legal_actions())
                if candidate == player.FoldAction() and bank >= 30:
                    self.assertEqual(action, candidate)
                if bank < -400:
                    self.assertEqual(action, candidate)
                elif bank < -50:
                    self.assertIsInstance(action, player.RaiseAction)
                    lo, hi = state.raise_bounds()
                    self.assertLessEqual(lo, action.amount)
                    self.assertLessEqual(action.amount, hi)
                    self.assertGreaterEqual(bank + 20 + action.amount, int(bank > -400))
                elif bank < 30:
                    self.assertEqual(action, player.CallAction())
        # The first check leaves the opponent able to bet. The second check
        # would close the pot and make recovery impossible on this deficit.
        end = state._replace(button=2, pips=[0, 0], stacks=[380, 380])
        self.assertEqual(player.last_hand_action(end, 0, -70, player.CheckAction()),
                         player.RaiseAction(51))
        start = end._replace(button=1)
        self.assertEqual(player.last_hand_action(start, 1, -70, player.CheckAction()),
                         player.CheckAction())
        self.assertEqual(player.last_hand_action(end, 0, -20, player.CheckAction()),
                         player.CheckAction())

    def test_finish_only_on_final_hand(self):
        from unittest.mock import patch
        state = RoundState(2, 6, [0, 340], [340, 0], [["Ac", "Kh"], []],
                           ["Qd", "Js", "Td", "2c", "3d", "4c"], None)
        for mode, hand, expected in (("finish", 999, player.FoldAction),
                                     ("finish", 1000, player.CallAction),
                                     ("match", 1000, player.FoldAction)):
            agent = player.Player(mode=mode, seed=9)
            game = GameState(-30, 7., hand)
            agent.handle_new_round(game, state, 0)
            with patch.object(player, "equities", return_value=.01):
                self.assertIsInstance(agent.get_action(game, state, 0), expected)

    def test_river_price_and_reveals(self):
        risk = player.RiverRisk()
        for odds, band in ((.249, 0), (.25, 1), (1/3, 2), (.49, 2)):
            risk.record_bet(odds)
            self.assertEqual(risk.latest, band)
            self.assertEqual(risk.estimate(.55), .55)
        # Only the final wager may be credited, and only once.
        risk.showdown(.91)
        risk.showdown(.5)
        self.assertEqual(risk.counts, [0, 0, 1])
        risk.record_bet(.45)
        self.assertAlmostEqual(risk.estimate(.55), (.91 + 8 * .55) / 9)
        risk.record_bet(.20)
        self.assertEqual(risk.estimate(.55), .55)

    def test_only_revealed_river_bets_supply_price_evidence(self):
        from unittest.mock import patch
        agent = player.Player(mode="risk-chips", seed=41)
        game = GameState(0, 60., 1)
        state = RoundState(2, 6, [0, 340], [340, 0], [["Ac", "Kh"], []],
                           ["Qd", "Js", "Td", "2c", "3d", "4c"], None)
        agent.handle_new_round(game, state, 0)
        with patch.object(player, "equities", return_value=.54):
            self.assertIsInstance(agent.get_action(game, state, 0), player.FoldAction)
        agent.handle_round_over(game, TerminalState([-60, 60], state), 0)
        self.assertEqual(agent.river_risk.counts, [0, 0, 0])
        shown = state._replace(hands=[state.hands[0], ["Ad", "Ah"]])
        agent.handle_new_round(game, state, 0)
        # Earlier aggression followed by a passive river is pooled only.
        agent.seen_bet = True
        agent.handle_round_over(game, TerminalState([400, -400], shown), 0)
        self.assertEqual(agent.river_risk.counts, [0, 0, 0])
        agent.handle_new_round(game, state, 0)
        with patch.object(player, "equities", return_value=.99):
            self.assertIsInstance(agent.get_action(game, state, 0), player.CallAction)
        agent.handle_round_over(game, TerminalState([400, -400], shown), 0)
        self.assertEqual(agent.river_risk.counts, [0, 0, 1])
        self.assertEqual(agent.river_risk.tested, 2)
        self.assertEqual(agent.river_risk.folds, 1)

    def test_price_specific_evidence_can_restore_calls(self):
        from unittest.mock import patch
        game = GameState(0, 60., 1)
        state = RoundState(2, 6, [0, 340], [340, 0], [["Ac", "Kh"], []],
                           ["Qd", "Js", "Td", "2c", "3d", "4c"], None)

        def decide(price):
            agent = player.Player(mode="risk", seed=41)
            for _ in range(8):
                agent.river_risk.record_bet(price)
                agent.river_risk.showdown(.20)
            agent.handle_new_round(game, state, 0)
            with patch.object(player, "equities", return_value=.54):
                response = agent.get_action(game, state, 0)
            return response, agent.river_risk.changed

        self.assertEqual(decide(.4), (player.CallAction(), 1))
        self.assertEqual(decide(.2), (player.FoldAction(), 0))
        for mode, protect in (("risk", True), ("risk-chips", False)):
            agent = player.Player(mode=mode)
            agent.handle_new_round(GameState(3, 45., 1000), state, 0)
            self.assertEqual(agent.lock, protect)


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0]], verbosity=2)
