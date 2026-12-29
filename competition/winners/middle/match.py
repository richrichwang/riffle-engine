"""Run offline duplicate 2023 River of Blood matches against the published final_bot."""
import argparse
from collections import Counter
from contextlib import contextmanager, redirect_stdout
from hashlib import sha256
from importlib.metadata import version
from itertools import combinations
import json
from pathlib import Path
import random
import socket
import subprocess
import sys
import tempfile

from fixtures import prepare

HERE = Path(__file__).resolve().parent


def build(root):
    subprocess.run(["g++", "-std=c++17", "-O3", "-fPIC", "-shared",
                    str(HERE / "river.cpp"), "-o", str(root / "river.so")], check=True)


def stream(seed, role):
    return int.from_bytes(sha256(f"2023:{seed}:{role}".encode()).digest()[:8], "big")


def worker(root, fd, role, mode, seed):
    sys.path.insert(0, str(root / "0/python_skeleton"))
    from skeleton.runner import Runner
    random.seed(int(seed))
    if role == "riffle":
        from adapter import Riffle
        bot = Riffle(root / "river.so", mode, int(seed))
    else:
        sys.path.insert(0, str(root / "1/final_bot"))
        from player import Player
        bot = Player()
    with socket.socket(fileno=int(fd)) as guest, guest.makefile("rw") as io:
        Runner(bot, io).run()


class Wire:
    def __init__(self, socketfile):
        self.file = socketfile
        self.write = socketfile.write
        self.flush = socketfile.flush

    def readline(self):
        self.raw = self.file.readline()
        return self.raw


@contextmanager
def launch(engine, root, name, role, seed, mode):
    class Audited(engine.Player):
        def query(self, state, message, log):
            start = len(log)
            result = super().query(state, message, log)
            code = next(key for key, action in engine.DECODE.items() if type(result) is action)
            expected = code + (str(result[0]) if result else "")
            if self.game_clock <= 0 or len(log) != start or self.socketfile.raw.strip() != expected:
                raise RuntimeError(f"{role} invalid response or timeout {log[start:]}")
            if isinstance(state, engine.RoundState):
                self.actions[code] += 1
            return result

    bot = Audited(name, str(root))
    bot.actions = Counter()
    host, guest = socket.socketpair()
    with host, guest:
        host.settimeout(engine.CONNECT_TIMEOUT)
        fd = guest.fileno()
        child = subprocess.Popen([sys.executable, str(HERE / "match.py"), "worker", str(root),
                                  str(fd), role, mode, str(stream(seed, role))],
                                 pass_fds=(fd,), cwd=root, stdout=subprocess.DEVNULL)
        guest.close()
        try:
            with host.makefile("rw") as io:
                bot.socketfile = Wire(io)
                yield bot
                io.write("Q\n")
                io.flush()
            if child.wait(timeout=5):
                raise RuntimeError(f"{role} exited unsuccessfully")
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()


def play(engine, root, mode, seed, seat):
    from adapter import Evaluator
    evaluator = Evaluator(root / "river.so")
    digest = sha256()

    class AuditGame(engine.Game):
        showdowns = mismatches = 0

        def log_round_state(self, players, state):
            if state.street == state.button == 0:
                order = state.hands[0] + state.hands[1] + state.deck.cards
                if len(set(map(str, order))) != 52:
                    raise RuntimeError("invalid deck")
                digest.update("".join(map(str, order)).encode("ascii"))
            super().log_round_state(players, state)

        def log_terminal_state(self, players, result):
            state = result.previous_state
            if engine.FoldAction not in state.legal_actions():
                self.showdowns += 1
                board = state.deck.peek(state.final_street)
                a, b = (evaluator.rank(list(map(str, h + board))) for h in state.hands)
                chips = result.deltas[0]
                if (a > b) - (a < b) != (chips > 0) - (chips < 0):
                    # The official engine calls eval7 on the entire hand. On
                    # disagreement, use a slower best-five reference for diagnosis.
                    self.mismatches += 1
                    x, y = (max(engine.eval7.evaluate(list(c))
                                for c in combinations(h + board, 5)) for h in state.hands)
                    detail = dict(mode=mode, seed=seed, seat=seat,
                                  board=[str(c) for c in board],
                                  holes=[[str(c) for c in h] for h in state.hands],
                                  engine_delta=chips, best5=(x > y) - (x < y),
                                  riffle=(a > b) - (a < b))
                    print(json.dumps(detail), file=sys.stderr, flush=True)
            super().log_terminal_state(players, result)

    game = AuditGame()
    runs = 0
    with (launch(engine, root, "A", "riffle", seed, mode) as us,
          launch(engine, root, "B", "guest", seed, mode) as guest,
          open("/dev/null", "w") as quiet, redirect_stdout(quiet)):
        # No bot has access to the game process's random stream. The engine
        # creates and shuffles a fresh eval7 Deck once at the start of each round.
        random.seed(stream(seed, "deck"))
        players = [us, guest] if not seat else [guest, us]
        for _ in range(engine.NUM_ROUNDS):
            game.log.clear()
            game.run_round(players)
            deals = game.log[2:4]
            if len(deals) != 2 or any(" dealt " not in line for line in deals):
                raise RuntimeError("missing deal record")
            runs += any(line.startswith("Run [") for line in game.log)
            if us.bankroll + guest.bankroll:
                raise RuntimeError("non-zero-sum hand")
            players.reverse()
        return dict(mode=mode, seed=seed, seat=seat, chips=us.bankroll,
                    hands=engine.NUM_ROUNDS, deals=digest.hexdigest(), runs=runs,
                    showdowns=game.showdowns, rank_mismatches=game.mismatches,
                    actions=[dict(p.actions) for p in (us, guest)],
                    seconds=[round(engine.STARTING_GAME_CLOCK - p.game_clock, 4)
                             for p in (us, guest)])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--seed", type=int, default=23001)
    parser.add_argument("--pairs", type=int, default=1)
    parser.add_argument("--modes", nargs="+", default=["match"],
                        choices=["match", "chips", "baseline", "no-probe", "no-counter", "old-pre"])
    args = parser.parse_args()
    if version("eval7") != "0.1.11" or args.pairs < 1:
        parser.error("Use eval7==0.1.11 and at least one pair")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        prepare(args.cache, stage=root)
        build(root)
        sys.path.insert(0, str(root / "0"))
        sys.path.insert(0, str(root / "0/python_skeleton"))
        import engine
        for seed in range(args.seed, args.seed + args.pairs):
            deals = None
            for mode in args.modes:
                for seat in (0, 1):
                    row = play(engine, root, mode, seed, seat)
                    if deals and deals != row["deals"]:
                        raise RuntimeError("duplicate deal mismatch")
                    deals = row["deals"]
                    print(json.dumps(row, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    if sys.argv[1:2] == ["worker"]:
        worker(Path(sys.argv[2]), *sys.argv[3:])
    else:
        main()
