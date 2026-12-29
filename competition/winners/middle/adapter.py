"""Riffle competition policy adapted from the two-discard game to River of Blood."""
import ctypes as ct
import random

from skeleton.actions import CallAction, CheckAction, FoldAction, RaiseAction
from skeleton.bot import Bot
from skeleton.states import BIG_BLIND, SMALL_BLIND, NUM_ROUNDS, STARTING_STACK


IDS = {r+s: i*4+j for i, r in enumerate("23456789TJQKA") for j, s in enumerate("cdhs")}


def terminal(board):
    return len(board) >= 5 and board[-1][1] in "cs"


class Evaluator:
    def __init__(self, binary):
        self.lib = ct.CDLL(str(binary))
        self.lib.river_share.argtypes = [ct.POINTER(ct.c_int), ct.c_int, ct.c_uint64,
                                         ct.c_double, ct.c_double]
        self.lib.river_share.restype = ct.c_double
        self.lib.rank_run.argtypes = [ct.POINTER(ct.c_int), ct.c_int]
        self.lib.rank_run.restype = ct.c_int

    def rank(self, cards):
        if not 5 <= len(cards) <= 33 or len(set(cards)) != len(cards):
            raise ValueError("invalid showdown cards")
        vec = (ct.c_int * len(cards))(*(IDS[c] for c in cards))
        return self.lib.rank_run(vec, len(cards))

    def equity(self, hand, board, seed, pre=0., post=0.):
        if len(hand) != 2 or len(board) not in (0, 3, 4) and not 5 <= len(board) <= 31:
            raise ValueError("invalid hand or street")
        cards = [IDS[c] for c in (*hand, *board)]
        if len(set(cards)) != len(cards):
            raise ValueError("duplicate cards")
        if any(c[1] in "cs" for c in board[4:-1]):
            raise ValueError("board must stop at a black river")
        vec = (ct.c_int * len(cards))(*cards)
        return self.lib.river_share(vec, len(board), seed, pre, post)


def blinds_left(rounds, seat):
    return ((rounds // 2) * (BIG_BLIND + SMALL_BLIND)
            + (rounds % 2) * (BIG_BLIND if seat else SMALL_BLIND))


class Riffle(Bot):
    def __init__(self, binary, mode, seed):
        self.calc = Evaluator(binary)
        self.mode = mode
        self.rng = random.Random(seed)
        self.first_bets, self.flops = 4, 12
        self.strength, self.shown = 6.4, 10
        self.folds, self.responses = 6, 16

    def handle_new_round(self, game, state, seat):
        left = NUM_ROUNDS + 1 - game.round_num
        self.lock = self.mode != "chips" and game.bankroll > blinds_left(left, seat)
        self.pre = self.post = 0.
        self.bet_seen = self.pending = False

    def handle_round_over(self, game, state, seat):
        last = state.previous_state
        other = last.hands[1-seat]
        if last.street >= 3:
            self.flops += 1
            self.first_bets += self.bet_seen
        if self.pending:
            self.responses += 1
            self.folds += not other and last.button % 2 != seat
        if self.bet_seen and len(other) == 2 and terminal(last.deck):
            self.strength += self.calc.equity(other, last.deck, 1)
            self.shown += 1

    def get_action(self, game, state, seat):
        legal = state.legal_actions()
        if self.pending:
            self.responses += 1
            self.pending = False
        if self.lock:
            return FoldAction() if FoldAction in legal else CheckAction()
        if legal == {CheckAction}:
            return CheckAction()
        due = state.pips[1-seat] - state.pips[seat]
        pot = 2 * STARTING_STACK - sum(state.stacks)
        odds = due / (pot + due)
        strength = self.strength / self.shown
        original = self.mode == "baseline" or (self.mode == "old-pre" and state.street == 0)
        if state.street == 0:
            extra = max(0, state.pips[1-seat] - BIG_BLIND)
            self.pre = max(self.pre, extra / (extra + (20 if original else 10)))
        elif due:
            self.bet_seen = True
            evidence = min(1.5, max(.2, 1 + 5 * (strength - .64)))
            multiplier = 1.6 if original else 2.4
            weight = due / pot * (multiplier - self.first_bets / self.flops) * evidence
            self.post = min(1., max(self.post * .65, weight))

        eq = self.calc.equity(state.hands[seat], state.deck, self.rng.getrandbits(64),
                              self.pre, self.post)

        def raise_fraction(size):
            low, high = state.raise_bounds()
            target = state.pips[1-seat] + round((pot + due) * size)
            self.pending = state.street >= 3
            return RaiseAction(min(high, max(low, target)))

        # Direct transfer of the 2026 wager thresholds to the 2023 game.
        if original:
            if state.street == 0:
                if RaiseAction in legal and eq >= (.52 + .06 * seat if pot <= 6 else .63):
                    return raise_fraction(2 if eq > .65 else .90)
                if due and eq < max(odds + .045, .37 + .03 * seat):
                    return FoldAction()
            else:
                loose = self.folds / self.responses < .26 and strength < .58 and self.shown >= 26
                if loose and RaiseAction in legal and eq >= .77:
                    self.pending = True
                    return RaiseAction(state.raise_bounds()[1])
                need = .63 + .15 * (due > 0) + .05 * (state.pips[seat] > 0)
                if RaiseAction in legal and eq > need:
                    return raise_fraction(2. if eq > .93 else 1. if eq > .79 else .55)
                if due and eq < odds + (0 if terminal(state.deck) else .025 + .035 * seat):
                    return FoldAction()
            return CheckAction() if CheckAction in legal else CallAction()

        if state.street == 0:
            if RaiseAction in legal and eq > (.61 if pot <= 7 else .66):
                return raise_fraction(2. if eq > .68 else .90)
            if pot == 3 and eq > .44:
                return raise_fraction(.5)
            if due and eq < max(odds + .055 + .03 * (due > 15), .385):
                return FoldAction()
        else:
            if RaiseAction in legal:
                if eq > (.72 if not due else .93):
                    return raise_fraction(2. if eq > .96 else .7)
                # Low-cost probes break even at 14% immediate folds when
                # uncapped. Require a cushion for minimum bets and redraws.
                if self.mode != "no-probe" and not due and self.folds / self.responses > .21:
                    return raise_fraction(.16)
                if self.mode != "no-counter" and due == BIG_BLIND and not state.pips[seat]:
                    return raise_fraction(.42)
            if due and eq < odds + (.04 if terminal(state.deck) else .105):
                return FoldAction()
        return CheckAction() if CheckAction in legal else CallAction()
