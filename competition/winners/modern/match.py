"""Offline seat-swapped matches against the pinned GTO Wizard AI sponsor entry."""

import argparse
import json
import random
import socket
import subprocess
import sys
from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path


def worker(cache, seed, fd):
    sys.path.insert(0, str(cache / "engine/python_skeleton"))
    from skeleton.runner import Runner

    from player import Player

    policy = Player(cache / "auction.so", seed)
    with socket.socket(fileno=fd) as sock, sock.makefile("rw") as file:
        Runner(policy, file).run()


@contextmanager
def launch(cache, seed, engine, ours):
    class Audited(engine.Player):
        def query(self, state, packet, log):
            before = len(log)
            outcome = super().query(state, packet, log)
            if self.game_clock <= 0 or len(log) != before:
                raise RuntimeError(f"{self.name} invalid action or timeout: {log}")
            if isinstance(state, engine.RoundState):
                self.count += 1
                if isinstance(outcome, engine.BidAction):
                    self.bids.append(outcome.amount)
            return outcome

    if ours:
        sock, guest = socket.socketpair()
        with guest:
            cmd = [
                sys.executable,
                str(Path(__file__).resolve()),
                "worker",
                str(cache),
                str(seed),
                str(guest.fileno()),
            ]
            proc = subprocess.Popen(cmd, pass_fds=(guest.fileno(),))
    else:
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            listener.settimeout(8)
            cmd = [str(cache / "wizard"), "-h", "127.0.0.1", str(listener.getsockname()[1])]
            proc = subprocess.Popen(cmd, cwd=cache / "gtowiz/csrc", stdout=subprocess.DEVNULL)
            try:
                sock, _ = listener.accept()
                sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            except BaseException:
                proc.kill()
                proc.wait()
                raise
    try:
        player = Audited("A" if ours else "B", "")
        player.count = 0
        player.bids = []
        sock.settimeout(engine.STARTING_GAME_CLOCK)
        with sock, sock.makefile("rw") as file:
            player.socketfile = file
            yield player
            file.write("Q\n")
            file.flush()
        if proc.wait(timeout=5):
            raise RuntimeError("nonzero exit")
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()


def play(cache, seed, seat):
    sys.path.insert(0, str(cache / "engine"))
    import engine

    random.seed(seed)
    game = engine.Game()
    digest = sha256()
    with (
        launch(cache, seed ^ 202414, engine, True) as us,
        launch(cache, seed, engine, False) as peer,
    ):
        players = [peer, us] if seat else [us, peer]
        for _ in range(engine.NUM_ROUNDS):
            game.log.clear()
            game.run_round(players)
            cards = game.log[2:4]
            if len(cards) != 2 or any("dealt" not in line for line in cards):
                raise RuntimeError("bad deal records")
            digest.update("|".join(l[2:] for l in cards).encode())
            if us.bankroll + peer.bankroll:
                raise RuntimeError("nonzero sum")
            players.reverse()
        if len(us.bids) != len(peer.bids):
            raise RuntimeError("inconsistent auction")
        return {
            "seed": seed,
            "seat": seat,
            "hands": engine.NUM_ROUNDS,
            "deals": digest.hexdigest(),
            "chips": us.bankroll,
            "actions": [p.count for p in (us, peer)],
            "auctions": len(us.bids),
            "bidChips": [sum(p.bids) for p in (us, peer)],
            "seconds": [round(engine.STARTING_GAME_CLOCK - p.game_clock, 5) for p in (us, peer)],
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--seed", type=int, default=142400)
    parser.add_argument("--pairs", type=int, default=1)
    args = parser.parse_args()
    if args.pairs < 1:
        parser.error("At least one pair required")
    from sources import verify

    verify(args.cache)
    for seed in range(args.seed, args.seed + args.pairs):
        a = play(args.cache.resolve(), seed, 0)
        print(json.dumps(a), flush=True)
        b = play(args.cache.resolve(), seed, 1)
        if a["deals"] != b["deals"]:
            raise RuntimeError("duplicate deck seed did not replay")
        print(json.dumps(b), flush=True)


if __name__ == "__main__":
    if sys.argv[1:2] == ["worker"]:
        worker(Path(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]))
    else:
        main()
