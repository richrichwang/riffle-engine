"""Optional MIT 2026 range and terminal-decision models. No opponent identifiers."""
from collections import Counter
import ctypes as ct
from math import erf, exp, log, log2, sqrt
from typing import NamedTuple

from skeleton.actions import CallAction, FoldAction, RaiseAction
from skeleton.states import STARTING_STACK


class Event(NamedTuple):
    street: int
    move: str
    price: float
    can_raise: bool
    depth: int
    checked_to: bool


def history(current, active, terminal=False, revealed=False):
    """Read the opponent's betting actions from skeleton states, oldest first.

    The runner changes hands/boards in place. We never inspect them here.
    A street-ending call leaves an extra matched state with no further
    betting decision. An opening SB limp instead leaves a real BB option.
    """
    states = []
    while current is not None:
        states.append(current)
        current = current.previous_state
    states.reverse()
    out = []
    depth, prior_check, after_call = 0, False, False
    for i, before in enumerate(states):
        if i and before.street != states[i-1].street:
            depth, prior_check, after_call = 0, False, False
        if before.street in (2, 3) or after_call:
            continue
        turn = before.button % 2
        due = before.pips[1-turn] - before.pips[turn]
        pot = 2*STARTING_STACK - sum(before.stacks)
        if i+1 == len(states):
            if not terminal:
                break
            move = 'check' if revealed else 'fold'
        else:
            contribution = before.stacks[turn] - states[i+1].stacks[turn]
            if contribution > due:
                # Fraction of the pot after matching, net of the call itself.
                size = (contribution - due) / (pot + due)
                move = 'small' if size < .5 else 'medium' if size < 1 else 'large'
            elif due:
                move = 'call'
                after_call = before.button != 0
            else:
                move = 'check'
        can_raise = RaiseAction in before.legal_actions()
        # Forced checks convey no strength information. Keep them in the
        # transcript with a constant likelihood, for the action audit.
        if turn != active:
            out.append(Event(before.street, move, due/(pot+due), can_raise, depth, prior_check))
        if move in ('small', 'medium', 'large'):
            depth += 1
        prior_check = move == 'check'
    return out


def context(e):
    return (e.street, 0 if not e.price else 1 if e.price < .25 else 2 if e.price < 1/3 else 3,
            e.can_raise, min(2,e.depth), e.checked_to)


def cards_of(hand, board, ids):
    cards = [ids[c] for c in (*hand,*board)]
    if (len(hand) != 2 or len(board) not in (4,5,6) or len(cards) != len(set(cards))
            or not all(0 <= c < 52 for c in cards)):
        raise ValueError('expected two private cards and 4–6 public cards')
    return (ct.c_int*8)(*cards)


