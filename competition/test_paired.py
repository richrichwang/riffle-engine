"""Check paired.py against hand-computed values and the archived confirmation figures."""
from contextlib import redirect_stderr, redirect_stdout
from fractions import Fraction
import hashlib
import io
from itertools import product
import json
from math import fsum, isclose, sqrt
from pathlib import Path
import random
import statistics as stats
import tempfile

import paired as tool
import seeds as seed_lists
from paired import (analyse, audit, bootstrap, compare, judge, load_plan, paired, percentile, render,
                    sign_flip, sign_flip_p, sign_p, t_quantile, write_plan)
from report import confidence

HERE = Path(__file__).resolve().parent


def rows_for(chips, seeds, opponents=("4", "5"), modes=("new", "match"), deals=None):
    """A synthetic log. chips(mode, opponent, seed, seat) gives the match result."""
    return [dict(mode=mode, opponent=o, seed=s, seat=t, chips=chips(mode, o, s, t), hands=1000,
                 deals=(deals or "deal-{}".format)(s))
            for s in seeds for mode in modes for o in opponents for t in (0, 1)]


def kinds(result):
    return sorted(i["kind"] for i in result["issues"])


def status(result, name=None):
    checks = {c["name"]: c["status"] for c in result["verdict"]["checks"]}
    return checks[name] if name else checks


def fails(call, error=ValueError):
    try:
        call()
    except error:
        return True
    return False


# ---- Building blocks ---------------------------------------------------------------------

# Standard two-sided 95% t table values, including a sample the size of the confirmation.
for df, value in [(1, 12.706205), (2, 4.302653), (5, 2.570582), (9, 2.262157), (30, 2.042272),
                  (100, 1.983972), (120, 1.979930)]:
    assert isclose(t_quantile(df), value, abs_tol=2e-6), (df, t_quantile(df))
assert 1.9749 < t_quantile(159) < 1.9751

# Quantiles interpolate at p * (count - 1), exactly, and agree with the standard library.
assert percentile([10, 20, 30, 40, 50], Fraction(1, 4)) == 20
assert percentile([0, 1], Fraction(1, 40)) == Fraction(1, 40)
assert percentile([3, 3, 7], Fraction(39, 40)) == 3 + Fraction(19, 20) * 4
assert percentile([5], Fraction(1, 40)) == 5 and percentile([1, 2], 1) == 2
spread = sorted(random.Random(4).sample(range(10000), 777))
cut = stats.quantiles(spread, n=40, method="inclusive")
assert isclose(percentile(spread, Fraction(1, 40)), cut[0]) and isclose(percentile(spread, Fraction(39, 40)), cut[-1])

# The bootstrap equals a direct resampling with the standard library's own choices and
# quantiles: same seed, 20,000 draws, two-sided 95% percentile interval, nothing rounded.
source = random.Random(9)
values = [source.randint(-400, 500) for _ in range(31)]
assert len(set(values)) > 25
low, high = bootstrap(values)
assert tool.DRAWS == 20000 and type(low) is Fraction and type(high) is Fraction
rng = random.Random(tool.SEED)
means = sorted(sum(rng.choices(values, k=31)) / 31 for _ in range(20000))
cut = stats.quantiles(means, n=40, method="inclusive")
assert isclose(low, cut[0], rel_tol=1e-12) and isclose(high, cut[-1], rel_tol=1e-12)
assert bootstrap(values) == (low, high) and bootstrap(values, seed=18) != (low, high)
assert bootstrap([7] * 12) == (7, 7) and bootstrap([0] * 5) == (0, 0)       # zero variance
floats = bootstrap([v / 8 for v in values])
assert isclose(floats[0], low / 8) and isclose(floats[1], high / 8)

# Sign-flip test: exact up to 20 differences, against brute-force enumeration.
assert tool.EXACT_LIMIT == 20
for sample in ([1, 2, 6], [3, -1, 4, 1, -5, 9, 2, -6], [0.5, -1.25, 2.0, 0.0, 3.5], [0, 0, 0], [4, -4]):
    brute = sum(abs(sum(s * d for s, d in zip(signs, sample))) >= abs(sum(sample)) - 1e-9
                for signs in product((1, -1), repeat=len(sample))) / 2 ** len(sample)
    assert sign_flip(sample) == (brute, "exact"), sample
assert sign_flip_p([1, -1]) == 1.0 and sign_flip_p([1, 2, 6]) == 2 / 8
wide = [source.randint(-90, 100) for _ in range(20)]
assert sign_flip(wide)[1] == "exact" and 0 < sign_flip_p(wide) <= 1

# Above the limit it is a seeded Monte Carlo count that includes the observed assignment.
long = [source.randint(-50, 60) for _ in range(160)]
assert len(set(long)) > 60
for n in (21, 37, 160):
    part, draws, seed = long[:n], 3000, 5
    rng, size, hits = random.Random(seed), (n + 7) // 8, 0
    for _ in range(draws):
        bits = rng.getrandbits(8 * size)
        hits += abs(sum(d if bits >> j & 1 else -d for j, d in enumerate(part))) >= abs(sum(part))
    assert sign_flip(part, draws, seed) == ((hits + 1) / (draws + 1), "Monte Carlo, 3,000 draws, seed 5")
p, method = sign_flip(long)
assert method == "Monte Carlo, 20,000 draws, seed 17" and sign_flip(long) == (p, method) and 0 < p < 1
assert tool.FLIP_DRAWS == 20000 and sign_flip([0] * 160)[0] == 1.0 and sign_flip([5] * 160)[0] == 1 / 20001
# With 21 differences the exact answer is still cheap to enumerate here: the estimate is close.
counts = {0: 1}
for d in long[:21]:
    step = {}
    for total, count in counts.items():
        for moved in (total + d, total - d):
            step[moved] = step.get(moved, 0) + count
    counts = step
exact = sum(c for total, c in counts.items() if abs(total) >= abs(sum(long[:21]))) / 2 ** 21
assert abs(sign_flip_p(long[:21]) - exact) < 4 * sqrt(exact * (1 - exact) / 20000) + 1e-4

assert sign_p(0, 0) == 1.0 and isclose(sign_p(9, 1), 22 / 1024) and sign_p(80, 80) == 1.0

# ---- A three-seed fixture computed by hand -----------------------------------------------

# One opponent. Seat chips are chosen so that the per-seed rates are candidate 2, 1, 5 and
# baseline 1, -1, -1 bb/100, hence differences 1, 2, 6.
CHIPS = {"ensemble": [(50, 30), (60, -20), (0, 200)], "match": [(30, 10), (-50, 10), (-40, 0)]}
rows = [dict(mode=mode, opponent="4", seed=seed, seat=seat, chips=chips, hands=1000, deals=f"d{seed}")
        for mode, games in CHIPS.items() for seed, pair in enumerate(games, 1) for seat, chips in enumerate(pair)]
