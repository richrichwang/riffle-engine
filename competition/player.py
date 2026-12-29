"""Riffle's offline MIT Pokerbots 2026 player. Requires the official Python skeleton."""

import ctypes as ct
import os
from pathlib import Path
import random

from skeleton.actions import CallAction, CheckAction, DiscardAction, FoldAction, RaiseAction
from skeleton.bot import Bot
from skeleton.runner import parse_args, run_bot
from skeleton.states import BIG_BLIND, NUM_ROUNDS, SMALL_BLIND, STARTING_STACK

kernel = ct.CDLL(os.environ.get("RIFFLE_KERNEL", Path(__file__).with_name("equity.so")))
kernel.estimate.argtypes = [
    ct.POINTER(ct.c_int), ct.c_int, ct.c_int, ct.c_uint64, ct.c_int,
    ct.c_double, ct.c_double, ct.c_double, ct.POINTER(ct.c_double)
]
kernel.estimate.restype = None

RANKS = "23456789TJQKA"
IDS = {r+s: i*4+j for i, r in enumerate(RANKS) for j, s in enumerate("cdhs")}


def equities(hand, board, seat, seed, samples, low, pre, post):
    """Return one showdown share, or three counterfactual shares at discard."""
    if (len(hand), len(board)) not in ((3, 0), (3, 2), (3, 3), (2, 4), (2, 5), (2, 6)):
        raise ValueError("invalid hand or board length")
    cards = [IDS[c] for c in (*hand, *board)]
    if len(set(cards)) != len(cards) or seat not in (0, 1):
        raise ValueError("invalid cards or seat")
    result = (ct.c_double * 3)()
    kernel.estimate((ct.c_int * 8)(*cards), len(board), seat, seed, samples, low, pre, post, result)
    return list(result) if len(board) in (2, 3) else result[0]


def blinds_left(remaining, seat):
    return ((remaining // 2) * (BIG_BLIND + SMALL_BLIND)
            + (remaining % 2) * (BIG_BLIND if seat else SMALL_BLIND))


class Player(Bot):
    def __init__(self, mode="match", seed=None):
        self.mode = mode
        self.rng = random.Random(seed)
        # Showdown evidence for a lowest-card vs uniform discard model.
        self.low_seen = 5
        self.revealed = 8
        self.first_bets = 4
        self.flops = 12
        self.showdown_sum = 6.4
        self.showdown_count = 10
        self.folds = 6
        self.responses = 16

    def handle_new_round(self, game_state, round_state, active):
        self.remaining = NUM_ROUNDS + 1 - game_state.round_num
        self.lock = self.mode == "match" and game_state.bankroll > blinds_left(self.remaining, active)
        self.pre = self.post = 0
        self.seen_bet = False
        self.pending = False

    def handle_round_over(self, game_state, terminal_state, active):
        last = terminal_state.previous_state
        if last.street >= 4:
            self.flops += 1
            self.first_bets += self.seen_bet
        other = last.hands[1-active]
        if self.pending:
            self.responses += 1
            self.folds += not other and last.button % 2 != active
        if len(other) == 2 and len(last.board) == 6:
            exposed = IDS[last.board[2 + active]] // 4
            self.low_seen += exposed <= min(IDS[c] // 4 for c in other)
            self.revealed += 1
            if self.seen_bet:
                # Measure how often aggression survives to showdown with value.
                # This is a selected sample, so shrink it toward a value-heavy prior.
                self.showdown_sum += equities(other, last.board, 1-active, 1, 1, 0., 0., 0.)
                self.showdown_count += 1

    def get_action(self, game_state, round_state, active):
        state = round_state
        legal = state.legal_actions()
        if self.pending:
            self.responses += 1
            self.pending = False
        if self.lock and FoldAction in legal:
            return FoldAction()
        if len(legal) == 1 and CheckAction in legal:
            return CheckAction()
        hand = state.hands[active]
        if DiscardAction in legal and self.mode == "lowest":
            return DiscardAction(min(range(3), key=lambda i: IDS[hand[i]] // 4))
        if not state.stacks[active] and CheckAction in legal:
            return CheckAction()

        due = state.pips[1-active] - state.pips[active]
        pot = 2 * STARTING_STACK - sum(state.stacks)
        odds = due / (pot + due)
        aggressive_share = self.showdown_sum / self.showdown_count
        loose = (self.mode != "uniform" and self.folds / self.responses < .26
                 and aggressive_share < .58 and self.showdown_count >= 26)
        if state.street == 0:
            # Scale the extra risk beyond the forced blind.
            extra = max(0, state.pips[1-active] - BIG_BLIND)
            self.pre = max(self.pre, extra / (extra + 20))
        elif due > 0:
            self.seen_bet = True
            # Bet/(pot before bet + bet), discounted against high-frequency bettors.
            pressure = due / pot
            frequency = self.first_bets / self.flops
            evidence = min(1.5, max(.2, 1 + 5 * (aggressive_share - .64)))
            self.post = min(1., max(self.post * .65, pressure * (1.6 - frequency) * evidence))
        low = min(.96, max(0., 1.5 * self.low_seen / self.revealed - .5))
        model = (low, self.pre, self.post) if self.mode != "uniform" else (0., 0., 0.)
        samples = 3072 if game_state.game_clock > .01 * self.remaining else 512
        seed = self.rng.getrandbits(64)
        eq = equities(hand, state.board, active, seed, samples, *model)
        if DiscardAction in legal:
            return DiscardAction(max(range(3), key=eq.__getitem__))

        def raise_fraction(fraction):
            minimum, maximum = state.raise_bounds()
            target = state.pips[1-active] + round((pot + due) * fraction)
            self.pending = state.street >= 4
            return RaiseAction(min(maximum, max(minimum, target)))

        if state.street == 0:
            if RaiseAction in legal and eq >= (.52 + .06 * active if pot <= 6 else .63):
                return raise_fraction(2 if eq > .65 else .90)
            if due and eq < max(odds + .045, .37 + .03 * active):
                return FoldAction()
        else:
            if loose and RaiseAction in legal and eq >= .77:
                self.pending = True
                return RaiseAction(state.raise_bounds()[1])
            need = .63 + .15 * (due > 0) + .05 * (state.pips[active] > 0)
            if RaiseAction in legal and eq > need:
                return raise_fraction(2.0 if eq > .93 else 1. if eq > .79 else .55)
            # Stress large river calls against omitted high-strength hands. The
            # modeled range gets less trust when revealed aggression was strong.
            if (self.mode == "guard" and state.street == 6 and due >= .15 * STARTING_STACK
                    and state.stacks[active] - due <= STARTING_STACK // 2):
                strength = min(1., max(0., (aggressive_share - .52) / .12))
                contamination = min(.33, .75 * odds * strength)
                if (1 - contamination) * eq < odds:
                    return FoldAction()
            if due and eq < odds + (.025 + .035 * active if state.street < 6 else 0):
                return FoldAction()
        return CheckAction() if CheckAction in legal else CallAction()


if __name__ == "__main__":
    run_bot(Player(), parse_args())
