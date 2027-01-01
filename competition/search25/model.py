"""Real-time river search for the MIT Pokerbots 2026 player. See README.md in this folder.

Three parts, all opt-in through the player's `search` modes:

  Lines   the action model behind both tracked ranges (belief22's likelihood
          tables on public strength bins)
  Tree    the river betting abstraction, in the kernel's layout
  Search  what the player calls: track, solve within the clock, act

Only public actions, public cards and the player's own cards are read. The
opponent's hidden cards enter after a showdown, to update its action model.
"""

from collections import Counter
import ctypes as ct
import os
import random
from time import perf_counter

from belief22.model import Belief, context, history
from skeleton.actions import CallAction, CheckAction, DiscardAction, FoldAction, RaiseAction
from skeleton.states import BIG_BLIND, NUM_ROUNDS, STARTING_STACK

MAX_ACTIONS = 6          # per decision, as in kernel.cpp
HEADER = 8               # leading doubles of the kernel's answer
BASE_PRIOR = .012        # seconds a hand of the underlying policy is assumed to cost before any is measured
SOLVE_PRIOR = .3         # river solves per hand assumed before any is counted
OVERHEAD = .002          # seconds one solve costs outside the iterations
FEWEST = 16              # below this many iterations the solve is skipped
# Which river decisions the search takes: all, only those facing a wager, or only unopened ones.
SCOPES = ("all", "facing", "open")
# Where the solved subgame starts. "street": at the first river decision, so the equilibrium itself
# accounts for the river actions already taken. "node": at the current decision, with both ranges
# first updated by the line model for those river actions.
ROOTS = ("street", "node")
KINDS = {FoldAction: "fold", CallAction: "call", CheckAction: "check", RaiseAction: "raise"}


def options(env=None):
    """Strategy switches of the search modes. Unset variables keep these defaults."""
    env = os.environ if env is None else env

    def number(name, default, low, high, kind=float):
        text = env.get(name)
        if text is None:
            return default
        value = kind(text)
        if not low <= value <= high:
            raise ValueError(f"{name} must be within {low}..{high}")
        return value

    def sizes(name, default):
        text = env.get(name)
        values = default if text is None else tuple(float(x) for x in text.split(",") if x)
        if not 1 <= len(values) <= 3 or not all(.05 <= x <= 20 for x in values):
            raise ValueError(f"{name} takes one to three pot fractions within 0.05..20")
        return tuple(sorted(set(values)))

    scope = env.get("RIFFLE_SEARCH_SCOPE", "facing")
    if scope not in SCOPES:
        raise ValueError(f"RIFFLE_SEARCH_SCOPE must be one of {', '.join(SCOPES)}")
    root = env.get("RIFFLE_SEARCH_ROOT", "street")
    if root not in ROOTS:
        raise ValueError(f"RIFFLE_SEARCH_ROOT must be one of {', '.join(ROOTS)}")
    return dict(scope=scope, root=root, iterations=number("RIFFLE_SEARCH_ITERATIONS", 100, FEWEST, 5000, int),
                min_pot=number("RIFFLE_SEARCH_MIN_POT", 8, 0, 2 * STARTING_STACK, int),
                floor=number("RIFFLE_SEARCH_FLOOR", .1, 0, 1),
                purify=number("RIFFLE_SEARCH_PURIFY", .05, 0, .49),
                # Exponent on the opponent's line likelihoods: 0 ignores its earlier betting, above 1 trusts it more.
                sharpen=number("RIFFLE_SEARCH_SHARPEN", 1., 0, 4),
                margin=number("RIFFLE_SEARCH_MARGIN", 8., 0, 60),
                cap_ms=number("RIFFLE_SEARCH_CAP_MS", 400., 1, 5000),
                raises=number("RIFFLE_SEARCH_MAX_RAISES", 3, 1, 6, int),
                shove=number("RIFFLE_SEARCH_SHOVE", 2., 0, 400),
                measure=number("RIFFLE_SEARCH_MEASURE", 0, 0, 1, int),
                # 0 ignores the clock and always runs every iteration. For tests and offline
                # replays, where the same seed must give the same actions. Never for a match.
                timed=number("RIFFLE_SEARCH_TIMED", 1, 0, 1, int),
                bet_sizes=sizes("RIFFLE_SEARCH_BETS", (.5, 1.)),
                raise_sizes=sizes("RIFFLE_SEARCH_RAISES", (1.,)))