book = audit(rows, "ensemble", "match")
assert book["issues"] == [] and book["clean"] == [1, 2, 3] and book["opponents"] == ["4"]
whole = compare(book["matches"], "ensemble", "match", ["4"], [1, 2, 3])
r = whole["chips"]
assert r["n"] == 3 and isclose(r["mean"], 3) and r["mean_exact"] == 3
assert isclose(r["se"], sqrt(7 / 3))                     # variance of 1, 2, 6 is 7
assert isclose(r["t"][0], 3 - 4.302653 * sqrt(7 / 3), abs_tol=1e-5)
assert isclose(r["t"][1], 3 + 4.302653 * sqrt(7 / 3), abs_tol=1e-5)
assert isclose(r["unpaired_se"], sqrt((39 / 9 + 12 / 9) / 3))   # variances 39/9 and 12/9
assert isclose(r["variance_ratio"], (51 / 9) / 7)
assert isclose(r["correlation"], (51 / 9 - 7) / 2 / sqrt(39 / 9 * 12 / 9))
assert r["sign_flip_p"] == 2 / 8 and r["sign_flip_method"] == "exact"   # only +++ and --- reach 9
assert r["signs"] == (3, 0, 0) and r["sign_p"] == 2 / 8
assert all(isclose(x, y) for x, y in zip(r["leave_one_out"], (1.5, 4.0)))
assert r["bootstrap"] == confidence([1, 2, 6]) and r["bootstrap"].startswith("+3.0 [")
assert (r["low"], r["high"]) == tuple(x / 40 for x in bootstrap([40, 80, 240]))   # 40 chips per bb/100
assert 1 <= r["low"] < 3 < r["high"] <= 6 and r["zero_inside"] == dict(bootstrap=False, t=True)
assert r["levels"] == (stats.mean([2, 1, 5]), stats.mean([1, -1, -1]))
assert isclose(whole["match_se"], sqrt(16.9 / 6))        # match differences 1, 1, 5.5, -1.5, 2, 10
assert paired([2, 1, 5], [1, -1, -1])["mean"] == r["mean"]
# Match score. Candidate W W / W L / D W, baseline W W / L W / L D: seed scores 1, .5, .75
# against 1, .5, .25, so the differences are 0, 0 and +50 points and the mean is +50/3.
s = whole["score"]
assert whole["record"] == ((4, 1, 1), (3, 1, 2)) and whole["matches"] == 6
assert s["mean_exact"] == Fraction(50, 3) and s["signs"] == (1, 2, 0) and s["sign_flip_p"] == 1.0
assert [float(x) for x in s["levels"]] == [75.0, stats.mean([100, 50, 25])]
# Match by match the candidate does better in three (W over L, D over L, W over D) and worse in one.
assert whole["better"] == (3, 1) and whole["match_sign_p"] == 2 * (1 + 4) / 16
assert fails(lambda: compare(book["matches"], "ensemble", "match", ["4"], [1, 2, 3, 4]))
assert fails(lambda: paired([1], [2])) and fails(lambda: paired([1, 2], [1, 2, 3]))

# ---- Draws ------------------------------------------------------------------------------

# Every match tied: both policies score 50%, the gain is exactly zero and nothing is a win.
ties = analyse(rows_for(lambda *_: 0, range(6)), "new", "match")
pooled = ties["groups"]["4+5"]
assert pooled["record"] == ((0, 24, 0), (0, 24, 0)) and pooled["score"]["levels"] == (50.0, 50.0)
assert (pooled["score"]["mean_exact"], pooled["score"]["low"], pooled["score"]["high"]) == (0, 0, 0)
assert pooled["score"]["sign_flip_p"] == 1.0 and pooled["score"]["signs"] == (0, 6, 0)
assert pooled["better"] == (0, 0) and pooled["match_sign_p"] == 1.0
assert status(ties, "match score") == "inconclusive" and ties["verdict"]["verdict"] == "inconclusive"
# A draw is half a win: candidate draws where the incumbent loses, and loses where it draws.
half = analyse(rows_for(lambda mode, o, s, t: (0 if s % 2 else -5) if mode == "new" else (-5 if s % 2 else 0),
                        range(4), opponents=("4",)), "new", "match")
only = half["groups"]["4"]
assert only["record"] == ((0, 4, 4), (0, 4, 4)) and only["score"]["mean_exact"] == 0
assert only["score"]["signs"] == (2, 0, 2) and only["better"] == (4, 4)
gain = analyse(rows_for(lambda mode, o, s, t: 0 if mode == "new" else -5, range(4), opponents=("4",)),
               "new", "match")["groups"]["4"]["score"]
assert gain["mean_exact"] == 50 and (gain["low"], gain["high"]) == (50, 50) and gain["levels"] == (50.0, 0.0)

# ---- Zero variance ----------------------------------------------------------------------

# The same result on every seed: intervals collapse onto the mean and nothing divides by zero.
flat = analyse(rows_for(lambda mode, o, s, t: 100 if mode == "new" else 60, range(8)), "new", "match")
c = flat["groups"]["4+5"]["chips"]
assert (c["mean_exact"], c["low"], c["high"], c["se"]) == (2, 2, 2, 0)   # 40 chips are 2 bb/100
assert c["variance_ratio"] == float("inf") and c["correlation"] == 0.0 and c["t"] == (2.0, 2.0)
assert c["sign_flip_p"] == 2 / 2 ** 8 and c["signs"] == (8, 0, 0) and c["zero_inside"] == dict(bootstrap=False, t=False)
z = flat["groups"]["4+5"]["score"]
assert (z["mean_exact"], z["low"], z["high"], z["se"]) == (0, 0, 0, 0) and z["sign_flip_p"] == 1.0
assert status(flat, "match score") == "inconclusive" and status(flat, "chip rate") == "pass"
assert "EXPLORATORY" in render(flat)

# ---- Malformed rows, missing seeds and duplicated deals ---------------------------------

good = rows_for(lambda mode, o, s, t: 40 if mode == "new" else -40, range(6))
clean = analyse(good, "new", "match")
assert clean["issues"] == [] and clean["clean"] == list(range(6)) and len(clean["groups"]) == 3


def damaged(change, rows=good):
    copy = [dict(row) for row in rows]
    changed = change(copy)
    return analyse(changed if isinstance(changed, list) and changed and isinstance(changed[0], dict) else copy,
                   "new", "match")


