"""Fixed offline replay: identical public states for several player paths.

    record   play N hands once on the stand-in rules and write the fixture
    replay   feed the recorded states to each path and count differing actions

A path is `label=mode` followed by optional `;NAME=VALUE` environment
settings, for example
    'signed=candidate;RIFFLE_CANDIDATE=q0.h4.bin;RIFFLE_CANDIDATE_SHA256=ef42...'

The replay is open loop. Every path is asked at the hero's recorded decision
points and the recorded action is the one that continues the hand, so all
paths see exactly the same states. This uses the stand-in skeleton unless
--skeleton names the pinned one, and it measures whether actions differ. It
says nothing about which path wins.

The fixture header names the environment it was recorded in. The default
player's actions are not bit-identical across platforms, so a path equals
the recording only in that environment. Paths compared with each other in
one run are always computed in the same environment.
"""
import argparse
import ctypes as ct
from hashlib import sha256
import json
import os
from pathlib import Path
import platform
import random
import re
import sys

HERE = Path(__file__).resolve().parent
RANKS, SUITS = "23456789TJQKA", "cdhs"
DECK = [r + s for r in RANKS for s in SUITS]
STREETS = (0, 2, 3, 4, 5, 6)
SEGMENT = 50
# Share of the pot after calling. Half and full pot are sizes the trained
# tree knows. The others are the unusual sizes public opponents use.
SIZES = (.5, .5, 1., 1., .33, .4, .6, .75, 1.25, 1.5, 2.5)


# What must agree with the fixture header for the recording to be reproduced
# exactly. The compiler fixes the standard library whose std::sort orders
# tied holdings in equity.cpp, the C library supplies exp(), and the
# interpreter drives the scripted opponent. numpy is recorded but the
# default player does not import it.
EXACT_KEYS = ("system", "machine", "libc", "compiler", "python")


def compiler_of(kernel):
    """Compiler named in an ELF kernel's .comment section. None when absent, as in Mach-O."""
    found = re.findall(rb"GCC: \([^\0\n]{0,80}\) [0-9][^\0\n]{0,40}|clang version [^\0\n]{1,80}",
                       Path(kernel).read_bytes())
    return "; ".join(sorted({x.decode("ascii", "replace") for x in found})) or None


def environment(kernel):
    """Platform, interpreter, numpy and kernel compiler. No host, user or path names."""
    try:
        from importlib.metadata import version
        numpy = version("numpy")
    except Exception:
        numpy = None
    # macOS ships its C library with the system and gives it no version of its own.
    mac = platform.mac_ver()[0]
    return dict(system=platform.system(), machine=platform.machine(),
                libc=" ".join(platform.libc_ver()).strip() or (f"macOS {mac}" if mac else None),
                python=platform.python_version(), numpy=numpy, compiler=compiler_of(kernel))


def environment_gaps(recorded, here):
    """Names of the settings that keep `here` from being the recording environment."""
    if not recorded:
        return ["environment (the fixture header names none)"]
    minor = lambda text: ".".join(str(text).split(".")[:2])
    gaps = []
    for key in EXACT_KEYS:
        a, b = recorded.get(key), here.get(key)
        if key == "python":
            a, b = minor(a), minor(b)
        # An unknown compiler cannot be shown to be the recording one.
        if a != b or (key == "compiler" and a is None):
            gaps.append(key)
    return gaps


def describe(env):
    env = env or {}
    return (f"{env.get('system')} {env.get('machine')}, {env.get('libc') or 'no libc version'}, "
            f"{env.get('compiler') or 'unknown compiler'}, Python {env.get('python')}, numpy {env.get('numpy')}")


def setup(code, kernel, skeleton):
    """Import one copy of the player against one kernel. Once per process."""
    os.environ["RIFFLE_KERNEL"] = str(Path(kernel).resolve())
    sys.path[:0] = [str(Path(skeleton).resolve()), str(Path(code).resolve())]
    import player
    from skeleton import actions, states
    player.kernel.hand_rank.argtypes = [ct.POINTER(ct.c_int), ct.c_int]
    player.kernel.hand_rank.restype = ct.c_int
    return player, actions, states


LETTER = {"FoldAction": "f", "CallAction": "c", "CheckAction": "k", "RaiseAction": "r",
          "DiscardAction": "d"}