class Belief:
    def __init__(self, kernel, ids, blend=False):
        self.kernel, self.ids = kernel, ids
        ints, doubles = ct.POINTER(ct.c_int), ct.POINTER(ct.c_double)
        kernel.line_equity.argtypes = [ints, ct.c_int, ct.c_int, ct.c_double, doubles,
                                       ct.c_uint64, ct.c_int, doubles, doubles]
        kernel.line_equity.restype = None
        kernel.line_labels.argtypes = [ints, ct.c_int, ct.c_int, ct.c_int, ints]
        kernel.line_labels.restype = None
        self.actual, self.shown = Counter(), Counter()
        self.actions = Counter()
        self.low_count = 5
        self.prior_bits = self.line_bits = self.mixture_bits = 0.
        self.blend = blend
        self.n_reveals = self.evaluations = self.evidence = 0

    def likelihood(self, e, bucket):
        """Categorical prior with separate shrinkage for folds and reveals."""
        key = context(e)
        if not e.price and not e.can_raise:
            return 1.
        q = (bucket + .5) / 5
        price = e.price
        strength = 2*q - 1
        # Use ALL prior responses for the marginal fold frequency. Hidden
        # folds have no fabricated bucket. Hold this part of the model
        # separate from observations conditional on reaching showdown.
        fold = 0.
        if price:
            base = .15 + .9*price
            mid = (self.actual[key,'fold'] + 16*base) / (self.actual[key,'total'] + 16)
            fold = mid / (mid + (1-mid)*exp(1.7*strength))
        if e.move == 'fold':
            return fold
        passive = 'call' if price else 'check'
        weights = {passive: 1.}
        if e.can_raise:
            offset = (-1.0 if price else 0.) - .35*e.depth + .2*e.checked_to
            for kind, bias, slope in (('small',-1.,.7), ('medium',-1.2,1.6), ('large',-2.2,2.2)):
                weights[kind] = exp(bias + slope*strength + offset)
        norm = sum(weights.values())
        conditional_prior = .9*weights[e.move]/norm + .1/len(weights)
        count = self.shown[key,bucket,'total']
        conditional = (self.shown[key,bucket,e.move] + 24*conditional_prior) / (count+24)
        return (1-fold)*conditional

    def factors(self, events):
        # Rebuild once per decision, avoiding both overlooked intervening
        # calls and recounting old raises as new data.
        values = []
        for street in (0,4,5,6):
            relevant = [e for e in events if e.street == street]
            logits = [sum(log(self.likelihood(e,b)) for e in relevant) for b in range(5)]
            top = max(logits)
            values.extend(exp(max(-40., x-top)) for x in logits)
        return (ct.c_double*20)(*values)

    def mix(self, prior, line):
        # Equal prior mass on each expert. Calculate relative likelihoods
        # directly instead of rounding the smaller probability to zero
        # through subtraction from 1.
        best = min(self.prior_bits,self.line_bits)
        a, b = 2.**(best-self.prior_bits), 2.**(best-self.line_bits)
        return [(a*x + b*y)/(a+b) for x,y in zip(prior,line)]

    def range_at(self, state, active, low, seed, repeats=3):
        """Return W/T/L and the normalized 52×52 lower-triangular posterior."""
        if active not in (0,1) or not 0 <= low < 1 or not 1 <= repeats <= 128:
            raise ValueError('invalid seat, discard prior or sample count')
        x = cards_of(state.hands[active], state.board, self.ids)
        events = history(state, active)
        posterior, result = (ct.c_double*2704)(), (ct.c_double*3)()
        self.kernel.line_equity(x, len(state.board), active, low, self.factors(events),
                                seed, repeats, posterior, result)
        if self.blend:
            prior, unconditioned = (ct.c_double*2704)(), (ct.c_double*3)()
            self.kernel.line_equity(x, len(state.board), active, low, self.factors([]),
                                    seed, repeats, prior, unconditioned)
            posterior = self.mix(prior,posterior)
            result = self.mix(unconditioned,result)
        self.evaluations += 1
        self.evidence += len(events)
        return tuple(result), posterior

    def learn(self, last, active):
        """Update once at round end, never while choosing that hand's actions."""
        other = last.hands[1-active]
        revealed = len(other) == 2 and len(last.board) == 6
        events = history(last, active, True, revealed)
        if revealed:
            x = cards_of(last.hands[active], last.board, self.ids)
            a, b = (self.ids[c] for c in other)
            if a == b or a in x or b in x or not (0 <= a < 52 and 0 <= b < 52):
                raise ValueError('invalid reveal')
            # Prequential check on the final public transcript. Both
            # distributions are made before updating a single count using
            # this hand. Only the final lookup uses the revealed pair.
            low = min(.96, max(0., 1.5*self.low_count/(8+self.n_reveals)-.5))
            probabilities = []
            for line in (False, True):
                weights = (ct.c_double*2704)()
                self.kernel.line_equity(x, 6, active, low, self.factors(events if line else []),
                                        1, 1, weights, (ct.c_double*3)())
                probabilities.append(weights[max(a,b)*52+min(a,b)])
            prior, line = probabilities
            self.mixture_bits -= log2(self.mix([prior],[line])[0])
            self.line_bits -= log2(line)
            self.prior_bits -= log2(prior)
            self.low_count += x[4+active]//4 <= min(a,b)//4
            labels = (ct.c_int*4)()
            self.kernel.line_labels(x, active, a, b, labels)
            self.n_reveals += 1
        for e in events:
            key = context(e)
            self.actions[e.move] += 1
            self.actual[key,e.move] += 1
            self.actual[key,'total'] += 1
            if revealed:
                bucket = labels[0 if e.street == 0 else e.street-3]
                self.shown[key,bucket,e.move] += 1
                self.shown[key,bucket,'total'] += 1

    def summary(self):
        extra = {"mixture_bits": self.mixture_bits} if self.blend else {}
        return dict(evaluations=self.evaluations, likelihood_terms=self.evidence,
                    observed=dict(self.actions), reveals=self.n_reveals,
                    prior_bits=self.prior_bits, line_bits=self.line_bits, **extra)


def value(balance, future, next_seat, sigma):
    """Expected win credit under a symmetric future-chip approximation."""
    if future == 0:
        return .5 + .5*((balance > 0) - (balance < 0))
    us = 3*(future//2) + (future%2)*(1+next_seat)
    them = 3*future - us
    if balance > us:
        return 1.
    if balance < -them:
        return 0.
    return .5 + .5*erf(balance/(sigma*sqrt(2*future)))


class Horizon:
    """Compare fold and call when no later wager can follow the call."""
    def __init__(self):
        self.n = 32
        self.squares = 32*20**2
        self.tests = self.changed = 0

    def observe(self, delta):
        self.squares += delta**2
        self.n += 1

    def choose(self, state, active, bankroll, remaining, result, baseline):
        if not isinstance(baseline, (CallAction,FoldAction)):
            return baseline
        if CallAction not in state.legal_actions():
            return baseline
        if state.street != 6 and RaiseAction in state.legal_actions():
            return baseline
        self.tests += 1
        sigma = max(2., sqrt(self.squares/self.n))
        def score(change):
            return value(bankroll+change, remaining-1, 1-active, sigma)
        paid = STARTING_STACK - state.stacks[active]
        theirs = STARTING_STACK - state.stacks[1-active]
        fold = score(-paid)
        call = sum(p*score(x) for p,x in zip(result, (theirs,0,-theirs)))
        selected = baseline if abs(call-fold) < 1e-12 else CallAction() if call > fold else FoldAction()
        self.changed += type(selected) is not type(baseline)
        return selected