# Each broken row is reported, its seed leaves the statistics and the rest still count.
for field, value in [("seat", 2), ("seat", True), ("hands", 999), ("chips", "40"), ("chips", True),
                     ("chips", None), ("chips", 1.5), ("deals", ""), ("deals", None), ("seed", "3"),
                     ("opponent", None), ("seconds", [1.0]), ("seconds", [-1, 2]), ("metrics", 7),
                     ("failure", "timeout"), ("failure", {"by": "riffle", "kind": "sulk"})]:
    bad = damaged(lambda rows: rows[9].update({field: value}))
    assert "malformed row" in kinds(bad), (field, value)
    assert bad["clean"] == [0, 2, 3, 4, 5] and bad["groups"]["4+5"]["n"] == 5, (field, value)
    assert bad["verdict"]["verdict"] != "pass" and status(bad, "integrity") == "inconclusive"
assert kinds(damaged(lambda rows: rows[9].pop("chips"))) == ["malformed row"]
assert kinds(damaged(lambda rows: rows[9].pop("mode"))) == ["malformed row", "missing match"]
unparsed = analyse([(f"log:{i}", row) for i, row in enumerate(good, 1)] + [("log:49", None)], "new", "match")
assert kinds(unparsed) == ["malformed line"] and "log:49" in unparsed["issues"][0]["detail"]
assert unparsed["clean"] == list(range(6)) and unparsed["verdict"]["verdict"] != "pass"
# A match present for one policy only is a malformed pair.
lonely = damaged(lambda rows: [r for r in rows if not (r["mode"] == "match" and r["seed"] == 2 and r["seat"] == 1)])
assert kinds(lonely) == ["missing match"] and lonely["clean"] == [0, 1, 3, 4, 5]
assert "seed 2 lacks match vs 4 seat 1, match vs 5 seat 1" in lonely["issues"][0]["detail"]
# The same match twice, even word for word, is refused rather than averaged or overwritten.
twice = damaged(lambda rows: rows.append(dict(rows[0])))
assert kinds(twice) == ["duplicate match"] and twice["clean"] == [1, 2, 3, 4, 5]
# Candidate and incumbent on different deals in one seed, opponent and seat.
other = damaged(lambda rows: rows[0].update(deals="elsewhere"))
assert kinds(other) == ["deal mismatch", "deal mismatch"] and other["clean"] == [1, 2, 3, 4, 5]
assert "new and match played different deals" in other["issues"][0]["detail"]
# Both policies agree with each other but the seed's deals differ between opponents.
split = damaged(lambda rows: [r.update(deals="elsewhere") for r in rows if r["seed"] == 4 and r["opponent"] == "5"])
assert kinds(split) == ["deal mismatch"] and split["clean"] == [0, 1, 2, 3, 5]
# One deal sequence under two seed numbers is not two independent seeds.
same = damaged(lambda rows: [r.update(deals="deal-0") for r in rows if r["seed"] == 5])
assert kinds(same) == ["duplicated deals"] and same["clean"] == [1, 2, 3, 4]
# Deals that an earlier log already used are not new.
again = analyse(good, "new", "match", prior=[dict(seed=77, deals="deal-3"), dict(seed=1, deals="x")])
assert kinds(again) == ["reused deals"] and again["clean"] == [0, 2, 4, 5]
# Too little left to analyse: no statistics, and still not a pass.
bare = analyse(good[:8], "new", "match")
assert bare["groups"] == {} and "Fewer than two complete seeds" in render(bare)
assert status(bare, "match score") == "inconclusive" and bare["verdict"]["verdict"] == "inconclusive"
for result in (lonely, twice, other, split, same, again, unparsed):
    assert status(result, "integrity") == "inconclusive" and result["verdict"]["verdict"] != "pass"
    assert f"Integrity: {len(result['issues'])} issue(s)" in render(result)
    assert all(f"- {i['kind']}: {i['detail']}" in render(result) for i in result["issues"])

# ---- Registration -----------------------------------------------------------------------

work = Path(tempfile.mkdtemp())
small = work / "small.json"
digest = write_plan(small, "six seeds", "new", "match", ["4", "5"], range(6), 99)
assert digest == hashlib.sha256(small.read_bytes()).hexdigest()
assert fails(lambda: write_plan(small, "again", "new", "match", ["4", "5"], range(6), 99), FileExistsError)
plan = load_plan(small, digest)
assert plan["seeds"] == list(range(6)) and plan["bootstrap_seed"] == 99 and plan["sha256"] == digest
assert fails(lambda: load_plan(small, "0" * 64)) and fails(lambda: load_plan(small, None))
for field, value in [("schema", "other"), ("seeds", [1, 1, 2]), ("seeds", [1]), ("seeds", [1, "2"]),
                     ("opponents", []), ("opponents", [4, 5]), ("candidate", "match"), ("candidate", ""),
                     ("bootstrap_seed", 1.5), ("bootstrap_draws", 10), ("surprise", 1)]:
    assert fails(lambda: tool.check_plan({**json.loads(small.read_text()), field: value})), field
assert fails(lambda: tool.check_plan({k: v for k, v in plan.items() if k not in ("sha256", "name")}))
assert fails(lambda: tool.check_plan({**json.loads(small.read_text()), "frozen": ["abc"]}))
assert fails(lambda: tool.check_plan({**json.loads(small.read_text()), "note": 3}))
assert fails(lambda: audit(good, "new", "new")) and fails(lambda: audit(good, "new", "opponent"))

# The default is exploratory. Only a plan whose hash was supplied earns the other label.
free = analyse(good, "new", "match")
held = analyse(good, "new", "match", plan)
assert not free["registered"] and "(EXPLORATORY, unregistered log)" in render(free)
assert "confirmatory" not in render(free).lower()
assert held["registered"] and f"(CONFIRMATORY, plan \"six seeds\" sha256 {digest})" in render(held)
assert status(free, "registration") == "inconclusive" and free["verdict"]["verdict"] == "inconclusive"
assert held["bootstrap"]["seed"] == 99 and free["bootstrap"]["seed"] == 17 == tool.SEED
assert held["groups"]["4+5"]["chips"]["mean_exact"] == free["groups"]["4+5"]["chips"]["mean_exact"] == 4
# A registered plan that is not the 160-seed design is labelled as registered but cannot pass.
assert status(held, "registration") == "inconclusive" and held["verdict"]["verdict"] == "inconclusive"
assert tool.conformance(plan) == ["6 seeds, not 160", "schema riffle-paired-plan/1 freezes nothing a runner checks; "
                                 "a pass needs riffle-confirm-plan/1"]
assert fails(lambda: analyse(good, "match", "new", plan))
# What the plan lists and the log lacks is missing. What the log adds is flagged, not used.
short = analyse([r for r in good if r["seed"] != 3], "new", "match", plan)
assert kinds(short) == ["missing seed"] and short["seeds"] == list(range(6)) and short["clean"] == [0, 1, 2, 4, 5]
extra = analyse(good + rows_for(lambda *_: 500, [6], opponents=("4", "5", "9")), "new", "match", plan)
assert kinds(extra) == ["unregistered opponent", "unregistered seed"] and extra["clean"] == list(range(6))
assert extra["groups"]["4+5"]["chips"]["mean_exact"] == 4 and status(extra, "integrity") == "inconclusive"

