"""Check paired.py against hand-computed values and the archived confirmation figures."""
import hashlib
import json
from math import isclose, sqrt
from pathlib import Path

from paired import block, compare, index, paired, sign_flip_p, sign_p, t_quantile
from report import confidence

HERE = Path(__file__).resolve().parent

# Standard two-sided 95% t table values.
for df, value in [(1, 12.706205), (2, 4.302653), (5, 2.570582), (9, 2.262157), (30, 2.042272)]:
    assert isclose(t_quantile(df), value, abs_tol=2e-6), (df, t_quantile(df))

# Three seeds, one opponent. Seat chips are chosen so that the per-seed rates are
# candidate 2, 1, 5 and baseline 1, -1, -1 bb/100, hence differences 1, 2, 6.
CHIPS = {"ensemble": [(50, 30), (60, -20), (0, 200)], "match": [(30, 10), (-50, 10), (-40, 0)]}
rows = [dict(mode=mode, opponent="4", seed=seed, seat=seat, chips=chips, hands=1000, deals=f"d{seed}")
        for mode, games in CHIPS.items() for seed, pair in enumerate(games, 1) for seat, chips in enumerate(pair)]
r = compare(index(rows), "ensemble", "match", ["4"])
assert r["n"] == 3 and isclose(r["mean"], 3)
assert isclose(r["se"], sqrt(7 / 3))                     # variance of 1, 2, 6 is 7
assert isclose(r["t"][0], 3 - 4.302653 * sqrt(7 / 3), abs_tol=1e-5)
assert isclose(r["t"][1], 3 + 4.302653 * sqrt(7 / 3), abs_tol=1e-5)
assert isclose(r["unpaired_se"], sqrt((39 / 9 + 12 / 9) / 3))   # variances 39/9 and 12/9
assert isclose(r["variance_ratio"], (51 / 9) / 7)
assert isclose(r["correlation"], (51 / 9 - 7) / 2 / sqrt(39 / 9 * 12 / 9))
assert r["sign_flip_p"] == 2 / 8                         # only +++ and --- reach |sum| = 9
assert r["signs"] == (3, 0, 0) and r["sign_p"] == 2 / 8
assert all(isclose(x, y) for x, y in zip(r["leave_one_out"], (1.5, 4.0)))
assert r["bootstrap"] == confidence([1, 2, 6]) and r["bootstrap"].startswith("+3.0 [")
assert r["zero_inside"]["t"] is True                     # 3 +/- 6.57 spans zero
assert r["record"] == ((4, 1, 1), (3, 1, 2)) and r["matches"] == 6
assert r["only"] == (2, 1) and r["mcnemar_p"] == 1.0     # 2 * (1 + 3) / 8
assert r["seed_wins_p"] == 1.0                           # per-seed win differences 0, 0, +1
assert isclose(r["match_se"], sqrt(16.9 / 6))            # match differences 1, 1, 5.5, -1.5, 2, 10
assert sign_flip_p([1, -1]) == 1.0 and sign_p(0, 0) == 1.0 and isclose(sign_p(9, 1), 22 / 1024)
assert paired([2, 1, 5], [1, -1, -1])["mean"] == r["mean"]
for broken in (rows + rows[:1], rows[:-1], [dict(rows[0], deals="x")] + rows[1:]):
    try:
        compare(index(broken), "ensemble", "match", ["4"])
    except ValueError:
        continue
    raise AssertionError("accepted a repeated, missing or mismatched duplicate")

# The archived confirmation panel must still give the published figures.
log = HERE / "engine23/records/confirmation.ndjson"
digests = json.loads((HERE / "engine23/records/sha256.json").read_text()) if (HERE / "engine23/records/sha256.json").exists() else {}
assert digests.get("records/confirmation.ndjson", "2b9b969a688acbd00a0722a5b63772d954197cbe60b99983515653bc227e7cd2") \
    == hashlib.sha256(log.read_bytes()).hexdigest()
archive = [json.loads(line) for line in log.read_text().splitlines()]
published = {("ensemble", "match"): "+4.5 [-3.3, +11.5]", ("ensemble", "blend"): "+7.6 [-1.1, +16.5]"}
by_opponent = {("ensemble", "match"): {"4": "-0.1 [-2.3, +1.9]", "5": "+9.1 [-6.8, +24.2]"},   # report.py
               ("ensemble", "blend"): {"4": "-0.8 [-2.5, +1.1]", "5": "+15.9 [-1.7, +34.8]"}}  # engine23/verify.py
confirmatory = [row for row in archive if row["mode"] != "field"]
for (candidate, baseline), text in published.items():
    out = block(archive, candidate, baseline, exploratory=["field"])
    assert out["4+5"]["bootstrap"] == text and out["4+5"]["n"] == 10 and out["4+5"]["matches"] == 40
    assert {k: out[k]["bootstrap"] for k in "45"} == by_opponent[candidate, baseline]
    # Rows replayed after interim results never enter a confirmatory block.
    assert compare(index(confirmatory), candidate, baseline, ["4", "5"]) == out["4+5"]
    assert out["4+5"]["zero_inside"] == dict(bootstrap=True, t=True)
print("paired statistics agree with the fixture and the archived confirmation figures")
