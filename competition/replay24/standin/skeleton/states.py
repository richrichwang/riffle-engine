"""Round states for the 2026 toss game, reconstructed for offline replay only.

Sources for each rule, all inside this repository:
- betting streets 0, 4, 5, 6 and toss streets 2, 3; the big blind (seat 1)
  tosses on street 2, the small blind (seat 0) on street 3; the other seat
  then makes a forced check (competition/README.md, train22/test_rules.py);
- a closing call leaves a matched state on the same street before the next
  street starts, and an opening small-blind call leaves the big blind an
  option (belief22/model.py);
- the first actor after the flop is seat 1 with button 1 (test_player.py);
- raise amounts are street-local totals and stacks are 400 chips.

Not verified against the pinned engine: the minimum-raise rule for sizes
the trained tree never uses, and the absolute button value on streets 2
and 3 (only its parity is implied by the tests). Unlike the official
skeleton, a toss builds new hand and board lists and leaves earlier states
untouched.
"""
from collections import namedtuple

from .actions import CallAction, CheckAction, DiscardAction, FoldAction, RaiseAction

NUM_ROUNDS = 1000
STARTING_STACK = 400
BIG_BLIND = 2
SMALL_BLIND = 1

GameState = namedtuple("GameState", ["bankroll", "game_clock", "round_num"])
TerminalState = namedtuple("TerminalState", ["deltas", "previous_state"])
_Round = namedtuple("_Round", ["button", "street", "pips", "stacks", "hands", "board", "previous_state"])
NEXT = {0: 2, 2: 3, 3: 4, 4: 5, 5: 6}


class RoundState(_Round):
    __slots__ = ()

    def tosser(self):
        return {2: 1, 3: 0}.get(self.street)

    def legal_actions(self):
        seat = self.button % 2
        if self.street in (2, 3):
            return {DiscardAction} if seat == self.tosser() else {CheckAction}
        due = self.pips[1-seat] - self.pips[seat]
        closed = self.stacks[0] == 0 or self.stacks[1] == 0
        if due == 0:
            return {CheckAction} if closed else {CheckAction, RaiseAction}
        if closed or due >= self.stacks[seat]:
            return {FoldAction, CallAction}
        return {FoldAction, CallAction, RaiseAction}

    def raise_bounds(self):
        seat = self.button % 2
        due = self.pips[1-seat] - self.pips[seat]
        most = min(self.stacks[seat], self.stacks[1-seat] + due)
        least = min(most, due + max(due, BIG_BLIND))
        return self.pips[seat] + least, self.pips[seat] + most

    def showdown(self):
        # Like a bot's own view: the result arrives from outside.
        return TerminalState([0, 0], self)

    def next_street(self):
        if self.street == 6:
            return self.showdown()
        street = NEXT[self.street]
        # Seat 1 opens every later street except the small blind's toss.
        return RoundState(2 if street == 3 else 1, street, [0, 0], list(self.stacks),
                          self.hands, self.board, self)

    def proceed(self, action):
        seat = self.button % 2
        if isinstance(action, DiscardAction):
            hands = [list(h) for h in self.hands]
            card = hands[seat].pop(action.card)
            return RoundState(self.button + 1, self.street, list(self.pips), list(self.stacks),
                              hands, list(self.board) + [card], self)
        if isinstance(action, FoldAction):
            lost = STARTING_STACK - self.stacks[seat]
            deltas = [lost, lost]
            deltas[seat] = -lost
            return TerminalState(deltas, self)
        if isinstance(action, CallAction):
            if self.street == 0 and self.button == 0:
                return RoundState(1, 0, [BIG_BLIND] * 2, [STARTING_STACK - BIG_BLIND] * 2,
                                  self.hands, self.board, self)
            pips, stacks = list(self.pips), list(self.stacks)
            due = pips[1-seat] - pips[seat]
            pips[seat] += due
            stacks[seat] -= due
            matched = RoundState(self.button + 1, self.street, pips, stacks,
                                 self.hands, self.board, self)
            return matched.next_street()
        if isinstance(action, CheckAction):
            if self.street in (2, 3) or (self.street == 0 and self.button > 0) or self.button > 1:
                return self.next_street()
            return RoundState(self.button + 1, self.street, list(self.pips), list(self.stacks),
                              self.hands, self.board, self)
        pips, stacks = list(self.pips), list(self.stacks)
        stacks[seat] -= action.amount - pips[seat]
        pips[seat] = action.amount
        return RoundState(self.button + 1, self.street, pips, stacks, self.hands, self.board, self)