# ---- The promotion checks, boundary by boundary -----------------------------------------

PASS = dict(gain=Fraction(5), gain_low=Fraction(1, 1000), gain_high=Fraction(12), chip_low=Fraction(-299, 100),
            chip_high=Fraction(8), opponents={"4": Fraction(-5), "5": Fraction(15)}, failures=0)


def ruling(**change):
    out = judge(**{**PASS, **change})
    states = {c["name"]: c["status"] for c in out["checks"]}
    assert len(states) == 7 + ("runner" in change) and all(c["reason"] for c in out["checks"])
    assert out["decision"] == "promote" if out["verdict"] == "pass" else out["decision"] in ("not promoted", "incomplete")
    return out["verdict"], states, out["chip_superiority"]


# Exactly +5 with a lower bound above zero, a chip bound just above -3 and a fall of exactly 5.
assert ruling() == ("pass", dict.fromkeys(["registration", "integrity", "match score", "chip rate",
                                           "each opponent", "reliability", "clean run"], "pass"), False)
# Match score: at least +5, and the lower bound must exceed zero.
assert ruling(gain=Fraction(4999, 1000))[:2][1]["match score"] == "fail"
assert ruling(gain=Fraction(4999, 1000))[0] == "fail"
assert ruling(gain_low=Fraction(0))[1]["match score"] == "inconclusive" and ruling(gain_low=Fraction(0))[0] == "inconclusive"
assert ruling(gain_low=Fraction(-1, 10 ** 9))[0] == "inconclusive"
assert ruling(gain=Fraction(30), gain_low=Fraction(-1), gain_high=Fraction(60))[0] == "inconclusive"
assert ruling(gain=Fraction(-2), gain_low=Fraction(-4), gain_high=Fraction(0))[1]["match score"] == "inconclusive"
assert ruling(gain=Fraction(-2), gain_low=Fraction(-4), gain_high=Fraction(-1, 100))[1]["match score"] == "fail"
assert ruling(gain=Fraction(3), gain_low=Fraction(1), gain_high=Fraction(5))[1]["match score"] == "fail"
assert ruling(gain=None, gain_low=None, gain_high=None)[0] == "inconclusive"
# Chip rate: the lower bound must be above -3. Above zero also sets the superiority flag.
assert ruling(chip_low=Fraction(-3))[1]["chip rate"] == "inconclusive" and ruling(chip_low=Fraction(-3))[0] == "inconclusive"
assert ruling(chip_low=Fraction(-3) + Fraction(1, 10 ** 12))[0] == "pass"
assert ruling(chip_low=Fraction(-9), chip_high=Fraction(-3))[1]["chip rate"] == "inconclusive"
assert ruling(chip_low=Fraction(-9), chip_high=Fraction(-301, 100))[1]["chip rate"] == "fail"
assert ruling(chip_low=Fraction(-9), chip_high=Fraction(-301, 100))[0] == "fail"
assert ruling(chip_low=Fraction(0)) == ruling() and ruling(chip_low=Fraction(0))[2] is False
assert ruling(chip_low=Fraction(1, 10 ** 12))[0] == "pass" and ruling(chip_low=Fraction(1, 10 ** 12))[2] is True
assert ruling(chip_low=None, chip_high=None)[1]["chip rate"] == "inconclusive"
# Opponents: neither observed score may fall by more than five points.
assert ruling(opponents={"4": Fraction(-5001, 1000), "5": Fraction(40)})[1]["each opponent"] == "fail"
assert ruling(opponents={"4": Fraction(-5001, 1000), "5": Fraction(40)})[0] == "fail"
assert ruling(opponents={"4": Fraction(9), "5": Fraction(-6)})[0] == "fail"
assert ruling(opponents={"4": Fraction(-5), "5": Fraction(-5)})[0] == "pass"
# Reliability: one candidate failure is enough.
assert ruling(failures=1)[1]["reliability"] == "fail" and ruling(failures=1)[0] == "fail"
# An unregistered or damaged log never passes, and a failed check still shows as failed.
assert ruling(registration="unregistered log")[0] == "inconclusive"
assert ruling(issues=1)[0] == "inconclusive" and ruling(issues=1)[1]["integrity"] == "inconclusive"
assert ruling(registration="unregistered log", failures=2)[0] == "fail"
# A failure row of the incumbent, an opponent or the harness: not the candidate's, and not a pass.
assert ruling(others=1)[0] == "inconclusive" and ruling(others=1)[1]["clean run"] == "inconclusive"
assert ruling(others=1)[1]["reliability"] == "pass" and ruling(others=3, failures=1)[0] == "fail"
# A plan that binds a runner log: the log must agree with it.
assert ruling(runner=[])[0] == "pass" and ruling(runner=[])[1]["runner log"] == "pass"
assert ruling(runner=["the header names another plan hash"])[0] == "inconclusive"
assert ruling(runner=["x"], failures=1)[0] == "fail"
# The decision: promote on a pass; incomplete when the evidence is not all there; else not promoted.
decision = lambda **change: judge(**{**PASS, **change})["decision"]   # noqa: E731
assert decision() == "promote" and decision(runner=[]) == "promote"
assert decision(issues=1) == "incomplete" and decision(runner=["x"]) == "incomplete"
assert decision(gain=None, gain_low=None, gain_high=None) == "incomplete" and decision(opponents=None) == "incomplete"
assert decision(issues=1, failures=1) == "incomplete"
assert decision(failures=1) == decision(others=1) == decision(gain=Fraction(4)) == "not promoted"
assert decision(gain_low=Fraction(0)) == decision(chip_low=Fraction(-3)) == "not promoted"
assert decision(registration="unregistered log") == "not promoted"
assert decision(opponents={"4": Fraction(-6), "5": Fraction(40)}) == "not promoted"
# Floats compare the same way as fractions.
assert judge(5.0, 0.001, 12.0, -2.99, 8.0, {"4": -5.0}, 0)["verdict"] == "pass"
assert judge(5.0, 0.0, 12.0, -2.99, 8.0, {"4": -5.0}, 0)["verdict"] == "inconclusive"

# ---- A full 160-seed confirmation -------------------------------------------------------

GENERATOR = 20261231
SEEDS = seed_lists.confirmation(GENERATOR)
INDEX = {seed: i for i, seed in enumerate(SEEDS)}
S0, S2 = SEEDS[0], SEEDS[2]
BOOK = "b" * 64
CODE = dict(revision="c" * 40, tree="d" * 64)


