"""DEVELOPMENT-ONLY scripted opponents for the pinned MIT Pokerbots 2026 engine.

These exist to put unusual bet sizes and discard patterns in front of a policy
during development screening (screen.py). They are weak on purpose, they are
not part of any confirmation, and a result against them says nothing about
playing strength. confirm.py refuses them outside stage "development".

    dev-sizes   bets and raises sizes the trained betting tree does not hold: slivers of the
                pot, odd fractions and overbets up to several pots
    dev-click   raises the legal minimum whenever it may, again and again in one street
    dev-toss    plain half-pot and pot bets, but discards its highest card unless that card
                pairs; the opposite of keeping the best two
    dev-medley  every hand draws one of the three betting styles and one of four discard
                rules from its seed stream

Every bot is deterministic given the seed it is started with: all its choices
come from one private random stream and the public state. None reads a clock.
Each uses a coarse rank-count score of its own cards, not an equity. The code
is written for this file and takes nothing from the pinned opponents.

    python3 competition/dev24/opponents.py digests
    python3 competition/dev24/opponents.py worker ROOT FD NAME SEED    (started by confirm.py)

A bot's digest is the SHA-256 of its name, a newline and this file, so a change
anywhere in the file changes every digest. screen.py records the digests.
"""
from collections import Counter
import hashlib
from pathlib import Path
import random
import sys

PREFIX = "dev-"
RANKS = "23456789TJQKA"
STACK = 400
# Shares of the pot after calling. The trained tree's menu is built on half pot and pot;
# none of these is either.
ODD_SIZES = (.08, .12, .22, .37, .61, .83, 1.35, 1.9, 2.75)
SMALL, LARGE = ODD_SIZES[:5], ODD_SIZES[4:]
actions = None      # the skeleton's action classes, set by attach()


def attach(module):
    """Use the action classes of the skeleton this process plays under."""
    global actions
    actions = module


def rank(card):
    return RANKS.index(card[0])


def made(cards):
    """(class, rank) of the best holding among these cards: 0 high card .. 7 four of a kind."""
    counts = Counter(rank(c) for c in cards)
    suits = Counter(c[1] for c in cards)
    groups = sorted(((n, r) for r, n in counts.items()), reverse=True)
    most, top = groups[0]
    pairs = [r for n, r in groups if n >= 2]
    present = set(counts) | ({-1} if 12 in counts else set())       # the ace also plays low
    straight = max((high for high in range(3, 13) if all(high - k in present for k in range(5))), default=None)
    if most >= 4:
        return 7, top
    if most == 3 and len(pairs) >= 2:
        return 6, top
    if max(suits.values()) >= 5:
        return 5, max(rank(c) for c in cards if suits[c[1]] >= 5)
    if straight is not None:
        return 4, straight
    if most == 3:
        return 3, top
    if len(pairs) >= 2:
        return 2, max(pairs)
    if most == 2:
        return 1, top
    return 0, max(counts)


def score(hand, board):
    """A coarse 0..1 score of the hole cards. Higher is better. Not an equity."""
    ranks = sorted((rank(c) for c in hand), reverse=True)
    if not board:
        paired = len(set(ranks)) < len(ranks)
        suited = max(Counter(c[1] for c in hand).values()) >= 2
        return min(1., (ranks[0] + ranks[1]) / 30 + .3 * paired + .06 * suited)
    mine, shared = made([*hand, *board]), made(board)
    lift = mine[0] - shared[0] + (.5 if mine[0] == shared[0] and mine[1] > shared[1] else 0)
    return max(0., min(1., .1 + .12 * ranks[0] / 12 + .27 * lift + .04 * mine[0]))


# ---- Discard rules: index of the card to give up among three -----------------------------

def toss_highest(hand, board, rng):
    """Give up the highest card, unless it pairs another card held or shown."""
    seen = Counter(rank(c) for c in (*hand, *board))
    order = sorted(range(3), key=lambda i: (seen[rank(hand[i])] > 1, -rank(hand[i]), i))
    return order[0]


def toss_lowest(hand, board, rng):
    return min(range(3), key=lambda i: (rank(hand[i]), i))


def toss_middle(hand, board, rng):
    return sorted(range(3), key=lambda i: (rank(hand[i]), i))[1]


def toss_any(hand, board, rng):
    return rng.randrange(3)


def toss_keeping_best(hand, board, rng):
    """Keep the two cards that score best with the board. The ordinary rule."""
    return max(range(3), key=lambda i: (score([c for j, c in enumerate(hand) if j != i], board), -i))


# ---- Betting styles ----------------------------------------------------------------------