def code(action):
    return LETTER[type(action).__name__] + "".join(str(x) for x in action)


def decode(actions, text):
    kind = next(k for k, v in LETTER.items() if v == text[0])
    return getattr(actions, kind)(*([int(text[1:])] if text[1:] else []))


def legal(state, action, actions):
    if type(action) not in state.legal_actions():
        return False
    if isinstance(action, actions.RaiseAction):
        lo, hi = state.raise_bounds()
        return lo <= action.amount <= hi
    if isinstance(action, actions.DiscardAction):
        return action.card in range(3)
    return True


def advance(state, action, cards, states):
    """Apply one action, then deal the public cards a new street brings."""
    after = state.proceed(action)
    if isinstance(after, states.TerminalState) or after.street == state.street:
        return after
    if after.street == 2:
        return after._replace(board=cards[6:8])
    if after.street in (5, 6):
        return after._replace(board=after.board + [cards[3 + after.street]])
    return after


def view(state, seat, reveal=False):
    return state._replace(hands=[h if i == seat or reveal else [] for i, h in enumerate(state.hands)])


def settle(player, state, terminal):
    """Chips won by each seat. A fold already carries them."""
    if any(terminal.deltas):
        return list(terminal.deltas), False
    ranks = []
    for hand in state.hands:
        ids = [player.IDS[c] for c in (*hand, *state.board)]
        ranks.append(player.kernel.hand_rank((ct.c_int * 8)(*ids), 8))
    paid = 400 - state.stacks[0]
    sign = (ranks[0] > ranks[1]) - (ranks[0] < ranks[1])
    return [sign * paid, -sign * paid], True


class Sizer:
    """Scripted opponent with on-tree and unusual bet sizes. Not a strong bot."""

    def __init__(self, player, actions, seed):
        self.player, self.actions, self.rng = player, actions, random.Random(seed)

    def act(self, state, seat):
        a, rng = self.actions, self.rng
        options = state.legal_actions()
        hand = state.hands[seat]
        if a.DiscardAction in options or len(options) == 1:
            if a.DiscardAction not in options:
                return a.CheckAction()
            shares = self.player.equities(hand, state.board, seat, rng.getrandbits(64), 256, 0., 0., 0.)
            return a.DiscardAction(max(range(3), key=shares.__getitem__))
        strength = self.player.equities(hand, state.board, seat, rng.getrandbits(64), 256, 0., 0., 0.)
        due = state.pips[1-seat] - state.pips[seat]
        pot = 800 - sum(state.stacks)
        roll = rng.random()
        wants = strength > (.8 if due else .64) or roll < (.03 if due else .1)
        if a.RaiseAction in options and wants and rng.random() < (.5 if due else .7):
            lo, hi = state.raise_bounds()
            if rng.random() < .04:
                return a.RaiseAction(hi)
            target = state.pips[1-seat] + round((pot + due) * rng.choice(SIZES))
            return a.RaiseAction(min(hi, max(lo, target)))
        if not due:
            return a.CheckAction()
        return a.CallAction() if strength >= due / (pot + due) + .13 or roll > .96 else a.FoldAction()


def deal(seed, hand):
    digest = sha256(f"replay24:{seed}:{hand}".encode()).digest()
    return random.Random(int.from_bytes(digest[:8], "big")).sample(DECK, 10)


def rounds(n):
    """Segment and official round number of fixture hand n.

    Each segment is a fresh match start of SEGMENT hands with new players and
    a zero bankroll. The last segment sits at the end of a match instead, so
    the lead lock and the final-hand rule are exercised too.
    """
    segment, k = divmod(n, SEGMENT)
    return segment, k + 1