def confirm_plan(**change):
    """A plan as confirm.py writes it: the fixed design plus what a runner must find."""
    plan = dict(
        schema=tool.CONFIRM_SCHEMA, name="confirmation", stage="confirmation", candidate="new", incumbent="match",
        policies=dict(new=dict(mode="candidate", env={"RIFFLE_LEAD_PROTECTION": "1"}, books=dict(
            RIFFLE_CANDIDATE=dict(file="q0.h4.bin", sha256=BOOK, feature_mode=0))),
            match=dict(mode="match", env={}, books={})),
        opponents=["4", "5"], seeds=SEEDS, hands=1000, generator=dict(method=seed_lists.METHOD, seed=GENERATOR),
        bootstrap_seed=20261230, bootstrap_draws=20000, harness=dict(pins_sha256="a" * 64, pkrbot="1.0.4"),
        code=CODE, thresholds=dict(tool.THRESHOLDS))
    return {**plan, **change}


def freeze(path, content):
    path.write_text(json.dumps(content, indent=2) + "\n")
    return hashlib.sha256(path.read_bytes()).hexdigest()


def runner_log(rows, plan):
    """The same matches as a confirm.py log: header, session, and typed rows with their live record."""
    fingerprint = dict(code=dict(plan["code"], dirty=False), books=tool.planned_books(plan),
                       kernel=dict(sha256="e" * 64), harness=dict(plan["harness"], python="3.12.3"),
                       engine=dict(game_clock=60.0, response_timeout=10.0, hands=plan["hands"]),
                       strategy={label: tool.strategy_of(policy) for label, policy in plan["policies"].items()},
                       opponents={})
    out = [dict(type="header", schema=tool.LOG_SCHEMA, stage=plan["stage"], fingerprint=fingerprint,
                plan=dict(name=plan["name"], sha256=plan["sha256"])),
           dict(type="session", fingerprint_sha256=tool.fingerprint_digest(fingerprint))]
    for row in rows:
        books = plan["policies"][row["mode"]]["books"].values()
        live = dict(policies=[dict(sha256=b["sha256"], feature_mode=b["feature_mode"]) for b in books],
                    decisions=2000, lookups=1000 * bool(books), proposals=500 * bool(books), switches=15 * bool(books))
        strategy = dict(tool.strategy_of(plan["policies"][row["mode"]]), locked_hands=3)
        out.append(dict(row, type="match", stage=plan["stage"], live=live,
                        strategy=dict(strategy, translate_bp=strategy["translate_bp"] if books else None)))
    return out


def result_160(mode, opponent, seed, seat):
    """Candidate +100 a match, drawing against 5 from seat 1 on 20 seeds. Incumbent +60,
    losing 40 against 5 from seat 1 on every third seed (54 of them)."""
    i = INDEX[seed]
    if opponent == "5" and seat == 1:
        if mode == "new" and i % 8 == 1:
            return 0
        if mode == "match" and i % 3 == 0:
            return -40
    return 100 if mode == "new" else 60


bare_rows = rows_for(result_160, SEEDS)
assert len(bare_rows) == 1280 == 160 * 2 * 2 * 2
registered = work / "confirmation.json"
digest = freeze(registered, confirm_plan())
plan = load_plan(registered, digest)
assert tool.conformance(plan) == [] and len(tool.conformance(dict(plan, opponents=["4", "9"], incumbent="blend",
                                                                  bootstrap_draws=10000))) == 4
full = runner_log(bare_rows, plan)
HEAD = 2                                                            # header and session come first
done = analyse(full, "new", "match", plan)
assert done["control"] == HEAD and done["runner"]["problems"] == []
g = done["groups"]
assert done["issues"] == [] and len(done["clean"]) == 160 and list(g) == ["4+5", "4", "5"]
assert g["4+5"]["n"] == 160 and g["4+5"]["matches"] == 640 and g["4"]["matches"] == 320
assert g["4+5"]["record"] == ((620, 20, 0), (586, 0, 54)) and g["5"]["record"] == ((300, 20, 0), (266, 0, 54))
# Match score: candidate 630 of 640, incumbent 586 of 640, so the gain is 44/640 = 6.875 points.
score = g["4+5"]["score"]
assert score["mean_exact"] == Fraction(4400, 640) == Fraction(55, 8) and score["levels"] == (98.4375, 91.5625)
assert g["4"]["score"]["mean_exact"] == 0 and g["5"]["score"]["mean_exact"] == Fraction(55, 4)
assert score["signs"] == (54, 93, 13)   # 54 incumbent losses, 13 candidate draws elsewhere
# Chips: 160 a seed, +100 on the 54 seeds and -100 on the 20, over 80 chips per bb/100.
chips = g["4+5"]["chips"]
assert chips["mean_exact"] == Fraction(160 * 160 + 54 * 100 - 20 * 100, 160 * 80) and chips["signs"] == (160, 0, 0)
# Both intervals, recomputed here from the plan's seed with the standard library alone.
units = [2 * (i % 3 == 0) - (i % 8 == 1) for i in range(160)]     # twice the score difference
chip_units = [160 + 100 * (i % 3 == 0) - 100 * (i % 8 == 1) for i in range(160)]
for column, per_unit, block in ((units, Fraction(8, 100), score), (chip_units, 80, chips)):
    rng = random.Random(20261230)
    means = sorted(fsum(rng.choices(column, k=160)) / 160 for _ in range(20000))
    cut = stats.quantiles(means, n=40, method="inclusive")
    assert isclose(block["low"], cut[0] / per_unit, rel_tol=1e-12)
    assert isclose(block["high"], cut[-1] / per_unit, rel_tol=1e-12)
    assert type(block["low"]) is Fraction and block["low"] < block["mean_exact"] < block["high"]
    assert block["sign_flip_method"] == "Monte Carlo, 20,000 draws, seed 20261230"
assert score["sign_flip_p"] == 1 / 20001 == chips["sign_flip_p"]
assert done["bootstrap"]["draws"] == 20000 and done["bootstrap"]["seed"] == 20261230
assert status(done) == dict.fromkeys(["registration", "integrity", "match score", "chip rate",
                                      "each opponent", "reliability", "clean run", "runner log"], "pass")
assert done["verdict"]["verdict"] == "pass" and done["verdict"]["chip_superiority"] is True
assert done["verdict"]["decision"] == "promote"
text = render(done)
assert "Verdict: pass. Promote new. Chip superiority is also supported." in text and "Decision: promote." in text
# The same matches under a plan of the older schema, or without the runner's rows: registered, not a pass.
legacy = work / "legacy.json"
old = load_plan(legacy, write_plan(legacy, "confirmation", "new", "match", ["4", "5"], SEEDS, 20261230))
for rows, registration in ((full, old), (bare_rows, old), (bare_rows, plan)):
    other = analyse(rows, "new", "match", registration)
    assert other["groups"] == g and other["verdict"]["verdict"] == "inconclusive", registration["schema"]
    assert status(other, "registration" if registration is old else "runner log") == "inconclusive"
