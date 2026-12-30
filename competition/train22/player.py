"""Translate official MIT 2026 states and emit only legal actions."""
import ctypes as ct
import os
from pathlib import Path
from skeleton.actions import CallAction, CheckAction, DiscardAction, FoldAction, RaiseAction
from .pack import unpack


class Trained:
    def __init__(self, kernel, ids):
        file = Path(os.getenv('RIFFLE_POLICY', Path(__file__).with_name('trained.rfl')))
        self.hands, self.bound, self.rows = unpack(file.read_bytes())
        self.menu = kernel.toss_menu
        self.menu.argtypes = [ct.POINTER(ct.c_int), ct.POINTER(ct.c_int)]
        self.menu.restype = ct.c_int
        self.ids = ids
        self.stats = {s: [0, 0] for s in (0, 2, 3, 4, 5, 6)}

    def choose(self, state, seat, rng):
        legal = state.legal_actions()
        if len(legal) == 1 and CheckAction in legal:
            return CheckAction()
        if not state.stacks[seat] and CheckAction in legal:
            return CheckAction()
        self.stats[state.street][0] += 1
        moves = wagers = 0
        at = state
        while at.previous_state and at.previous_state.street == at.street:
            earlier = at.previous_state
            if at.pips != earlier.pips or at.button != earlier.button:
                moves += 1
                wagers += max(at.pips) > max(earlier.pips)
            at = earlier
        if wagers > 2:
            return None
        hand = list(state.hands[seat])
        if state.street >= 4:
            hand.append(state.board[3-seat])
        cards = [self.ids[c] for c in (*hand,*state.board)]
        if len(hand) != 3 or len(state.board) != state.street:
            raise ValueError('unexpected board length')
        paid = [400-c for c in state.stacks]
        inputs = (ct.c_int*15)(state.street,seat,*paid,moves,wagers,*cards)
        out = (ct.c_int*5)()
        key = self.menu(inputs, out)
        if not 0 <= key < len(self.rows):
            raise ValueError('invalid policy query')
        p = self.rows[key]
        if p is None:
            return None
        if len(p) != out[0]:
            raise ValueError('action mismatch')
        u = rng.random()
        j = 0
        while j+1 < len(p) and u >= p[j]:
            u -= p[j]
            j += 1
        code = out[j+1]
        if DiscardAction in legal:
            action = DiscardAction(code)
        elif code == -1:
            action = FoldAction()
        elif code == 0:
            action = CallAction() if CallAction in legal else CheckAction()
        elif RaiseAction in legal:
            amount = state.pips[seat] + code - paid[seat]
            lo, hi = state.raise_bounds()
            if not lo <= amount <= hi:
                return None
            action = RaiseAction(amount)
        else:
            return None
        if type(action) not in legal:
            return None
        self.stats[state.street][1] += 1
        return action

    def selective(self, state, seat, rng, equity, baseline):
        """Allow small, close decisions to change. Preserve value and risk limits."""
        proposal = self.choose(state, seat, rng)
        if proposal is None or (type(proposal) is type(baseline) and proposal == baseline):
            return baseline
        if isinstance(baseline, DiscardAction):
            if equity[baseline.card] - equity[proposal.card] <= .005:
                return proposal
            return baseline
        price = state.pips[1-seat] - state.pips[seat]
        pot = 800 - sum(state.stacks)
        if isinstance(baseline, RaiseAction):
            return baseline
        if isinstance(proposal, RaiseAction):
            risk = proposal.amount - state.pips[seat]
            # Never promote a fold to a bluff or displace a value raise.
            if isinstance(baseline, FoldAction) or risk > min(12, pot+price):
                return baseline
            if state.street == 0:
                threshold = .52 + .06*seat if pot <= 6 else .63
            else:
                threshold = .63 + .15*(price>0) + .05*(state.pips[seat]>0)
            if threshold - .025 <= equity < threshold:
                return proposal
        elif price and price <= 6 and isinstance(proposal,(CallAction,FoldAction)):
            cutoff = price/(pot+price)
            if state.street == 0:
                cutoff = max(cutoff + .045, .37 + .03*seat)
            elif state.street < 6:
                cutoff += .025 + .035*seat
            if abs(equity-cutoff) <= .0125:
                return proposal
        return baseline
