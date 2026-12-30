"""Exercise the deployed Python and native policy using MIT's pinned 2026 skeleton.

From the repo root with an existing competition/sources.py cache
    g++ -std=c++17 -O2 -shared -fPIC competition/engine23/kernel.cpp -o /tmp/kernel23.so
    python3 competition/engine23/test_prices.py "$cache" /tmp/kernel23.so POLICY.bin
"""
import argparse
import ctypes as ct
import os
from pathlib import Path
import random
import sys
import tempfile


def exercise(args):
    from skeleton.actions import CallAction, CheckAction, DiscardAction, RaiseAction
    from skeleton.states import RoundState, TerminalState
    from engine23.player import Priced, history

    ids = {r + s: 4 * i + j for i, r in enumerate("23456789TJQKA")
           for j, s in enumerate("cdhs")}
    os.environ[("RIFFLE_PRICED", "RIFFLE_CLUSTERED", "RIFFLE_CALIBRATED")[args.mode]] = str(args.book)
    policy = Priced(ct.CDLL(str(args.kernel.resolve())), ids, args.mode)
    rng = random.Random(2301)
    lookup = policy.lookup
    rows, nodes = set(), set()

    def observe(handle, inputs, length, out):
        result = lookup(handle, inputs, length, out)
        assert result >= 0 or result == -2, (result, list(inputs))
        assert out[9] not in nodes and out[10] not in rows
        nodes.add(out[9])
        rows.add(out[10])
        return result

    policy.lookup = observe

    def start():
        return RoundState(0, 0, [1, 2], [399, 398],
                          [["As", "Ad", "4c"], ["2c", "2d", "7h"]], [], None)

    def advance(state, action):
        assert type(action) in state.legal_actions()
        if isinstance(action, RaiseAction):
            lo, hi = state.raise_bounds()
            assert lo <= action.amount <= hi
        if isinstance(action, DiscardAction):
            # The skeleton mutates these lists in place. Isolate sibling paths.
            state = state._replace(hands=[h[:] for h in state.hands], board=state.board[:])
        successor = state.proceed(action)
        if isinstance(successor, TerminalState):
            return successor
        # Additional public cards ordinarily arrive from the match runner.
        if successor.street != state.street and successor.street in (2, 5, 6):
            new_cards = {2: ["Qs", "8d"], 5: ["2s"], 6: ["Td"]}[successor.street]
            successor = successor._replace(board=successor.board + new_cards)
        return successor

    def visit(state, log):
        if isinstance(state, TerminalState):
            return
        assert history(state) == log
        seat = state.button % 2
        view = state._replace(hands=[h if i == seat else [] for i, h in enumerate(state.hands)])
        move = policy.choose(view, seat, rng)
        if move is not None:
            assert type(move) in state.legal_actions()
            if isinstance(move, RaiseAction):
                lo, hi = state.raise_bounds()
                assert lo <= move.amount <= hi
        legal = state.legal_actions()
        if DiscardAction in legal:
            visit(advance(state, DiscardAction(2)), log)
            return
        if len(legal) == 1 or state.stacks[seat] == 0:
            assert isinstance(move, CheckAction)
        visit(advance(state, CallAction() if CallAction in legal else CheckAction()), log)
        if RaiseAction not in legal:
            return
        street = state.street - 1 if state.street else 0
        raises = sum(item[0] == street for item in log)
        if raises >= 2:
            return
        # Independently generate the trained grid in *street-local* chips.
        prior = 400 - state.stacks[seat] - state.pips[seat]
        pot_after_call = 2 * (prior + max(state.pips))
        targets = [400 - prior]
        # At the root fold/call/half/jam exhaust the four policy slots.
        if street or state.button:
            targets.append(max(state.pips) + pot_after_call)
        if not raises:
            targets.append(max(state.pips) + pot_after_call // 2)
        for target in sorted(set(targets)):
            if target <= 400 - prior:
                successor = advance(state, RaiseAction(target))
                visit(successor, log + [(street, seat, prior + target)])

    visit(start(), [])
    assert len(nodes) == len(rows) == 6909 and policy.skips["off_tree"] == 0
    policy.lookup = lookup

    def facing(opening, river):
        state = start()
        for move in (RaiseAction(opening), RaiseAction(12), CallAction(),
                     DiscardAction(2), CheckAction(), DiscardAction(2), CheckAction(),
                     RaiseAction(12), CallAction(), CheckAction(), CheckAction(), RaiseAction(river)):
            state = advance(state, move)
        assert history(state) == [(0, 0, opening), (0, 1, 12), (3, 1, 24), (5, 1, 24 + river)]
        return state

    # A legal off-grid wager cannot re-enter the policy just because the
    # later commitments happen to match a familiar on-grid history.
    for opening, river in [(4, 25), (5, 24)]:
        assert policy.choose(facing(opening, river), 0, rng) is None
    assert policy.skips["off_tree"] == 2
    print(f"MIT skeleton: {len(nodes)} distinct decisions, "
          f"{policy.skips['unvisited']} unvisited rows, two off-grid histories rejected")


def main():
    if not __debug__:
        raise RuntimeError("tests require assertions")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("kernel", type=Path)
    parser.add_argument("book", type=Path)
    parser.add_argument("--mode", type=int, choices=(0, 1, 2), default=0)
    args = parser.parse_args()
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from sources import prepare
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        prepare(args.cache, [], stage=root)
        sys.path.insert(0, str(root / "0" / "python_skeleton"))
        exercise(args)


if __name__ == "__main__":
    main()
