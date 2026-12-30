#!/usr/bin/env python3
"""Inspect a fixed Toss or Hold'em river hand in Riffle's bundled policy."""

import hashlib
import json
from pathlib import Path
import struct
import sys


ENGINE = Path(__file__).resolve().parents[1] / "competition" / "engine23"
HEADER = struct.Struct("<12Q")
ROW = struct.Struct("<4H")
# These two row IDs belong to the exact history in test_prices.cpp.
# Use the native engine's priced_action for other hands or betting lines.
PRICES = ((24, 1_287_552), (48, 1_288_128))


def load_policy():
    manifest = json.loads((ENGINE / "records" / "sha256.json").read_text(encoding="utf-8"))
    data = (ENGINE / "priced.bin").read_bytes()
    if hashlib.sha256(data).hexdigest() != manifest["priced.bin"]:
        raise ValueError("priced.bin failed its SHA-256 check")
    magic, version, _, deals, scale, mode, _, rows, *_ = HEADER.unpack_from(data)
    if (magic, version, scale, mode) != (0x334B434150464952, 2301, 2, 0):
        raise ValueError("the policy format or hand features differ from this example")
    if len(data) != HEADER.size + rows * ROW.size + 8:
        raise ValueError("unexpected length for priced.bin")
    mixes = []
    for bet, index in PRICES:
        weights = ROW.unpack_from(data, HEADER.size + index * ROW.size)
        if sum(weights) != 65_535:
            raise ValueError(f"missing or invalid strategy at row {index}")
        mixes.append((bet, [weight / 65_535 for weight in weights]))
    return deals, mixes


def main():
    try:
        deals, mixes = load_policy()
    except (OSError, KeyError, TypeError, ValueError, struct.error) as exc:
        sys.exit(f"Cannot read the example policy ({exc}).\n"
                 "Extract the complete Riffle v3.0.0 source archive and retry.")

    print(f"Toss or Hold'em  |  {deals:,} training deals  |  priced.bin verified")
    print("You start with As Ad 4c. The first two board cards are Qs 8d.")
    print("Your opponent exposes 7h and you expose 4c. Both become community cards.")
    print("You keep As Ad. The board runs out Qs 8d 7h 4c 2s Td.")
    print("The river is complete. No cards remain to improve your hand.")
    print()
    print("You raised to 4, faced a raise to 12 and called. You called 12 on the flop.")
    print("Both players checked the turn. The river pot is 48 chips before the bet.")
    print()
    print("Bet     Call equity     Fold      Call     Pot raise    All-in")
    for bet, (fold, call, raise_pot, shove) in mixes:
        threshold = bet / (48 + 2 * bet)
        print(f"{bet:>3}  {threshold:>13.2%}  {fold:>7.2%}   {call:>7.2%}"
              f"   {raise_pot:>10.2%}   {shove:>7.2%}")
    print()
    print("Call equity is the break-even share of the final pot if you call.")
    print("The last four columns show how often the trained policy takes each action.")


if __name__ == "__main__":
    main()