class Lines(Belief):
    """Likelihood of a betting line by strength bin, for one player.

    For the opponent this is belief22's model unchanged: fold frequencies from
    every opportunity, the other actions from hands shown down. For ourselves
    (`own`) every decision is known with its cards, so the counts are complete
    and belief22's formula only supplies the prior.
    """

    OWN_PRIOR = 12

    def __init__(self, kernel, ids, own=False):
        super().__init__(kernel, ids)
        self.own = own
        self.mine = Counter()

    def likelihood(self, e, bucket):
        prior = super().likelihood(e, bucket)
        if not self.own or (not e.price and not e.can_raise):
            return prior
        key = context(e)
        return ((self.mine[key, bucket, e.move] + self.OWN_PRIOR * prior)
                / (self.mine[key, bucket, "total"] + self.OWN_PRIOR))

    def observe(self, events, labels):
        """Count one finished hand. `labels` are the player's strength bins, or None if never shown."""
        for e in events:
            if not e.price and not e.can_raise:
                continue      # a forced check says nothing
            key = context(e)
            self.actions[e.move] += 1
            bucket = None if labels is None else labels[0 if e.street == 0 else e.street - 3]
            if self.own:
                self.mine[key, bucket, e.move] += 1
                self.mine[key, bucket, "total"] += 1
                continue
            self.actual[key, e.move] += 1
            self.actual[key, "total"] += 1
            if bucket is not None:
                self.shown[key, bucket, e.move] += 1
                self.shown[key, bucket, "total"] += 1


