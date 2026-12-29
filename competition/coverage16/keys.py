"""Check discard and history-key eligibility against the reviewed policy binary."""
from collections import Counter
from pathlib import Path
import struct
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from modern15.coverage import read


def audit(cache):
    raw = read(cache, "cfr_strategy.bin")
    # Format and action bits are from the pinned release's cpp_cfr.py V2
    # and abstraction.py, respectively. Never load or execute the guest bot.
    records = struct.iter_unpack("<BBHHBBB66x", memoryview(raw)[24:])
    street_total, passive = Counter(), Counter()
    for _, street, _, _, _, history, flags in records:
        if street in (4, 5, 6):
            if flags >> 6 != 3:
                raise ValueError("unexpected post-discard flags")
            street_total[street] += 1
            if history == 1:
                if flags & 1:
                    raise ValueError("found a passive-history key allowing a fold")
                passive[street] += 1
    if street_total != {4: 89651, 5: 105135, 6: 85419}:
        raise ValueError("unexpected binary")
    for street in sorted(street_total):
        print(f"Street {street}: {street_total[street]} post-discard keys, "
              f"{passive[street]} passive histories, none allowing a fold")


if __name__ == "__main__":
    audit(Path(sys.argv[1]))
