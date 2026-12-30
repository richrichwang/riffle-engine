"""Compare compressed C++ game traces with MIT's pinned 2026 engine.

From the repository root with pkrbot 1.0.4 and the existing opponent cache
    g++ -std=c++17 -O2 -fopenmp competition/train22/game_test.cpp -o /tmp/game_test
    python3 competition/train22/test_rules.py "$cache" /tmp/game_test
"""
import argparse
from importlib.metadata import version
from pathlib import Path
import subprocess
import sys
import tempfile


class PublicDeck:
    def __init__(self, dealt, cards):
        # Engine reveals peek(2), then indices 3 and 4. Insert an arbitrary
        # unseen burn card at index 2. It never reaches either player's view.
        burn = next(c for c in cards if c not in dealt)
        self.runout = dealt[6:8] + [burn] + dealt[8:10]

    def peek(self, n):
        return self.runout[:n]


def replay(engine, cards, line):
    it = iter(map(int, line.split()))
    dealt = [cards[next(it)] for _ in range(10)]
    assert len(set(map(str, dealt))) == 10
    state = engine.RoundState(0, 0, [1, 2], [399, 398],
                              [dealt[:3], dealt[3:6]], PublicDeck(dealt, cards), [], None)
    actions = 0
    board = []
    while True:
        street = next(it)
        if street in (6, 7):
            break
        actor, paid0, paid1, chosen, n = [next(it) for _ in range(5)]
        assert state.button % 2 == actor
        assert state.stacks == [400-paid0, 400-paid1]
        assert state.street == (0 if street == 0 else street+1)
        assert state.board == board
        legal = state.legal_actions()
        moves = []
        for _ in range(n):
            value = next(it)
            if street in (1, 2):
                assert 0 <= value < 3
                move = engine.DiscardAction(value)
            elif value == -1:
                move = engine.FoldAction()
            elif value == 0:
                move = (engine.CheckAction() if paid0 == paid1 else engine.CallAction())
            else:
                target = value - (400-state.stacks[actor]) + state.pips[actor]
                lo, hi = state.raise_bounds()
                assert lo <= target <= hi
                move = engine.RaiseAction(target)
            assert type(move) in legal
            moves.append(move)
        actions += n
        if street in (1, 2):
            board.append(state.hands[actor][moves[chosen].card])
        state = state.proceed(moves[chosen])
        if street in (1, 2):
            # The official skeleton requires a forced check by the other seat.
            assert state.legal_actions() == {engine.CheckAction}
            state = state.proceed(engine.CheckAction())
        if not isinstance(state, engine.TerminalState):
            if state.street == 2:
                board = dealt[6:8]
            elif state.street in (5, 6) and len(board) < state.street:
                board.append(dealt[3 + state.street])
            assert state.board == board
    # The trainer shortcuts forced checks once all-in and both discards are in.
    while not isinstance(state, engine.TerminalState):
        assert street == 6 and state.stacks == [0, 0] and state.street >= 4
        assert engine.CheckAction in state.legal_actions()
        state = state.proceed(engine.CheckAction())
    net = next(it)
    assert next(it, None) is None and state.deltas == [net, -net]
    assert (state.previous_state.stacks[0] == state.previous_state.stacks[1]) == (street == 6)
    return actions


def main():
    if not __debug__:
        raise RuntimeError("Tests require assertions")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("game_test", type=Path)
    parser.add_argument("--traces", type=int, default=10000)
    args = parser.parse_args()
    if not 1 <= args.traces <= 100000 or version("pkrbot") != "1.0.4":
        parser.error("need 1..100000 traces and pkrbot 1.0.4")
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from sources import prepare
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        prepare(args.cache, [], stage=root)
        sys.path.insert(0, str(root / '0'))
        import engine
        cards = [engine.pkrbot.Card(r+s) for r in "23456789TJQKA" for s in "cdhs"]
        count = moves = 0
        with subprocess.Popen([str(args.game_test.resolve()), str(args.traces)],
                              text=True, stdout=subprocess.PIPE) as generator:
            for line in generator.stdout:
                count += 1
                try:
                    moves += replay(engine, cards, line)
                except Exception as exc:
                    raise AssertionError(f"trace {count}: {line}") from exc
            assert generator.wait() == 0
        assert count == args.traces
        print(f"MIT 2026 matched {count} terminal payoffs and {moves} legal menu entries")


if __name__ == "__main__":
    main()
