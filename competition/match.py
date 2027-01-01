"""Play duplicate 1,000-hand matches in the pinned MIT 2026 engine on local Unix sockets."""

import argparse
from contextlib import contextmanager
from collections import Counter
from hashlib import sha256
from importlib import metadata, util
import json
from pathlib import Path
import random
import socket
import subprocess
import sys
import tempfile

import pkrbot

from sources import PINS, prepare

HERE = Path(__file__).resolve().parent


def seed_for(seed, stream):
    return int.from_bytes(sha256(f"{seed}:{stream}".encode()).digest()[:8], "big")


def seed_decks(seed):
    generator = random.Random(seed)
    original = pkrbot.Deck

    def constructor():
        deck = original()
        deck.rng = generator
        return deck

    pkrbot.Deck = constructor


def worker(root, fd, index, mode, seed):
    # Only the official wire protocol conveys game information to the bot.
    sys.path.insert(0, str(root / "0/python_skeleton"))
    from skeleton.runner import Runner
    seed = int(seed)
    random.seed(seed)
    seed_decks(seed_for(seed, "samples"))
    if index == "riffle":
        import os
        os.environ["RIFFLE_KERNEL"] = str(root / "equity.so")
        from player import Player
        agent = Player(mode=mode, seed=seed)
    else:
        filename = next(p for p in PINS[index]["files"] if p.endswith("/player.py"))
        sys.path.insert(0, str((root / index / filename).parent))
        spec = util.spec_from_file_location("guest", root / index / filename)
        module = util.module_from_spec(spec)
        spec.loader.exec_module(module)
        agent = module.Player()
        if index == "5":  # Private Random() instance in the public full CFR+ agent.
            agent.rng.seed(seed)
    with socket.socket(fileno=int(fd)) as sock, sock.makefile("rw") as io:
        Runner(agent, io).run()
    # Outside play, only the harness reads these counters. Linux VmHWM
    # excludes the engine and the other player's process.
    if index == "riffle" and (root / "measure").exists():
        status = Path("/proc/self/status").read_text().splitlines()
        peak = next(int(x.split()[1]) for x in status if x.startswith("VmHWM:"))
        metrics = dict(peak_kib=peak)
        # The strategy switches as the bot itself read them, for the runner to check against its plan.
        metrics["strategy"] = dict(lead_protection=agent.protect, locked_hands=agent.locked,
                                   translate_bp=getattr(getattr(agent, "trained", None), "near", None))
        if getattr(agent, "river_risk", None):
            metrics.update(agent.river_risk.summary())
        if getattr(agent, "trained", None):
            metrics["policy"] = agent.trained.stats
            if hasattr(agent.trained,"skips"):
                metrics["fallback"] = agent.trained.skips
            metrics["deals_trained"] = agent.trained.hands
            if getattr(agent.trained, "book", None):
                metrics["book"] = agent.trained.book
            if getattr(agent,"switches",None):
                metrics["switches"] = agent.switches
        if getattr(agent, "belief", None):
            metrics["belief"] = agent.belief.summary()
        if getattr(agent, "horizon", None):
            metrics["horizon"] = dict(tests=agent.horizon.tests, changed=agent.horizon.changed)
        if getattr(agent, "search", None):
            metrics["search"] = agent.search.summary()
        if getattr(agent, "live", None):
            metrics["live"] = agent.live.summary()
            agent.live.close()
        (root / "metrics.json").write_text(json.dumps(metrics))


class RecordedIO:
    def __init__(self, io):
        self.write, self.flush, self.read = io.write, io.flush, io.readline

    def readline(self):
        self.raw = self.read()
        return self.raw


def commitment(engine, state, action):
    """Classify the first decision that puts at least half the stack at risk."""
    seat = state.button % 2
    if isinstance(action, engine.RaiseAction):
        paid, kind = action.amount - state.pips[seat], "raise"
    elif isinstance(action, engine.CallAction):
        paid, kind = state.pips[1-seat] - state.pips[seat], "call"
    else:
        return None
    if state.stacks[seat] - paid <= engine.STARTING_STACK // 2:
        return f"{state.street}-{kind}"
    return None


@contextmanager
def launch(engine, root, name, index, mode, seed):
    class Audited(engine.Player):
        first = None
        breakdown = False

        def query(self, state, message, log):
            count = len(log)
            result = super().query(state, message, log)
            code = next(c for c, kind in engine.DECODE.items() if type(result) is kind)
            expected = code + (str(result[0]) if result else "")
            # The official query may quietly replace an illegal raise with a check/fold.
            if (self.game_clock <= 0 or len(log) != count
                    or self.socketfile.raw.strip() != expected):
                raise RuntimeError(f"{name}: invalid response or timeout {log[count:]}")
            if isinstance(state, engine.RoundState):
                self.actions[code] += 1
                if self.breakdown and self.first is None:
                    self.first = commitment(engine, state, result)
                    if self.first == "6-call":
                        # Holding this decision point fixed, folding loses prior commitments.
                        self.fold_chips = state.stacks[state.button % 2] - engine.STARTING_STACK
            return result

    participant = Audited(name, str(root))
    participant.actions = Counter()
    host, guest = socket.socketpair()
    with host, guest:
        host.settimeout(engine.PLAYER_TIMEOUT)
        fd = guest.fileno()
        cmd = [sys.executable, str(HERE / "match.py"), "worker", str(root),
               str(fd), index, mode, str(seed)]
        proc = subprocess.Popen(cmd, cwd=root, pass_fds=(fd,), stdout=subprocess.DEVNULL)
        guest.close()
        try:
            with host.makefile("rw") as io:
                participant.socketfile = RecordedIO(io)
                yield participant
                io.write("Q\n")
                io.flush()
            if proc.wait(timeout=5):
                raise RuntimeError(f"{index}: unsuccessful exit")
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()