def record(args):
    player, actions, states = setup(args.code, args.kernel, args.skeleton)
    if args.hands % SEGMENT:
        raise ValueError(f"hands must be a multiple of {SEGMENT}")
    lines = [json.dumps(dict(fixture=3, seed=args.seed, hands=args.hands, segment=SEGMENT,
                             driver="match", opponent="replay24.Sizer", clock=60.0,
                             environment=environment(args.kernel)),
                        separators=(",", ":"))]
    total = 0
    for n in range(args.hands):
        segment, number = rounds(n)
        if number == 1:
            hero = player.Player(mode="match", seed=args.seed + segment)
            villain = Sizer(player, actions, args.seed + 1000 + segment)
            bankroll = 0
        if segment == args.hands // SEGMENT - 1:
            number += states.NUM_ROUNDS - SEGMENT
        seat, cards = n % 2, deal(args.seed, n)
        game = states.GameState(bankroll, 60., number)
        state = states.RoundState(0, 0, [1, 2], [399, 398], [cards[:3], cards[3:6]], [], None)
        hero.handle_new_round(game, view(state, seat), seat)
        moves = []
        while True:
            actor = state.button % 2
            if actor == seat:
                action = hero.get_action(game, view(state, seat), seat)
            else:
                action = villain.act(state, actor)
            if not legal(state, action, actions):
                raise RuntimeError(f"hand {n}: illegal {action} by seat {actor}")
            moves.append([actor, code(action)])
            after = advance(state, action, cards, states)
            if isinstance(after, states.TerminalState):
                last = after.previous_state
                deltas, shown = settle(player, last, after)
                break
            state = after
        hero.handle_round_over(game, states.TerminalState(deltas, view(last, seat, shown)), seat)
        lines.append(json.dumps(dict(n=n, segment=segment, round=number, hero=seat, cards=cards,
                                     bankroll=bankroll, moves=moves, deltas=deltas, shown=shown),
                                separators=(",", ":")))
        bankroll += deltas[seat]
        total += deltas[seat]
    body = "\n".join(lines) + "\n"
    Path(args.out).write_text(body)
    print(json.dumps(dict(hands=args.hands, hero_chips=total, decisions=sum(
        m[0] == json.loads(row)["hero"] for row in lines[1:] for m in json.loads(row)["moves"]),
        sha256=sha256(body.encode()).hexdigest())))


def parse_path(text):
    label, _, rest = text.partition("=")
    mode, *pairs = rest.split(";")
    env = dict(p.split("=", 1) for p in pairs if p)
    if not label or not mode:
        raise ValueError(f"bad path {text!r}")
    return label, mode, env


class scoped:
    """Set environment variables for the construction of one player."""

    def __init__(self, env):
        self.env = env

    def __enter__(self):
        self.old = {k: os.environ.get(k) for k in self.env}
        os.environ.update(self.env)

    def __exit__(self, *exc):
        for k, v in self.old.items():
            os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)


class Recorded:
    """Stands in for a player and returns the fixture's own hero actions."""
    live = None

    def handle_new_round(self, *args):
        pass

    handle_round_over = handle_new_round


def run_path(player, actions, states, fixture, mode, env, seed):
    """Ask one fresh player at every recorded hero decision. Open loop."""
    agent, agents, taken, illegal = None, [], [], 0
    for row in fixture:
        if agent is None or row["round"] in (1, states.NUM_ROUNDS - SEGMENT + 1):
            # A fresh player per segment, as the recording had.
            if mode is None:
                agent = Recorded()
            else:
                with scoped(env):
                    agent = player.Player(mode=mode, seed=seed + row["segment"])
            agents.append(agent)
        seat, cards = row["hero"], row["cards"]
        game = states.GameState(row["bankroll"], 60., row["round"])
        state = states.RoundState(0, 0, [1, 2], [399, 398], [cards[:3], cards[3:6]], [], None)
        agent.handle_new_round(game, view(state, seat), seat)
        for actor, text in row["moves"]:
            if actor == seat:
                answer = (decode(actions, text) if mode is None
                          else agent.get_action(game, view(state, seat), seat))
                illegal += not legal(state, answer, actions)
                taken.append((row["n"], state.street, code(answer)))
            state = advance(state, decode(actions, text), cards, states)
        # The same last state the recording handed to the driver.
        terminal = states.TerminalState(row["deltas"], view(state.previous_state, seat, row["shown"]))
        agent.handle_round_over(game, terminal, seat)
    report = dict(mode=mode, env={k: (Path(v).name if "/" in v else v) for k, v in env.items()},
                  decisions=len(taken), illegal=illegal)
    if mode is None:
        return taken, report
    report["lead_protection"] = dict(on=all(agent.protect for agent in agents),
                                     locked_hands=sum(agent.locked for agent in agents))
    for agent in agents:
        table = getattr(agent, "trained", None)
        if table is not None:
            report["policy"] = getattr(table, "book", None)
            add(report, "lookups", {str(k): list(v) for k, v in table.stats.items()})
            add(report, "fallback", getattr(table, "skips", None))
            add(report, "translated", getattr(table, "translated", None))
        add(report, "switches", {str(k): v for k, v in getattr(agent, "switches", {}).items()} or None)
        if getattr(agent, "live", None):
            add(report, "live", {k: v for k, v in agent.live.summary().items() if k != "policies"})
            agent.live.close()
    return taken, report