class Tree:
    """The river betting tree handed to the kernel.

    rows[i] = [actor, actions, amount, first child]; moves[i] names node i's
    actions in order: "f" fold, "k" check or call, or an integer, the river
    wager raised to. A leaf's amount is what the winner takes from the loser
    over the whole hand. Seat 1 (the big blind) acts first.

    `path` holds the river actions already taken ("k" or a wager). A wager on
    the path that the abstraction lacks replaces the nearest abstract size at
    that decision, so the tree always contains the real line. `focus` is the
    node the path leads to, or None when the path is impossible.

    `start` = (seat to act, river wagers of seats 0 and 1, wagers made so far,
    whether anyone has acted) roots the tree at a later river decision instead.
    """

    def __init__(self, paid, stack, path=(), bet_sizes=(.5, 1.), raise_sizes=(1.,), raises=3, shove=2.,
                 start=None):
        if not (0 < paid < STARTING_STACK and stack == STARTING_STACK - paid):
            raise ValueError("river commitments do not add up")
        seat, pips, made, acted = start or (1, (0, 0), 0, False)
        if seat not in (0, 1) or not all(type(x) is int and 0 <= x <= stack for x in pips) or \
                pips[seat] > pips[1 - seat] or (start and path):
            raise ValueError("not a river decision")
        self.paid, self.stack = paid, stack
        self.bet_sizes, self.raise_sizes, self.raises, self.shove = bet_sizes, raise_sizes, raises, shove
        self.rows, self.moves, self.focus = [[0, 0, 0, 0]], [()], None
        self._grow(0, seat, tuple(pips), made, bool(acted), tuple(path))

    def sizes(self, seat, pips, made):
        """Wagers the abstraction offers the seat to act, each a legal raise."""
        owed, mine = pips[1 - seat], pips[seat]
        if owed >= self.stack or made >= self.raises:
            return []
        pot = 2 * self.paid + 2 * owed                      # after matching the wager faced
        least = min(self.stack, owed + max(owed - mine, BIG_BLIND))
        found = set()
        for fraction in (self.raise_sizes if owed else self.bet_sizes):
            level = min(self.stack, max(least, owed + int(round(fraction * pot))))
            # Do not leave a stub behind: less than a third of the pot it would create.
            if 3 * (self.stack - level) <= 2 * self.paid + 2 * level:
                level = self.stack
            found.add(level)
        if self.stack - owed <= self.shove * pot:
            found.add(self.stack)
        return sorted(found)

    def _grow(self, node, seat, pips, made, checked, path):
        owed, mine = pips[1 - seat], pips[seat]
        facing = owed > mine
        wagers = self.sizes(seat, pips, made)
        forced = path[0] if path else None
        if forced is not None and forced != "k":
            if not (type(forced) is int and owed < self.stack and forced <= self.stack
                    and forced >= min(self.stack, owed + max(owed - mine, BIG_BLIND))):
                return              # not a legal wager here: leave focus unset
            if forced not in wagers:
                if wagers:
                    wagers.remove(min(wagers, key=lambda w: (abs(w - forced), w)))
                wagers = sorted(set(wagers) | {forced})
        moves = (["f", "k"] if facing else ["k"]) + wagers[:MAX_ACTIONS - 2]
        if type(forced) is int and forced not in moves:
            moves[-1] = forced
        first = len(self.rows)
        self.rows[node] = [seat, len(moves), 0, first]
        self.moves[node] = tuple(moves)
        self.rows.extend([0, 0, 0, 0] for _ in moves)
        self.moves.extend(() for _ in moves)
        if path is not None and not path:
            self.focus = node
        for offset, move in enumerate(moves):
            child = first + offset
            rest = path[1:] if path and path[0] == move else None
            if move == "f":
                self.rows[child] = [seat, 0, self.paid + mine, 0]
            elif move == "k" and (facing or checked):
                self.rows[child] = [2, 0, self.paid + owed, 0]
            elif move == "k":
                self._grow(child, 1 - seat, pips, made, True, rest)
            else:
                after = (move, owed) if seat == 0 else (owed, move)
                self._grow(child, 1 - seat, after, made + 1, True, rest)

    def locate(self, path):
        """The decision a river path leads to in this tree, or None."""
        node = 0
        for token in path:
            if token not in self.moves[node]:
                return None
            node = self.rows[node][3] + self.moves[node].index(token)
            if not self.rows[node][1]:
                return None
        return node

    def flat(self):
        return [x for row in self.rows for x in row]


def river_line(state):
    """(first river state, actions since) for a river decision: "k" for a check, else the wager raised to."""
    states = []
    while state is not None and state.street == 6:
        states.append(state)
        state = state.previous_state
    states.reverse()
    path = []
    for before, after in zip(states, states[1:]):
        seat = before.button % 2
        path.append(after.pips[seat] if after.pips[seat] > before.pips[seat] else "k")
    return states[0], tuple(path)