assert analyse(bare_rows, "new", "match", plan)["verdict"]["decision"] == "incomplete"
# The strategy switches are frozen with the plan: the candidate's entry states lead protection, the
# header repeats what the plan sets, and every row carries what the bot itself read.
assert tool.strategy_of(plan["policies"]["new"]) == dict(lead_protection=True, translate_bp=0)
assert tool.strategy_of(dict(env={"RIFFLE_LEAD_PROTECTION": "0", "RIFFLE_TRANSLATE_BP": "150"})) \
    == dict(lead_protection=False, translate_bp=150)
for bad in ({"RIFFLE_LEAD_PROTECTION": "off"}, {"RIFFLE_TRANSLATE_BP": "5001"}, {"RIFFLE_TRANSLATE_BP": "-1"},
            {"RIFFLE_TRANSLATE_BP": "1.5"}):
    assert fails(lambda: tool.strategy_of(dict(env=bad))), bad
    assert fails(lambda: tool.check_plan(confirm_plan(policies=dict(
        confirm_plan()["policies"], new=dict(confirm_plan()["policies"]["new"], env=bad))))), bad
unstated = confirm_plan(policies=dict(confirm_plan()["policies"], new=dict(confirm_plan()["policies"]["new"], env={})))
assert tool.conformance(tool.check_plan(unstated)) == ["the candidate's entry does not state RIFFLE_LEAD_PROTECTION"]
off = dict(plan, policies=dict(plan["policies"], new=dict(plan["policies"]["new"],
                                                         env={"RIFFLE_LEAD_PROTECTION": "0"})))
assert tool.conformance(off) == []                    # a frozen choice either way
assert any("strategy switches are not the plan's" in p for p in tool.provenance(full, off)["problems"])
assert sum("did not play with the plan's strategy switches" in p for p in tool.provenance(full, off)["problems"]) == 640
assert tool.provenance(runner_log(bare_rows, off), off)["problems"] == []
for change in (dict(strategy=None), dict(strategy=dict(lead_protection=False, translate_bp=0)),
               dict(strategy=dict(lead_protection=True, translate_bp=150))):
    rows = [dict(row) for row in full]
    next(r for r in rows if r.get("mode") == "new").update(change)
    found = tool.provenance(rows, plan)["problems"]
    assert len(found) == 1 and "did not play with the plan's strategy switches" in found[0], change
rows = [dict(row) for row in full]
rows[0] = dict(rows[0], fingerprint=dict(rows[0]["fingerprint"], opponents={"dev-sizes": "f" * 64}))
assert any("development opponents" in p for p in tool.provenance(rows, plan)["problems"])
# A policy without a planned book may load a book the code ships, as the header lists it, and nothing else.
calibrated = dict(name="calibrated", file="calibrated.bin", sha256="c" * 64, feature_mode=2, pinned=False)
rows = [dict(row) for row in full]
rows[0] = dict(rows[0], fingerprint=dict(rows[0]["fingerprint"], shipped={"calibrated.bin": "c" * 64}))
for row in rows:
    if row.get("type") == "session":
        row["fingerprint_sha256"] = tool.fingerprint_digest(rows[0]["fingerprint"])
    if row.get("mode") == "match":
        row["live"] = dict(row["live"], policies=[calibrated], lookups=700)
shown = tool.provenance(rows, plan)
assert shown["problems"] == [] and any("no book planned, shipped cccccccccccc" in n for n in shown["notes"])
other = next(r for r in rows if r.get("mode") == "match")
other["live"] = dict(other["live"], policies=[dict(calibrated, sha256="d" * 64)])
found = tool.provenance(rows, plan)["problems"]
assert len(found) == 1 and "has no planned book and loaded one the code does not ship" in found[0]
other["live"] = dict(other["live"], policies=[calibrated], lookups=0)
assert any("made no table lookup" in p for p in tool.provenance(rows, plan)["problems"])
unlisted = [dict(row) for row in rows]
unlisted[0] = full[0]                                   # a header that lists no shipped book
assert sum("does not ship" in p for p in tool.provenance(unlisted, plan)["problems"]) == 640
assert analyse(full, "new", "match", old)["verdict"]["decision"] == "not promoted"
assert "160 deal seeds x 2 opponents (4, 5) x 2 seats x 2 policies = 1,280 matches, 1,280,000 hands" in text
assert tool.small(0.0314) == "0.031" and tool.small(1 / 20001) == "5e-05" and "| 5e-05 |" in text
assert "+6.9 [" in text and repr(float(score["low"])) in text and repr(float(chips["high"])) in text
assert analyse(full, "new", "match", plan)["groups"] == g                       # reproducible
# The same log without its registration is exploratory and cannot pass.
loose = analyse(full, "new", "match", seed=20261230)
assert "bootstrap" not in chips and "report.py" not in text      # one interval when registered
free_chips = dict(loose["groups"]["4+5"]["chips"])
# Unregistered, the seeds are taken in numerical order, so the resamples differ; the estimates do not.
assert free_chips.pop("bootstrap") == confidence([chip_units[INDEX[s]] / 80 for s in sorted(SEEDS)])
assert "report.py bootstrap" in render(loose) and loose["verdict"]["verdict"] == "inconclusive"
for free_block, block in ((free_chips, chips), (loose["groups"]["4+5"]["score"], score)):
    assert all(free_block[k] == block[k] for k in ("mean_exact", "signs", "n") if k in block)
    assert abs(free_block["low"] - block["low"]) < 1 and abs(free_block["high"] - block["high"]) < 1
assert "Verdict: inconclusive (exploratory reading, not a promotion decision). Retain match." in render(loose)

# ---- Failures stay in the data and count ------------------------------------------------


def with_failure(mode, failure, **change):
    rows = [dict(row) for row in full]
    row = next(r for r in rows if r.get("mode") == mode and r["seed"] == S2 and r["opponent"] == "4" and r["seat"] == 0)
    row.update(failure=failure, **change)
    return analyse(rows, "new", "match", plan)


for kind in tool.KINDS:
    row = dict(bare_rows[2], failure=dict(by="riffle", kind=kind))
    assert audit(bare_rows[:2] + [row] + bare_rows[3:], "new", "match")["failures"]["new"] \
        == [(kind, f"new vs 5, seed {S0}, seat 0")]