class Scripted:
    """One private random stream, legal sizing, and the discard and betting hooks."""
    name = None
    toss = staticmethod(toss_keeping_best)

    def __init__(self, seed):
        self.rng = random.Random(f"{self.name}:{int(seed)}")
        self.raises = 0

    def handle_new_round(self, game_state, round_state, active):
        self.raises, self.street = 0, 0

    def handle_round_over(self, game_state, terminal_state, active):
        pass

    def get_action(self, game_state, round_state, active):
        legal = round_state.legal_actions()
        if actions.DiscardAction in legal:
            return actions.DiscardAction(self.toss(list(round_state.hands[active]), list(round_state.board), self.rng))
        if legal == {actions.CheckAction}:
            return actions.CheckAction()
        if round_state.street != self.street:
            self.raises, self.street = 0, round_state.street
        due = round_state.pips[1 - active] - round_state.pips[active]
        pot = 2 * STACK - sum(round_state.stacks)
        strength = score(round_state.hands[active], round_state.board)
        action = self.bet(round_state, active, legal, strength, due, pot)
        self.raises += isinstance(action, actions.RaiseAction)
        return action

    def size(self, state, active, share, due, pot):
        """A raise to `share` of the pot after calling, moved inside the legal bounds."""
        low, high = state.raise_bounds()
        target = state.pips[1 - active] + max(1, round((pot + due) * share))
        return actions.RaiseAction(min(high, max(low, target)))

    @staticmethod
    def stay(legal):
        return actions.CheckAction() if actions.CheckAction in legal else actions.CallAction()

    def bet(self, state, active, legal, strength, due, pot):
        raise NotImplementedError


class Sizes(Scripted):
    """Off-menu sizes: slivers and odd fractions as probes and bluffs, overbets for value and as bluffs."""
    name = "dev-sizes"

    def bet(self, state, active, legal, strength, due, pot):
        roll, may = self.rng.random(), actions.RaiseAction in legal and self.raises < 3
        price = due / (pot + due)
        if not due:
            if may and (strength > .5 or roll < .3):
                menu = LARGE if strength > .62 or roll < .1 else SMALL
                return self.size(state, active, self.rng.choice(menu), due, pot)
            return actions.CheckAction()
        if may and (strength > .72 or roll < .06):
            return self.size(state, active, self.rng.choice(ODD_SIZES), due, pot)
        if strength >= price + .08 or price < .12 or roll > .93:
            return actions.CallAction()
        return actions.FoldAction()


class Click(Scripted):
    """The legal minimum raise, as often as the rules allow it in a street."""
    name = "dev-click"

    def bet(self, state, active, legal, strength, due, pot):
        roll = self.rng.random()
        limit = 12 if strength > .6 else 5 if strength > .35 else 2 + (roll < .5)
        if actions.RaiseAction in legal and self.raises < limit:
            return actions.RaiseAction(state.raise_bounds()[0])
        if not due:
            return actions.CheckAction()
        price = due / (pot + due)
        return actions.CallAction() if strength >= price - .05 or price < .2 or roll > .9 else actions.FoldAction()


class Toss(Scripted):
    """Half-pot and pot bets only. What is unusual is the discard: the highest card goes."""
    name = "dev-toss"
    toss = staticmethod(toss_highest)

    def bet(self, state, active, legal, strength, due, pot):
        roll, may = self.rng.random(), actions.RaiseAction in legal and self.raises < 2
        price = due / (pot + due)
        if may and (strength > (.7 if due else .5) or roll < .08):
            return self.size(state, active, 1. if strength > .75 else .5, due, pot)
        if not due:
            return actions.CheckAction()
        return actions.CallAction() if strength >= price + .05 or roll > .95 else actions.FoldAction()


class Medley(Scripted):
    """A new betting style and a new discard rule every hand, drawn from the seed stream."""
    name = "dev-medley"
    STYLES = (Sizes.bet, Click.bet, Toss.bet)
    TOSSES = (toss_highest, toss_lowest, toss_middle, toss_any)

    def handle_new_round(self, game_state, round_state, active):
        super().handle_new_round(game_state, round_state, active)
        self.style = self.rng.choice(self.STYLES)
        self.toss = self.rng.choice(self.TOSSES)

    def bet(self, state, active, legal, strength, due, pot):
        return self.style(self, state, active, legal, strength, due, pot)


BOTS = {bot.name: bot for bot in (Sizes, Click, Toss, Medley)}


def is_local(name):
    return isinstance(name, str) and name.startswith(PREFIX)


def digest(name):
    """SHA-256 of the bot's name, a newline and this file."""
    if name not in BOTS:
        raise ValueError(f"unknown development opponent {name!r}; there are {', '.join(BOTS)}")
    return hashlib.sha256(name.encode() + b"\n" + Path(__file__).read_bytes()).hexdigest()


def worker(root, fd, name, seed):
    """One bot on the engine's socket, speaking through the pinned skeleton's own runner."""
    import socket
    sys.path.insert(0, str(Path(root) / "0/python_skeleton"))
    from skeleton import actions as skeleton_actions
    from skeleton.runner import Runner
    attach(skeleton_actions)
    agent = BOTS[name](seed)
    with socket.socket(fileno=int(fd)) as sock, sock.makefile("rw") as io:
        Runner(agent, io).run()


if __name__ == "__main__":
    if sys.argv[1:2] == ["worker"] and len(sys.argv) == 6:
        worker(*sys.argv[2:])
    elif sys.argv[1:] == ["digests"]:
        for bot in BOTS:
            print(digest(bot), bot)
    else:
        raise SystemExit(__doc__)