class Budget:
    """How much of the match clock one river solve may use.

    The clock the engine reports at the start of every hand is the only truth:
    it includes the wire, the interpreter and the underlying policy. From it and
    the time measured inside the search this keeps the cost per hand of
    everything that is not search (the first hand, which carries the start-up,
    is left out), reserves that cost for every hand still to come with half as
    much again, and keeps a fixed margin on top. What is left is for solving.

    One solve gets the larger of an even share over the solves still expected
    and SHARE of what is left, never more than the cap. The second term spends
    earlier: this player's matches are usually decided early and then locked,
    so the solves expected later often never happen. It cannot overspend,
    because it is a fraction of what is left at that moment.

    The cost of an iteration is learned from the solves themselves. One solve
    can be far off (the process loses the processor for a while), so a single
    measurement moves the estimate by at most 40%, and every skipped solve
    moves it a little back toward the starting value: a bad moment cannot
    switch the search off for the rest of the match. A solve that cannot have
    FEWEST iterations is skipped.
    """

    UNIT = 16e-6             # seconds per iteration per tree node before any solve is measured
    SHARE = .006             # of the clock left for solving, for one solve

    def __init__(self, margin, cap, hands=NUM_ROUNDS):
        self.margin, self.cap, self.hands = margin, cap, hands
        self.clock = None        # the engine's clock at the start of the current hand
        self.in_hand = 0.        # seconds inside the search during the current hand
        self.first = True
        self.base = 0.           # seconds outside the search over the hands counted
        self.counted = 0
        self.spent = 0.          # seconds inside the search, measured here
        self.solves = 0
        self.unit = self.UNIT

    def open(self, clock):
        """A hand starts and the engine reports this clock."""
        if self.clock is not None:
            if self.first:
                self.first = False
            else:
                self.base += max(0., self.clock - clock - self.in_hand)
                self.counted += 1
        self.clock, self.in_hand = clock, 0.

    def charge(self, seconds):
        self.spent += seconds
        self.in_hand += seconds

    def rate(self):
        """Seconds a hand costs outside the search: the measured mean, held toward BASE_PRIOR early on."""
        return (self.base + BASE_PRIOR * 25) / (self.counted + 25)

    def plan(self, played, nodes, iterations):
        """(iterations, hard stop in ms) for a solve now, or None to skip it."""
        if self.clock is None:
            return None
        remaining = max(1, self.hands - played)
        available = self.clock - self.in_hand - self.margin - 1.5 * self.rate() * remaining
        if available <= 0:
            return None
        pace = (self.solves + SOLVE_PRIOR * 25) / (played + 25)
        allowance = min(self.cap, max(available / max(1., pace * remaining), self.SHARE * available))
        each = self.unit * nodes
        chosen = min(iterations, int((allowance - OVERHEAD) / each))
        if chosen < FEWEST:
            self.unit += .05 * (self.UNIT - self.unit)
            return None
        return chosen, 1000 * min(self.cap, max(.004, 2 * (chosen * each + OVERHEAD)))

    def record(self, kernel_ms, iterations, nodes):
        self.solves += 1
        if iterations > 0 and nodes > 0 and kernel_ms > 0:
            seen = min(3 * self.unit, kernel_ms / 1000 / (iterations * nodes))
            self.unit += .2 * (seen - self.unit)