for kind in ("timeout", "hidden_state", "policy_inactive"):
    failed = with_failure("new", dict(by="riffle", kind=kind))
    assert failed["issues"] == [] and len(failed["clean"]) == 160 and failed["groups"]["4+5"]["n"] == 160
    assert failed["groups"]["4+5"]["record"][0] == (619, 20, 1)       # the +100 match is scored a loss
    assert failed["groups"]["4+5"]["chips"]["mean_exact"] == chips["mean_exact"]   # chips as recorded
    assert failed["failures"]["new"] == [(kind, f"new vs 4, seed {S2}, seat 0")]
    assert status(failed, "reliability") == "fail" and failed["verdict"]["verdict"] == "fail"
    assert failed["verdict"]["decision"] == "not promoted"
    assert "Verdict: fail. Retain match." in render(failed) and f"1 {kind}" in render(failed)
# Several failures in one match, and a clock at the limit with no failure record at all.
assert len(with_failure("new", [dict(by="riffle", kind="timeout"), dict(by="riffle", kind="crash")])["failures"]["new"]) == 2
late = with_failure("new", None, seconds=[60.0, 3.0])
assert late["failures"]["new"] == [("timeout", f"new vs 4, seed {S2}, seat 0")] and late["verdict"]["verdict"] == "fail"
assert with_failure("new", None, seconds=[59.99, 3.0])["verdict"]["verdict"] == "pass"
slow = with_failure("new", None, seconds=[3.0, 60.5])
assert slow["failures"]["opponent"] == [("timeout", f"new vs 4, seed {S2}, seat 0")]
assert slow["verdict"]["verdict"] == "inconclusive" and status(slow, "clean run") == "inconclusive"
# A failed match with no chip result still counts as a loss, and the chip check cannot pass.
blank = with_failure("new", dict(by="riffle", kind="crash"), chips=None, hands=412)
assert blank["issues"] == [] and blank["groups"]["4+5"]["chips"] is None and blank["groups"]["4+5"]["chips_missing"] == 1
assert blank["groups"]["5"]["chips"] is not None and status(blank, "chip rate") == "inconclusive"
assert blank["verdict"]["verdict"] == "fail" and "not computable" in render(blank)
# A failed row that is unusable in other ways still has its failure counted.
ragged = with_failure("new", dict(by="riffle", kind="crash"), deals=None)
assert kinds(ragged) == ["malformed row"] and len(ragged["failures"]["new"]) == 1 and ragged["verdict"]["verdict"] == "fail"
# The incumbent's or an opponent's failure is reported but is not the candidate's.
theirs = with_failure("match", dict(by="riffle", kind="timeout"))
assert theirs["groups"]["4+5"]["record"][1] == (585, 0, 55) and theirs["failures"]["match"] and not theirs["failures"]["new"]
assert status(theirs, "reliability") == "pass" and "scored as losses, which favours new" in render(theirs)
assert status(theirs, "clean run") == "inconclusive" and theirs["verdict"]["verdict"] == "inconclusive"
# An opponent's failure leaves the scores as played, and the run is still not a clean one: no pass.
guest = with_failure("new", dict(by="opponent", kind="illegal_action"))
assert guest["groups"] == g and len(guest["failures"]["opponent"]) == 1
assert status(guest, "clean run") == "inconclusive" and guest["verdict"]["verdict"] == "inconclusive"
assert guest["verdict"]["decision"] == "not promoted" and "Promote new" not in render(guest)
# Without a chip result an opponent's or the harness's failure leaves the match unscorable.
broken = with_failure("new", dict(by="harness", kind="harness_error"), chips=None)
assert kinds(broken) == ["malformed row"] and broken["verdict"]["decision"] == "incomplete"
assert kinds(with_failure("new", dict(by="harness", kind="crash"), chips=None)) == ["malformed row"]

# ---- One opponent falling by more than five points, end to end --------------------------

# Against 4 the candidate loses 20 of 320 matches the incumbent wins: -6.25 points there.
slip = analyse(runner_log(rows_for(lambda mode, o, s, t: -100 if (mode, o, t) == ("new", "4", 0) and INDEX[s] % 8 == 0
                                   else result_160(mode, o, s, t), SEEDS), plan), "new", "match", plan)
assert slip["groups"]["4"]["score"]["mean_exact"] == Fraction(-25, 4)
assert status(slip, "each opponent") == "fail" and slip["verdict"]["verdict"] == "fail"
assert slip["verdict"]["decision"] == "not promoted" and status(slip, "runner log") == "pass"

# ---- Time, memory and fallback counts ---------------------------------------------------

measured = [dict(row, seconds=[2.0 + row["seed"] % 3, 9.0], metrics=dict(peak_kib=20480 + 1024 * row["seat"],
                                                                         fallback=dict(off_tree=3, unvisited=1)))
            if row["mode"] == "new" else row for row in good]
use = analyse(measured, "new", "match")["resources"]
assert use["new"] == dict(matches=24, timed=24, seconds=72.0, slowest=4.0, opponent_slowest=9.0, measured=24,
                          peak_kib=21504, median_peak_kib=20992.0, counted=24,
                          fallback=dict(off_tree=72, unvisited=24), walled=0, wall=0, longest_wall=None)
assert use["match"]["timed"] == use["match"]["measured"] == use["match"]["counted"] == 0
assert "| new | 24 | 24 | 72.0 | 3.00 | 4.00 | 9.00 | 24 | 21.0 | 20.5 | 24 | off_tree 72, unvisited 24 |" \
    in render(analyse(measured, "new", "match"))
assert "| match | 24 | 0 | n/a | n/a | n/a | n/a | 0 | n/a | n/a | 0 | n/a |" in render(analyse(measured, "new", "match"))

# ---- The command line -------------------------------------------------------------------


def run(*args):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        try:
            code = tool.main([str(a) for a in args])
        except SystemExit as stop:
            code = stop.code
    return code, out.getvalue()


log = work / "log.ndjson"
log.write_text("".join(json.dumps(row) + "\n" for row in full))
# A plan written here registers the analysis; it freezes nothing a runner checks, so it cannot pass.
old_made = work / "old-made.json"
code, out = run("--new-plan", old_made, "--name", "old cli", "--pair", "new", "match", "--opponents", "4", "5",
                "--first-deal-seed", 41000, "--deal-seeds", 160, "--bootstrap-seed", 20261230,
                "--frozen", "books=abc123", "engine=def456", "--note", "synthetic")
assert json.loads(old_made.read_text())["frozen"] == dict(books="abc123", engine="def456")
old_digest = hashlib.sha256(old_made.read_bytes()).hexdigest()
assert code == 0 and out.split() == [old_digest, "old-made.json"]
assert run("--new-plan", old_made, "--name", "cli", "--pair", "new", "match", "--opponents", "4", "5",
           "--first-deal-seed", 41000, "--deal-seeds", 160, "--bootstrap-seed", 1)[0] == 2   # never overwritten