def add(total, key, part):
    """Sum counters of the same shape across the players of one path."""
    def merge(a, b):
        if isinstance(b, dict):
            return {k: merge((a or {}).get(k), v) for k, v in {**(a or {}), **b}.items()} if a else b
        if isinstance(b, list):
            return [merge(x, y) for x, y in zip(a, b)] if a else b
        return b if a is None else a + b
    if part is not None:
        total[key] = merge(total.get(key), part)


def differing(a, b):
    out = {str(s): [0, 0] for s in STREETS}
    for x, y in zip(a, b):
        assert x[:2] == y[:2]
        out[str(x[1])][0] += 1
        out[str(x[1])][1] += x[2] != y[2]
    return dict(by_street=out, decisions=len(a), differing=sum(v[1] for v in out.values()))


def load_fixture(path):
    text = Path(path).read_text()
    rows = [json.loads(line) for line in text.splitlines()]
    return rows[0], rows[1:], sha256(text.encode()).hexdigest()


def replay(args):
    player, actions, states = setup(args.code, args.kernel, args.skeleton)
    head, fixture, digest = load_fixture(args.fixture)
    recorded, check = run_path(player, actions, states, fixture, None, {}, head["seed"])
    if check["illegal"]:
        raise RuntimeError("the fixture holds an action these rules reject")
    results, taken = {}, {}
    for text in args.path:
        label, mode, env = parse_path(text)
        taken[label], results[label] = run_path(player, actions, states, fixture, mode, env, head["seed"])
    labels = list(taken)
    compare = {}
    for label in labels:
        compare[f"{label} vs recorded"] = differing(taken[label], recorded)
    for i, a in enumerate(labels):
        for b in labels[i+1:]:
            compare[f"{b} vs {a}"] = differing(taken[b], taken[a])
    here = environment(args.kernel)
    gaps = environment_gaps(head.get("environment"), here)
    out = dict(fixture=dict(file=Path(args.fixture).name, sha256=digest, **head),
               skeleton="stand-in" if getattr(sys.modules["skeleton"], "STANDIN", False) else "external",
               environment=here, recording_environment=not gaps, environment_gaps=gaps,
               paths=results, compare=compare)
    text = json.dumps(out, indent=1)
    if args.out:
        Path(args.out).write_text(text + "\n")
    for key, value in compare.items():
        print(key, value["differing"], "of", value["decisions"], "differ;",
              " ".join(f"{s}:{d}/{n}" for s, (n, d) in value["by_street"].items()))
    if gaps:
        print(f"NOTE: not the recording environment ({', '.join(gaps)} differ). Recorded on "
              f"{describe(head.get('environment'))}; running on {describe(here)}. Counts against "
              "'recorded' include platform differences; only paths run here compare like with like.")
    return out


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--code", type=Path, default=HERE.parent, help="competition directory to import")
    parser.add_argument("--skeleton", type=Path, default=HERE / "standin",
                        help="directory holding a skeleton package (default: the stand-in)")
    parser.add_argument("--kernel", type=Path, required=True, help="equity.so built from engine23/kernel.cpp")
    sub = parser.add_subparsers(dest="command", required=True)
    one = sub.add_parser("record")
    one.add_argument("out", type=Path)
    one.add_argument("--hands", type=int, default=300)
    one.add_argument("--seed", type=int, default=2401)
    two = sub.add_parser("replay")
    two.add_argument("fixture", type=Path)
    two.add_argument("--path", action="append", required=True)
    two.add_argument("--out", type=Path)
    args = parser.parse_args(argv)
    return record(args) if args.command == "record" else replay(args)


if __name__ == "__main__":
    main()
