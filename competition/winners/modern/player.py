"""Offline adaptation of the Riffle match policy to MIT's 2024 auction game."""

import ctypes as ct
import random

from skeleton.actions import BidAction, CallAction, CheckAction, FoldAction, RaiseAction

IDS = {
    rank + suit: 4 * i + j
    for i, rank in enumerate("23456789TJQKA")
    for j, suit in enumerate("cdhs")
}


class Player:
    def __init__(self, kernel, seed):
        self.rng = random.Random(seed)
        self.sim = ct.CDLL(str(kernel)).auction_equity
        self.sim.restype = None
        self.sim.argtypes = [
            ct.POINTER(ct.c_int),
            ct.c_int,
            ct.c_int,
            ct.c_int,
            ct.c_int,
            ct.c_uint64,
            ct.c_int,
            ct.c_double,
            ct.POINTER(ct.c_double),
        ]
        self.raises = 5
        self.flops = 14

    def handle_new_round(self, game, state, seat):
        left = 1001 - game.round_num
        cost = left // 2 * 3 + left % 2 * (1 + seat)
        self.lock = game.bankroll > cost
        self.pressure = 0.0
        self.bet = False

    def handle_round_over(self, game, end, seat):
        if end.previous_state.street >= 3:
            self.flops += 1
            self.raises += self.bet

    def equity(self, hand, board, opp, auction):
        values = (ct.c_double * 2)()
        cards = [IDS[x] for x in (*hand, *board)]
        if (
            len(set(cards)) != len(cards)
            or len(hand) not in (2, 3)
            or len(board) not in (0, 3, 4, 5)
            or opp not in (2, 3)
        ):
            raise ValueError("invalid public state")
        self.sim(
            (ct.c_int * 8)(*cards),
            len(hand),
            len(board),
            opp,
            auction,
            self.rng.getrandbits(64),
            3072,
            self.pressure,
            values,
        )
        return list(values)

    def get_action(self, game, state, seat):
        legal = state.legal_actions()
        if self.lock:
            if BidAction in legal:
                return BidAction(0)
            return FoldAction() if FoldAction in legal else CheckAction()
        if legal == {CheckAction}:
            return CheckAction()
        hand, board = state.hands[seat], state.deck
        pot = 800 - sum(state.stacks)
        due = state.pips[1 - seat] - state.pips[seat]
        if BidAction in legal:
            win, lose = self.equity(hand, board, 2, True)
            diff = max(0.0, win - lose)
            # At the same second price b, ignoring ties, win EV is (P+b)*w-b and lose EV is (P+b)*l.
            # Scale the indifference bid for the extra card's future betting value.
            price = round(1.65 * pot * diff / max(0.01, 1 - diff))
            return BidAction(min(state.stacks[seat], price))

        if state.street and due:
            self.bet = True
            self.pressure = min(
                1.0, max(self.pressure * 0.65, due / pot * (1.6 - self.raises / self.flops))
            )
        opp = 2 + int(state.street > 0 and state.bids[1 - seat] >= state.bids[seat])
        eq, _ = self.equity(hand, board, opp, False)
        odds = due / (pot + due)

        def raise_to(fraction):
            lo, hi = state.raise_bounds()
            target = state.pips[1 - seat] + round(fraction * (pot + due))
            return RaiseAction(min(hi, max(lo, target)))

        if not state.street:
            if RaiseAction in legal and eq >= (0.53 + 0.04 * seat if pot <= 6 else 0.65):
                return raise_to(1.5 if eq > 0.68 else 0.85)
            if due and eq < max(
                odds + 0.04, 0.40 + 0.03 * seat, 0.48 if due >= 5 else 0, 0.58 if due >= 25 else 0
            ):
                return FoldAction()
        else:
            need = 0.63 + 0.15 * (due > 0) + 0.05 * (state.pips[seat] > 0)
            if RaiseAction in legal and eq > need:
                return raise_to(2 if eq > 0.93 else 1 if eq > 0.79 else 0.55)
            if due and eq < odds + (0.04 if state.street < 5 else 0):
                return FoldAction()
        return CheckAction() if CheckAction in legal else CallAction()
