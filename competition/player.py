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
kernel.estimate_reply.argtypes = kernel.estimate.argtypes
kernel.estimate_reply.restype = None

RANKS = "23456789TJQKA"
IDS = {r+s: i*4+j for i, r in enumerate(RANKS) for j, s in enumerate("cdhs")}


def equities(hand, board, seat, seed, samples, low, pre, post, reply=False):
    """Return one showdown share, or three counterfactual shares at discard."""
    if (len(hand), len(board)) not in ((3, 0), (3, 2), (3, 3), (2, 4), (2, 5), (2, 6)):
        raise ValueError("invalid hand or board length")
    cards = [IDS[c] for c in (*hand, *board)]
    if len(set(cards)) != len(cards) or seat not in (0, 1):
        raise ValueError("invalid cards or seat")
    result = (ct.c_double * 3)()
    evaluate = kernel.estimate_reply if reply else kernel.estimate
    evaluate((ct.c_int * 8)(*cards), len(board), seat, seed, samples, low, pre, post, result)
    return list(result) if len(board) in (2, 3) else result[0]


def blinds_left(remaining, seat):
    return ((remaining // 2) * (BIG_BLIND + SMALL_BLIND)
            + (remaining % 2) * (BIG_BLIND if seat else SMALL_BLIND))


def downside_weight(share, odds):
    strength = min(1., max(0., (share - .52) / .12))
    return min(.33, .75 * odds * strength)


def stressed_fold(share, odds, equity):
    return (1 - downside_weight(share, odds)) * equity < odds


class RiverRisk:
    """Estimate river aggressor strength by call price, using revealed cards only."""

    def __init__(self):
        # At least half-pot and at least pot-size, measured after matching
        # any outstanding wager. These are call prices of 1/4 and 1/3.
        self.counts = [0] * 3
        self.strength = [0.] * 3
        self.tested = 0
        self.folds = 0
        self.changed = 0
        self.latest = None

    def record_bet(self, odds):
        self.latest = int(odds >= .25) + int(odds >= 1 / 3)

    def showdown(self, share):
        # Credit only the last river wager once per reveal. Multiple raises
        # in a pot do not supply independent samples.
        if self.latest is not None:
            self.counts[self.latest] += 1
            self.strength[self.latest] += share
            self.latest = None

    def estimate(self, pooled):
        i = self.latest
        if i is None:
            return pooled
        # Shrink the sparse price-specific evidence toward all aggressive
        # showdowns in this match. This estimate is selection biased.
        return (self.strength[i] + 8 * pooled) / (self.counts[i] + 8)

    def summary(self):
        return dict(reveals=self.counts, tested=self.tested, extra_folds=self.folds,
                    different_from_guard=self.changed)


def last_hand_action(state, active, bankroll, candidate):
    """Replace a certain match loss only. Call on the final hand, under match scoring."""
    legal = state.legal_actions()
    if bankroll < -STARTING_STACK or DiscardAction in legal or isinstance(candidate, RaiseAction):
        return candidate
    paid = STARTING_STACK - state.stacks[active]
    if isinstance(candidate, FoldAction):
        if bankroll >= paid:
            return candidate  # Preserve a win or draw.
        candidate = CheckAction() if CheckAction in legal else CallAction()
    # A river call or the second check closes betting. Winning that
    # showdown can earn at most the opponent's total contribution.
    closing = (isinstance(candidate, CallAction)
               or (isinstance(candidate, CheckAction) and state.button > 1))
    theirs = STARTING_STACK - state.stacks[1-active]
    if (state.street == 6 and closing and bankroll + theirs < 0
            and RaiseAction in legal):
        lo, hi = state.raise_bounds()
        # Ask for enough to win by one chip if called, or the maximum
        # when only a tie is reachable. Raise amounts are street-local.
        target = state.pips[active] + (1 - bankroll - paid)
        return RaiseAction(min(hi, max(lo, target)))
    return candidate


# Modes with lead protection: once the bankroll exceeds every blind still to
# be posted, the player folds whenever it may and wins the match by doing so.
PROTECTED = ("match", "risk", "finish", "reply", "line", "horizon", "blend", "trained", "hybrid", "selective",
             "priced", "clustered", "cluster-safe", "calibrated", "legacy", "ensemble", "field")


def lead_protection():
    """Strategy switch RIFFLE_LEAD_PROTECTION. Unset or 1 keeps lead protection, 0 turns it off.

    Off, a mode in PROTECTED never folds merely because its lead is safe: it
    plays every hand on its merits. Nothing else changes. The last-hand
    rule and match-utility comparison of the modes that have them stay on.
    """
    value = os.environ.get("RIFFLE_LEAD_PROTECTION", "1")
    if value not in ("0", "1"):
        raise ValueError("RIFFLE_LEAD_PROTECTION must be 0 or 1")
    return value == "1"


# Explicit candidates: the behaviour of an existing mode, driven by a
# feature-mode-0 book named in RIFFLE_CANDIDATE and pinned by
# RIFFLE_CANDIDATE_SHA256. Neither variable has a default.
CANDIDATES = {"candidate": "ensemble", "candidate-priced": "priced"}

# Real-time search: the behaviour of an existing mode, except that river
# decisions come from a subgame solved during play (search25). Off unless
# one of these modes is selected. They need the search25 kernel.
SEARCH = {"search": "match", "search-candidate": "candidate"}


class Player(Bot):
    def __init__(self, mode="match", seed=None):
        self.profile = mode
        searching = mode in SEARCH
        mode = SEARCH.get(mode, mode)
        candidate = mode in CANDIDATES
        mode = CANDIDATES.get(mode, mode)
        self.live = None
        if os.environ.get("RIFFLE_LIVE_LOG"):
            # Audit log, off by default. It only observes.
            from engine23.livelog import LiveLog
            self.live = LiveLog(os.environ["RIFFLE_LIVE_LOG"], self.profile)
        self.trained = None
        if mode == "legacy" or (mode in ("trained", "trained-chips", "hybrid", "selective")
                                 and (os.getenv("RIFFLE_LEGACY_22") == "1" or os.getenv("RIFFLE_POLICY"))):
            from train22.player import Trained
            self.trained = Trained(kernel, IDS)
            if self.live:
                from hashlib import sha256
                file = Path(os.getenv("RIFFLE_POLICY", Path(__file__).with_name("train22") / "trained.rfl"))
                self.live.policy(name="legacy", file=file.name, feature_mode=None,
                                 sha256=sha256(file.read_bytes()).hexdigest())
        elif mode in ("priced", "clustered", "calibrated", "cluster-safe", "ensemble", "field",
                      "trained", "trained-chips", "hybrid", "selective"):
            from engine23.player import Priced
            features = 0 if candidate else {"clustered":1, "calibrated":2, "cluster-safe":2, "ensemble":2}.get(mode,0)
            self.trained = Priced(kernel, IDS, features, field=mode=="field", candidate=candidate, live=self.live)
        self.belief = self.horizon = None
        if mode in ("line", "horizon", "blend", "hybrid", "ensemble"):
            from belief22.model import Belief, Horizon
            self.belief = Belief(kernel, IDS, blend=mode in ("blend", "hybrid", "ensemble"))
            if mode in ("horizon", "blend", "hybrid", "ensemble"):
                self.horizon = Horizon()
        self.mode = mode
        self.search = None
        if searching:
            from search25.model import Search
            self.search = Search(kernel, IDS, seed)
        self.protect = lead_protection()
        self.locked = 0     # hands begun with the lead locked; only the harness reads it
        self.rng = random.Random(seed)
        if mode in ("selective", "cluster-safe", "ensemble"):
            self.policy_rng = random.Random(None if seed is None else seed ^ 0xb173)
            self.switches = {s:0 for s in (0,2,3,4,5,6)}
        self.river_risk = RiverRisk() if mode in ("risk", "risk-chips", "ensemble") else None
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
        self.lock = (self.protect and self.mode in PROTECTED
                     and game_state.bankroll > blinds_left(self.remaining, active))
        self.locked += self.lock
        if self.river_risk:
            self.river_risk.latest = None
        self.pre = self.post = 0
        self.seen_bet = False
        self.pending = False
        if self.search:
            self.search.new_hand(game_state)

    def handle_round_over(self, game_state, terminal_state, active):
        last = terminal_state.previous_state
        if self.belief:
            self.belief.learn(last, active)
        if self.horizon:
            self.horizon.observe(terminal_state.deltas[active])
        if self.live:
            self.live.hand_over(terminal_state.deltas[active])
        if self.search:
            self.search.hand_over(terminal_state, active, self.lock)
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
                revealed = equities(other, last.board, 1-active, 1, 1, 0., 0., 0.)
                self.showdown_sum += revealed
                if self.river_risk:
                    self.river_risk.showdown(revealed)
                self.showdown_count += 1

    def get_action(self, game_state, round_state, active):
        self.wtl = self.estimated = None
        action = baseline = self._decide(game_state, round_state, active)
        switched = False
        if self.mode in ("selective", "cluster-safe", "ensemble") and self.estimated is not None:
            proposal = self.trained.selective(round_state, active, self.policy_rng,
                                              self.estimated, action)
            if type(action) is not type(proposal) or action != proposal:
                self.switches[round_state.street] += 1
                switched = True
                self.pending = round_state.street >= 4 and isinstance(proposal, RaiseAction)
                action = proposal
        if self.horizon and self.wtl is not None:
            result = self.wtl
            if self.mode == "ensemble" and self.river_risk.latest is not None:
                due = round_state.pips[1-active] - round_state.pips[active]
                if due >= .15 * STARTING_STACK and round_state.stacks[active]-due <= STARTING_STACK//2:
                    # Keep the range stress adjustment through match scoring.
                    # It would otherwise be undone by a second, unstressed comparison.
                    price = due / (2*STARTING_STACK - sum(round_state.stacks) + due)
                    share = self.river_risk.estimate(self.showdown_sum / self.showdown_count)
                    win, tie, loss = result
                    stress = downside_weight(share, price)
                    result = (win*(1-stress), tie*(1-stress), loss+(win+tie)*stress)
            action = self.horizon.choose(round_state, active, game_state.bankroll,
                                         self.remaining, result, action)
        if self.mode in ("finish", "horizon", "blend", "trained", "hybrid", "selective", "priced", "clustered", "cluster-safe", "calibrated", "legacy", "ensemble", "field") and self.remaining == 1:
            action = last_hand_action(round_state, active, game_state.bankroll, action)
        if self.search:
            low = min(.96, max(0., 1.5 * self.low_seen / self.revealed - .5))
            solved = self.search.act(game_state, round_state, active, action, low, self.lock, self.remaining)
            if solved is not action:
                # Keep the fold-frequency count on the wager actually made.
                self.pending = isinstance(solved, RaiseAction)
                action = solved
        if self.live:
            self.live.decision(round_state.street, baseline, switched, action)
        return action

    def _decide(self, game_state, round_state, active):
        state = round_state
        legal = state.legal_actions()
        if self.pending:
            self.responses += 1
            self.pending = False
        if self.lock and FoldAction in legal:
            return FoldAction()
        if len(legal) == 1 and CheckAction in legal:
            return CheckAction()
        use_book = self.trained and self.mode not in ("selective", "cluster-safe", "ensemble") and (
            self.mode != "hybrid" or state.street < 4)
        # Preserve historical behavior for replaying archived policies.
        use_history = use_book and hasattr(self.trained, "skips")
        if use_book and not use_history:
            choice = self.trained.choose(state, active, self.rng)
            if choice is not None:
                return choice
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
            if self.river_risk and state.street == 6:
                self.river_risk.record_bet(odds)
            # Bet/(pot before bet + bet), discounted against high-frequency bettors.
            pressure = due / pot
            frequency = self.first_bets / self.flops
            evidence = min(1.5, max(.2, 1 + 5 * (aggressive_share - .64)))
            self.post = min(1., max(self.post * .65, pressure * (1.6 - frequency) * evidence))
        # Preserve evidence when a supported raise is followed by an
        # unmodeled size. The continuation needs the whole betting line.
        if use_history:
            choice = self.trained.choose(state, active, self.rng)
            if choice is not None:
                self.pending = state.street >= 4 and isinstance(choice, RaiseAction)
                return choice
        low = min(.96, max(0., 1.5 * self.low_seen / self.revealed - .5))
        model = (low, self.pre, self.post) if self.mode != "uniform" else (0., 0., 0.)
        samples = 3072 if game_state.game_clock > .01 * self.remaining else 512
        seed = self.rng.getrandbits(64)
        if self.belief and state.street >= 4:
            self.wtl, _ = self.belief.range_at(state, active, low, seed,
                                               3 if samples == 3072 else 1)
            eq = self.wtl[0] + .5*self.wtl[1]
        else:
            eq = equities(hand, state.board, active, seed, samples, *model,
                          reply=self.mode in ("reply", "reply-chips", "line", "horizon", "blend", "hybrid", "ensemble"))
        self.estimated = eq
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
            if ((self.mode == "guard" or self.river_risk) and state.street == 6
                    and due >= .15 * STARTING_STACK
                    and state.stacks[active] - due <= STARTING_STACK // 2):
                fold = stressed_fold(aggressive_share, odds, eq)
                if self.river_risk:
                    estimate = self.river_risk.estimate(aggressive_share)
                    adjusted = stressed_fold(estimate, odds, eq)
                    self.river_risk.tested += 1
                    self.river_risk.changed += adjusted != fold
                    fold = adjusted
                if fold:
                    if self.river_risk and eq >= odds:
                        self.river_risk.folds += 1
                    return FoldAction()
            if due and eq < odds + (.025 + .035 * active if state.street < 6 else 0):
                return FoldAction()
        return CheckAction() if CheckAction in legal else CallAction()


if __name__ == "__main__":
    mode = os.environ.get("RIFFLE_BOT_MODE", "match")
    if mode not in CANDIDATES and mode not in SEARCH and mode not in ("match", "risk", "finish", "reply", "line", "horizon", "blend", "trained", "hybrid", "selective", "priced", "clustered", "cluster-safe", "calibrated", "legacy", "ensemble", "field"):
        raise ValueError("RIFFLE_BOT_MODE must be match, risk, reply, finish, line, horizon, blend, trained, hybrid, selective, priced, clustered, calibrated, legacy, field, ensemble, cluster-safe, candidate, candidate-priced, search or search-candidate")
    run_bot(Player(mode=mode), parse_args())