old_log = work / "old-log.ndjson"
old_log.write_text("".join(json.dumps(row) + "\n" for row in rows_for(
    lambda mode, o, s, t: result_160(mode, o, SEEDS[s - 41000], t), range(41000, 41160))))
code, out = run(old_log, "--plan", old_made, "--plan-sha256", old_digest)
assert code == 0 and "(CONFIRMATORY, plan \"old cli\"" in out and "Verdict: inconclusive. Retain match." in out
assert "Frozen with the plan, not checked here: books abc123, engine def456." in out
assert "freezes nothing a runner checks" in out and "Decision: not promoted." in out
# The runner's plan and the runner's log.
made, made_digest = registered, digest
saved = work / "out.json"
code, out = run(log, "--plan", made, "--plan-sha256", made_digest, "--json", saved)
assert code == 0 and "(CONFIRMATORY, plan \"confirmation\"" in out and "Verdict: pass. Promote new." in out
assert "Decision: promote." in out and "Runner log" in out
stored = json.loads(saved.read_text())[0]
assert stored["verdict"]["verdict"] == "pass" and stored["groups"]["4+5"]["score"]["low"] == float(score["low"])
assert stored["verdict"]["decision"] == "promote" and stored["runner"]["problems"] == []
code, out = run(log, "--pair", "new", "match")
assert code == 0 and "(EXPLORATORY, unregistered log)" in out and "Verdict: inconclusive" in out
assert run(log, "--plan", made)[0] == 2                              # a plan without its hash
assert run(log, "--plan", made, "--plan-sha256", "0" * 64)[0] == 2   # a plan that was edited
assert run(log, "--plan", made, "--plan-sha256", made_digest, "--pair", "new", "match")[0] == 2
assert run(log, "--plan", made, "--plan-sha256", made_digest, "--bootstrap-seed", 1)[0] == 2
assert run(log)[0] == 2 and run("--pair", "new", "match")[0] == 2
assert run(log, "--pair", "new", "match", "--frozen", "a=b")[0] == 2
assert run("--new-plan", work / "bad.json", "--name", "x", "--pair", "new", "match", "--opponents", "4", "5",
           "--first-deal-seed", 1, "--deal-seeds", 160, "--bootstrap-seed", 1, "--frozen", "nohash")[0] == 2
assert not (work / "bad.json").exists()
with log.open("a") as file:
    file.write('{"mode": "new", "opponent": "4", "se')                # a line cut short
code, out = run(log, "--plan", made, "--plan-sha256", made_digest)
assert code == 1 and "malformed line: log.ndjson:1283" in out and "Verdict: inconclusive. Retain match." in out
assert "Decision: incomplete." in out
code, out = run(log, "--pair", "new", "match", "--prior", log)
assert code == 1 and "reused deals" in out

# ---- The archived panels ----------------------------------------------------------------

# The archived confirmation panel must still give the published figures.
log = HERE / "engine23/records/confirmation.ndjson"
digests = json.loads((HERE / "engine23/records/sha256.json").read_text()) if (HERE / "engine23/records/sha256.json").exists() else {}
assert digests.get("records/confirmation.ndjson", "2b9b969a688acbd00a0722a5b63772d954197cbe60b99983515653bc227e7cd2") \
    == hashlib.sha256(log.read_bytes()).hexdigest()
archive = [json.loads(line) for line in log.read_text().splitlines()]
published = {("ensemble", "match"): "+4.5 [-3.3, +11.5]", ("ensemble", "blend"): "+7.6 [-1.1, +16.5]"}
by_opponent = {("ensemble", "match"): {"4": "-0.1 [-2.3, +1.9]", "5": "+9.1 [-6.8, +24.2]"},   # report.py
               ("ensemble", "blend"): {"4": "-0.8 [-2.5, +1.1]", "5": "+15.9 [-1.7, +34.8]"}}  # engine23/verify.py
records = {("ensemble", "match"): ((39, 0, 1), (34, 0, 6)), ("ensemble", "blend"): ((39, 0, 1), (33, 0, 7))}
unreplayed = [row for row in archive if row["mode"] != "field"]
for (candidate, baseline), text in published.items():
    result = analyse(archive, candidate, baseline)
    out = result["groups"]
    assert result["issues"] == [] and result["ignored"] == 80 and len(result["clean"]) == 10
    assert out["4+5"]["chips"]["bootstrap"] == text and out["4+5"]["n"] == 10 and out["4+5"]["matches"] == 40
    assert {k: out[k]["chips"]["bootstrap"] for k in "45"} == by_opponent[candidate, baseline]
    assert out["4+5"]["record"] == records[candidate, baseline]       # 39 of 40 against 34 of 40
    assert out["4+5"]["chips"]["zero_inside"] == dict(bootstrap=True, t=True)
    # Rows of other policies never enter a block.
    assert analyse(unreplayed, candidate, baseline)["groups"] == out
    # Ten archived seeds were never registered: exploratory, whatever the numbers say.
    assert not result["registered"] and result["verdict"]["verdict"] == "inconclusive"
    assert f"## {candidate} minus {baseline}, paired on identical deals (EXPLORATORY, unregistered log)" in render(result)
# The 20,000-draw interval sits beside the published 10,000-draw one, about -3.3 to +11.5.
c = analyse(archive, "ensemble", "match")["groups"]["4+5"]
assert c["chips"]["mean_exact"] == Fraction(901, 200) and c["score"]["mean_exact"] == Fraction(25, 2)
assert (c["chips"]["low"], c["chips"]["high"]) == (Fraction(-269, 80), Fraction(92710, 8000))
assert abs(c["chips"]["low"] + 3.3) < 0.1 and abs(c["chips"]["high"] - 11.5) < 0.1
assert (c["score"]["low"], c["score"]["high"]) == (0, 25) and c["score"]["levels"] == (97.5, 85.0)
assert status(analyse(archive, "ensemble", "match")) == dict(
    registration="inconclusive", integrity="pass", reliability="pass",
    **{"match score": "inconclusive", "chip rate": "inconclusive", "each opponent": "pass", "clean run": "pass"})
# The six-seed panel was the one the old default mislabelled.
panel = [json.loads(line) for line in (HERE / "engine23/records/matches.ndjson").read_text().splitlines()]
first = analyse(panel, "ensemble", "match")
assert first["issues"] == [] and first["groups"]["4+5"]["record"] == ((23, 0, 1), (20, 0, 4))
assert not first["registered"] and "EXPLORATORY" in render(first) and first["verdict"]["verdict"] != "pass"
# Reusing the six-seed panel's deals in a "new" confirmation would be caught.
assert kinds(analyse(archive, "ensemble", "match", prior=panel)) == []
assert kinds(analyse(archive + panel, "ensemble", "match", prior=panel)) == ["reused deals"]
print("paired statistics agree with the fixtures, the checks and the archived confirmation figures")