def play(engine, root, opponent, mode, seed, seat, breakdown=False):
    original = pkrbot.Deck
    seed_decks(seed_for(seed, "deals"))
    try:
        game = engine.Game()
        with (launch(engine, root, "A", "riffle", mode, seed_for(seed, "hero")) as us,
              launch(engine, root, "B", opponent, "-", seed_for(seed, "opponent")) as them):
            players = [us, them] if not seat else [them, us]
            digest = sha256()
            us.breakdown = breakdown
            detail = {}
            for _ in range(engine.NUM_ROUNDS):
                game.log.clear()
                before, us.first = us.bankroll, None
                game.run_round(players)
                if breakdown:
                    key = us.first or "below-half"
                    entry = detail.setdefault(key, {"hands": 0, "chips": 0})
                    entry["hands"] += 1
                    entry["chips"] += us.bankroll - before
                    if key == "6-call":
                        entry["if_folded"] = entry.get("if_folded", 0) + us.fold_chips
                # Strip names from official player deal records to check identical deals.
                digest.update("|".join(line[2:] for line in game.log[2:4]).encode())
                if us.bankroll + them.bankroll:
                    raise RuntimeError("non-zero-sum hand")
                players.reverse()
            return dict(opponent=opponent, mode=mode, seed=seed, seat=seat, chips=us.bankroll,
                        hands=engine.NUM_ROUNDS, deals=digest.hexdigest(),
                        actions=[dict(p.actions) for p in (us, them)],
                        seconds=[round(engine.STARTING_GAME_CLOCK - p.game_clock, 4)
                                 for p in (us, them)], **({"half_stack": detail} if breakdown else {}))
    finally:
        pkrbot.Deck = original


def build(root, modes=(), timeout=90):
    command = json.loads((HERE / "commands.json").read_text())["build"]
    if set(modes).intersection(("search", "search-candidate")):
        # A superset of the candidate kernel, so every other mode runs on it too.
        command[command.index("equity.cpp")] = "search25/kernel.cpp"
    elif set(modes).intersection(("priced", "clustered", "calibrated", "cluster-safe", "ensemble", "field",
                                "candidate", "candidate-priced",
                                "trained", "trained-chips", "hybrid", "selective")):
        command[command.index("equity.cpp")] = "engine23/kernel.cpp"
    elif "legacy" in modes:
        command[command.index("equity.cpp")] = "train22/kernel.cpp"
    elif set(modes).intersection(("line", "horizon", "blend")):
        command[command.index("equity.cpp")] = "belief22/kernel.cpp"
    command[-1] = str(root / command[-1])
    subprocess.run(command, cwd=HERE, check=True, timeout=timeout)
    return command


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--ids", nargs="+", choices=["1", "2", "3", "4", "5"], default=["1"])
    parser.add_argument("--modes", nargs="+", choices=["match", "finish", "chips", "lowest", "uniform", "guard",
                                 "risk", "risk-chips", "reply", "reply-chips", "line", "horizon", "blend", "trained", "trained-chips", "hybrid", "selective", "priced", "clustered", "cluster-safe", "calibrated", "legacy", "ensemble", "field",
                                 "candidate", "candidate-priced", "search", "search-candidate"],
                        default=["match"])
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--pairs", type=int, default=1)
    parser.add_argument("--breakdown", action="store_true",
                        help="attribute hands to the first Riffle commitment of half its stack")
    parser.add_argument("--metrics", action="store_true",
                        help="record Linux bot peak RSS and optional risk counters after each match")
    args = parser.parse_args()
    if args.metrics and not Path("/proc/self/status").is_file():
        parser.error("--metrics needs Linux /proc/self/status")
    if metadata.version("pkrbot") != "1.0.4":
        parser.error("install pkrbot==1.0.4 per engine-2026")
    if args.pairs < 1:
        parser.error("provide at least one pair")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        prepare(args.cache, args.ids, stage=root)
        build(root, args.modes)
        if args.metrics:
            (root / "measure").touch()
        sys.path.insert(0, str(root / "0"))
        import engine
        for seed in range(args.seed, args.seed + args.pairs):
            digest = None
            for mode in args.modes:
                for opponent in args.ids:
                    for seat in (0, 1):
                        row = play(engine, root, opponent, mode, seed, seat, args.breakdown)
                        if args.metrics:
                            path = root / "metrics.json"
                            row["metrics"] = json.loads(path.read_text())
                            path.unlink()
                        if digest and row["deals"] != digest:
                            raise RuntimeError("duplicate hand sequence mismatch")
                        digest = row["deals"]
                        print(json.dumps(row, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    if sys.argv[1:2] == ["worker"]:
        worker(Path(sys.argv[2]), *sys.argv[3:])
    else:
        main()