class Search:
    """Range tracking and in-play river solving on top of an existing policy."""

    def __init__(self, kernel, ids, seed=None, env=None):
        self.kernel, self.ids = kernel, ids
        ints, doubles = ct.POINTER(ct.c_int), ct.POINTER(ct.c_double)
        kernel.search_river.argtypes = [ints, ints, ct.c_int, doubles, doubles, ints, ct.c_int,
                                        ct.c_int, ct.c_double, ct.c_int, doubles]
        kernel.search_river.restype = ct.c_int
        kernel.search_labels.argtypes = [ints, ct.c_int, ct.c_int, ct.c_int, ct.c_int, ints]
        kernel.search_labels.restype = ct.c_int
        self.options = options(env)
        self.them, self.us = Lines(kernel, ids), Lines(kernel, ids, own=True)
        self.rng = random.Random(None if seed is None else seed ^ 0x5ea7c4)
        self.budget = Budget(self.options["margin"], self.options["cap_ms"] / 1000)
        self.own_low, self.own_tosses = 5, 8        # same prior as the player's count for the opponent
        self.solution = None                        # this hand's solved river: (tree, strategy rows)
        self.round = 0
        self.touched = 0                            # this hand: 0 untouched, 1 search agreed, 2 search changed an action
        self.results = [[0, 0], [0, 0], [0, 0]]     # hands and chips by `touched`: a description, not a cause
        self.tally, self.swaps = Counter(), Counter()
        self.kernel_ms = self.slowest_ms = 0.
        self.exploitability = []
        self.error = None

    # ---- hooks -----------------------------------------------------------------------------

    def new_hand(self, game_state):
        self.solution = None
        self.touched = 0
        self.round = game_state.round_num
        self.budget.open(game_state.game_clock)

    def act(self, game_state, state, active, base, low, locked, remaining):
        """The action to play: the solver's on a river decision it may solve, else `base`."""
        if isinstance(base, DiscardAction):
            hand = [self.ids[c] // 4 for c in state.hands[active]]
            if len(hand) == 3:
                self.own_tosses += 1
                self.own_low += hand[base.card] <= min(hand[:base.card] + hand[base.card + 1:])
            return base
        legal = state.legal_actions()
        if state.street != 6 or locked or remaining <= 1 or not {RaiseAction, CallAction} & legal:
            return base
        self.tally["decisions"] += 1
        started = perf_counter()
        try:
            chosen = self.river(game_state, state, active, low, legal)
        except Exception as error:      # never let the search cost a hand: play the underlying policy
            if os.environ.get("RIFFLE_SEARCH_STRICT") == "1":
                raise
            self.tally["errors"] += 1
            self.error = f"{type(error).__name__}: {error}"
            chosen = None
        self.budget.charge(perf_counter() - started)
        if chosen is None or type(chosen) not in legal:
            return base
        changed = type(chosen) is not type(base) or chosen != base
        self.tally["played"] += 1
        self.tally["changed"] += changed
        self.touched = max(self.touched, 1 + changed)
        self.swaps[f"{KINDS[type(base)]}>{KINDS[type(chosen)]}"] += 1
        return chosen

    def hand_over(self, terminal, active, locked):
        """Update both action models from the finished hand. Our own actions under a locked lead are not policy."""
        last = terminal.previous_state
        self.results[self.touched][0] += 1
        self.results[self.touched][1] += terminal.deltas[active]
        other = last.hands[1 - active]
        revealed = len(other) == 2 and len(last.board) == 6
        if revealed:
            shown = self.ids[last.board[2 + active]]
            labels = self.labels(last.board, other, shown)
        self.them.observe(history(last, active, True, revealed), labels if revealed else None)
        if locked:
            return
        mine = last.hands[active]
        if len(mine) == 3 and not last.board:
            labels = self.labels([], mine[:2], self.ids[mine[2]])
        elif len(mine) == 2 and len(last.board) >= 4:
            labels = self.labels(last.board, mine, self.ids[last.board[3 - active]])
        else:
            return
        self.us.observe(history(last, 1 - active, True, revealed), labels)

    # ---- the river -------------------------------------------------------------------------

    def labels(self, board, pair, third):
        cards = [self.ids[c] for c in board]
        a, b = (self.ids[c] for c in pair)
        out = (ct.c_int * 4)()
        count = self.kernel.search_labels((ct.c_int * 6)(*cards), len(cards), a, b, third, out)
        if count < 1:
            raise ValueError("invalid cards for strength labels")
        return list(out[:count])

    def river(self, game_state, state, active, low, legal):
        first, path = river_line(state)
        if first.pips[0] or first.pips[1] or first.button != 1 or first.stacks[0] != first.stacks[1]:
            return None
        stack = first.stacks[0]
        paid = STARTING_STACK - stack
        if stack <= 0 or len(state.board) != 6 or len(state.hands[active]) != 2:
            return None
        if 2 * paid + sum(state.pips) < self.options["min_pot"]:
            self.tally["small"] += 1
            return None
        facing = state.pips[1 - active] > state.pips[active]
        if self.options["scope"] != "all" and (self.options["scope"] == "facing") != facing:
            self.tally["out_of_scope"] += 1
            return None
        node, o = None, self.options
        if self.solution is not None and o["root"] == "street":
            node = self.solution[0].locate(path)
            self.tally["reused"] += node is not None
        if node is None:
            sizes = o["bet_sizes"], o["raise_sizes"], o["raises"], o["shove"]
            if o["root"] == "street":
                tree = Tree(paid, stack, path, *sizes)
            else:
                wagers = sum(type(token) is int for token in path)
                tree = Tree(paid, stack, (), *sizes, start=(active, tuple(state.pips), wagers, bool(path)))
            if tree.focus is None or tree.rows[tree.focus][0] != active:
                self.tally["unmapped"] += 1
                return None
            plan = (o["iterations"], 6e4)
            if o["timed"]:
                plan = self.budget.plan(game_state.round_num - 1, len(tree.rows), o["iterations"])
            if plan is None:
                self.tally["no_time"] += 1
                return None
            answer = self.solve(state, active, low, tree, *plan)
            if answer[0] < FEWEST:
                # Stopped by the clock almost at once: not a strategy worth playing.
                self.tally["too_few"] += 1
                return None
            self.solution = tree, answer
            node = tree.focus
        tree, rows = self.solution
        moves = tree.moves[node]
        weights = list(rows[HEADER + node * MAX_ACTIONS:HEADER + node * MAX_ACTIONS + len(moves)])
        best = max(weights)
        if not best > 0:
            return None
        weights = [w if w >= self.options["purify"] or w == best else 0. for w in weights]
        move = self.rng.choices(moves, weights)[0]
        if move == "f":
            return FoldAction()
        if move == "k":
            return CheckAction() if CheckAction in legal else CallAction()
        if RaiseAction not in legal:
            return CallAction() if CallAction in legal else CheckAction()
        low_bound, high_bound = state.raise_bounds()
        return RaiseAction(min(high_bound, max(low_bound, move)))

    def solve(self, state, active, low, tree, iterations, stop_ms):
        """Both ranges at the start of the river, then the kernel. Returns its answer."""
        factors = [None, None]
        # Rooted at the start of the river, earlier streets only: the solver itself says who bets what.
        # Rooted at this decision, the line model also accounts for the river actions so far.
        last = 6 if self.options["root"] == "node" else 5
        factors[1 - active] = [f ** self.options["sharpen"]
                               for f in self.them.factors([e for e in history(state, active) if e.street <= last])]
        factors[active] = self.us.factors([e for e in history(state, 1 - active) if e.street <= last])
        lows = [0., 0.]
        lows[1 - active] = low
        lows[active] = min(.96, max(0., 1.5 * self.own_low / self.own_tosses - .5))
        floor = self.options["floor"]
        flat = tree.flat()
        out = (ct.c_double * (HEADER + len(tree.rows) * MAX_ACTIONS))()
        code = self.kernel.search_river(
            (ct.c_int * 6)(*(self.ids[c] for c in state.board)),
            (ct.c_int * 2)(*(self.ids[c] for c in state.hands[active])), active,
            (ct.c_double * 4)(lows[0], lows[1], floor, floor),
            (ct.c_double * 40)(*factors[0], *factors[1]),
            (ct.c_int * len(flat))(*flat), len(tree.rows), iterations, stop_ms,
            self.options["measure"], out)
        if code < 1:
            raise RuntimeError(f"river kernel refused the subgame: {code}")
        self.budget.record(out[1], code, len(tree.rows))
        self.tally["solves"] += 1
        self.tally["iterations"] += code
        self.tally["cut_short"] += code < iterations
        self.tally["nodes"] += len(tree.rows)
        self.kernel_ms += out[1]
        self.slowest_ms = max(self.slowest_ms, out[1])
        if self.options["measure"]:
            self.exploitability.append(out[2] / (2 * (STARTING_STACK - state.stacks[active] - state.pips[active])))
        return out

    def summary(self):
        """Counters for the harness. Nothing here feeds back into play."""
        out = dict(self.tally)
        out.update(seconds=round(self.budget.spent, 4), kernel_ms=round(self.kernel_ms, 2),
                   slowest_ms=round(self.slowest_ms, 2), unit_us=round(self.budget.unit * 1e6, 3),
                   base_ms_per_hand=round(1000 * self.budget.base / max(1, self.budget.counted), 3),
                   options={k: list(v) if isinstance(v, tuple) else v for k, v in self.options.items()},
                   own_actions=dict(self.us.actions), their_actions=dict(self.them.actions),
                   swaps=dict(self.swaps),
                   hands=dict(zip(("untouched", "agreed", "changed"), ([n, chips] for n, chips in self.results))))
        if self.exploitability:
            ordered = sorted(self.exploitability)
            out["exploitability_of_pot"] = dict(mean=sum(ordered) / len(ordered), median=ordered[len(ordered) // 2],
                                                worst=ordered[-1])
        if self.error:
            out["error"] = self.error
        return out
