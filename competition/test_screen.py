"""Check the two-stage development selection of screen.py (rule riffle-dev-select/2) on made-up logs.

    python3 competition/test_screen.py

No engine, no match, no real log: every log here is written by this file with
chips chosen so that each ranking, tie, exclusion and refusal can be worked out
by hand. In a made-up log everyone wins by 100 chips from seat 0 and loses by
100 from seat 1 unless a policy is told otherwise, so the incumbent scores 50%
and every difference is a small exact fraction.
"""
from contextlib import redirect_stderr, redirect_stdout
from fractions import Fraction
import hashlib
import io
import json
from pathlib import Path
import shutil
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import confirm                                                     # noqa: E402
import paired                                                      # noqa: E402
import screen                                                      # noqa: E402
import seeds as seed_lists                                         # noqa: E402

work = Path(tempfile.mkdtemp())
CHECKS = [0]


def ok(condition, note=""):
    CHECKS[0] += 1
    assert condition, note


def refused(call, *words):
    try:
        call()
    except screen.Refused as refusal:
        ok(all(word in str(refusal) for word in words), f"{refusal!s} lacks one of {words}")
        return str(refusal)
    raise AssertionError(f"not refused: {words}")


# The frozen numbers, as the campaign file S6-development states them.
ok({key: value for key, value in screen.FROZEN.items() if key != "matrix"} == dict(
    id="S6-development", sha256="aa76c5da054ee43b39530d3fc2a077236fc6c068fa4cfdc9f54e8189de2fde10",
    generator_seed=20261231, stage1=(0, 20), stage2=(20, 40), top=4, chip_floor=-3, opponent_drop=10))
MATRIX = screen.FROZEN["matrix"]
ok(MATRIX["opponents"] == ("4", "5", "dev-sizes", "dev-click", "dev-toss", "dev-medley") and MATRIX["hands"] == 1000
   and MATRIX["book"] == "02f58eaeca99675e58dbf54e0c4a4c8997b17c2a7f09ec7808564947b6a2b0eb" and len(MATRIX["policies"]) == 14)
ok(screen.RULE2 == "riffle-dev-select/2" and screen.USABLE == Fraction(9, 10))

# Most checks use a smaller design of the same shape: 10 stage-1 seeds and 20 stage-2 seeds of another
# generator seed. The command-line checks at the end use the frozen sizes.
SMALL = dict(screen.FROZEN, generator_seed=4242, stage1=(0, 10), stage2=(10, 20), matrix=None)
OPPONENTS = ["4", "5", "dev-sizes", "dev-click", "dev-toss", "dev-medley"]
BOOK, BOOK_SHA = "s0seed4.h32.bin", "02f58eaeca99675e58dbf54e0c4a4c8997b17c2a7f09ec7808564947b6a2b0eb"
SHIPPED = {"calibrated.bin": "c" * 64}
SCRIPTED = {name: hashlib.sha256(name.encode()).hexdigest() for name in OPPONENTS[2:]}
DRAWS = 200         # intervals decide nothing in either rule; few draws keep this quick


def entry(mode, book=None, **env):
    books = {"RIFFLE_CANDIDATE": dict(file=book, sha256=BOOK_SHA, feature_mode=0)} if book else {}
    return dict(mode=mode, env={name: str(value) for name, value in env.items()}, books=books)


POLICIES = {"match": entry("match"), "ens": entry("ensemble"), "ens-t150": entry("ensemble", RIFFLE_TRANSLATE_BP=150),
            "cand": entry("candidate", BOOK), "cand-t150": entry("candidate", BOOK, RIFFLE_TRANSLATE_BP=150),
            "cand-nolp": entry("candidate", BOOK, RIFFLE_LEAD_PROTECTION=0), "candp": entry("candidate-priced", BOOK),
            "candp-t400": entry("candidate-priced", BOOK, RIFFLE_TRANSLATE_BP=400)}


# ---- What a policy does differently from the incumbent ------------------------------------

def ups(n, opponent="4"):
    """Win the seat-1 match against this opponent on the first n seeds."""
    return lambda o, i, t, row: row.update(chips=100) if o == opponent and t == 1 and i < n else None


def downs(n, opponent="4"):
    """Lose the seat-0 match against this opponent on the first n seeds."""
    return lambda o, i, t, row: row.update(chips=-100) if o == opponent and t == 0 and i < n else None


def shift(chips, opponents=("4", "5")):
    return lambda o, i, t, row: row.update(chips=row["chips"] + chips) if o in opponents else None


def one(opponent, index, seat, **change):
    return lambda o, i, t, row: row.update(change) if (o, i, t) == (opponent, index, seat) else None


def failure(by, kind, opponent, index, seat, **change):
    return one(opponent, index, seat, failure=[dict(by=by, kind=kind)], status="failed", **change)


def make(name, which, policies, results=None, *, spec=SMALL, opponents=OPPONENTS, hands=1000, seeds=None, skip=(),
         extra=(), fingerprint=None):
    """Write a made-up development log and return its path."""
    first, count = spec["stage1" if which == 1 else "stage2"]
    seeds = seed_lists.development(spec["generator_seed"], count, first) if seeds is None else seeds
    design = dict(name=f"made-up stage {which}", policies=policies, opponents=list(opponents), seeds=seeds, hands=hands)
    digest = hashlib.sha256(json.dumps(design, sort_keys=True).encode()).hexdigest()
    found = dict(code=dict(revision="e" * 40, tree="f" * 64, dirty=False), kernel=dict(sha256="a" * 64),
                 books={label: {v: b["sha256"] for v, b in policy["books"].items()} for label, policy in policies.items()},
                 opponents={o: SCRIPTED[o] for o in opponents if o in SCRIPTED}, shipped=dict(SHIPPED),
                 strategy={label: paired.strategy_of(policy) for label, policy in policies.items()})
    found.update(fingerprint or {})
    rows = [dict(type="header", stage="development", design=design, plan=dict(name=design["name"], sha256=digest),
                 fingerprint=found), dict(type="session")]
    for i, seed in enumerate(seeds):
        deals = hashlib.sha256(str(seed).encode()).hexdigest()
        for o in opponents:
            for seat in (0, 1):
                for label in policies:
                    if (label, o, i, seat) in skip:
                        continue
                    row = dict(type="match", stage="development", mode=label, opponent=o, seed=seed, seat=seat,
                               chips=100 if seat == 0 else -100, hands=1000, deals=deals, deals_expected=deals,
                               status="ok")
                    for edit in (results or {}).get(label, ()):
                        edit(o, i, seat, row)
                    rows.append(row)
    path = work / f"{name}.ndjson"
    path.write_text("".join(json.dumps(row) + "\n" for row in [*rows, *extra]))
    return path


def short(path, top=None, spec=SMALL):
    return screen.shortlist(*screen.load(path), spec=spec, top=top, draws=DRAWS)


def choose(one_path, two_path, spec=SMALL):
    return screen.select2(screen.load(one_path), screen.load(two_path), spec=spec, draws=DRAWS)


# ---- Stage 1: the shortlist ---------------------------------------------------------------

# Ordering, with every tie-break. 40 pooled public matches: one more win is 2.5 points and 0.25 bb/100.
A = {"cand": [ups(4)], "ens": [ups(3)], "candp": [ups(3), one("5", 9, 0, chips=101)], "ens-t150": [ups(2)],
     "cand-t150": [ups(2)], "cand-nolp": [ups(2)], "candp-t400": [downs(1)]}
stage1 = make("a1", 1, POLICIES, A)
result = short(stage1)
ok(result["incumbent"] == "match" and result["seeds"] == 10 and result["planned"] == 8 * 6 * 2 * 10)
ok(result["ranking"] == ["cand", "candp", "ens", "ens-t150", "cand-nolp", "cand-t150", "candp-t400"], result["ranking"])
ok(result["shortlisted"] == ["cand", "candp", "ens", "ens-t150"] and result["excluded"] == {} and result["top"] == 4)
table = result["table"]
ok([table[label]["gain"] for label in result["ranking"]] == [10, Fraction(15, 2), Fraction(15, 2), 5, 5, 5, Fraction(-5, 2)])
ok(table["cand"]["chips"] == 1 and table["ens"]["chips"] == Fraction(3, 4) and table["candp-t400"]["chips"] == Fraction(-1, 4))
# candp and ens tie on gain. One chip in one match, 1/800 bb/100, decides: the comparison is unrounded.
ok(table["candp"]["chips"] - table["ens"]["chips"] == Fraction(1, 800))
ok(paired.show(table["candp"]["chips"]) == paired.show(table["ens"]["chips"]))        # the same when printed
# ens-t150, cand-nolp and cand-t150 tie on gain and chips: ensemble before candidate, then the exact
# fallback before a translation bound.
ok(all(table[label]["gain"] == 5 and table[label]["chips"] == Fraction(1, 2) for label in ("ens-t150", "cand-nolp", "cand-t150")))
ok(all(table[label]["usable"] == 10 and table[label]["failures"] is None for label in table))
ok(short(stage1, top=2)["shortlisted"] == ["cand", "candp"] and short(stage1, top=9)["shortlisted"] == result["ranking"])
# A policy with a negative gain still advances when (a) and (b) hold: stage 1 selects nothing else.
ok(short(stage1, top=7)["shortlisted"][-1] == "candp-t400")
# The last tie-break is the label.
twins = {"match": entry("match"), "ens-b": entry("ensemble"), "ens-a": entry("ensemble"),
         "ens-c": entry("ensemble", RIFFLE_LEAD_PROTECTION=0), "ens-d": entry("ensemble", RIFFLE_TRANSLATE_BP=50)}
ok(short(make("twins", 1, twins))["ranking"] == ["ens-a", "ens-b", "ens-c", "ens-d"])
ok(short(make("twins-2", 1, twins, {"ens-d": [one("4", 0, 0, chips=101)]}))["ranking"] == ["ens-d", "ens-a", "ens-b", "ens-c"])

# The stage-2 command: seeds 10..29 of the small design here, the incumbent and the shortlist with
# their books and switches, the same opponents.
ok(result["command"] == [
    "python3", "competition/screen.py", "run", "CACHE", "--books", "BOOKS", "--generator-seed", "4242", "--first", "10",
    "--count", "20", "--hands", "1000", "--policy", "match=match", "--policy", "cand=candidate",
    "--book", f"cand:RIFFLE_CANDIDATE={BOOK}", "--policy", "candp=candidate-priced",
    "--book", f"candp:RIFFLE_CANDIDATE={BOOK}", "--policy", "ens=ensemble", "--policy", "ens-t150=ensemble",
    "--env", "ens-t150:RIFFLE_TRANSLATE_BP=150", "--opponents", *OPPONENTS, "--name", "development stage 2",
    "--log", "STAGE2_LOG", "--work", "WORK"], result["command"])
ok(result["frozen_matrix"] is False)


def read_back(command):
    """The policies a printed command names, as screen.py run would read them."""
    def values(flag):
        return [command[i + 1] for i, word in enumerate(command) if word == flag]
    modes = confirm.pairs(values("--policy"), "--policy")
    books, env = screen.labelled(values("--book"), "--book"), screen.labelled(values("--env"), "--env")
    return {label: (mode, env.get(label, {}), books.get(label, {})) for label, mode in modes.items()}


everything = short(stage1, top=7)["command"]
ok(read_back(everything) == {label: (POLICIES[label]["mode"], POLICIES[label]["env"],
                                     {v: b["file"] for v, b in POLICIES[label]["books"].items()})
                             for label in ["match", *short(stage1, top=7)["ranking"]]})
ok(list(read_back(everything)) == ["match", *short(stage1, top=7)["ranking"]])
text = screen.render_shortlist(result)
ok(text.startswith("# DEVELOPMENT stage-1 shortlist") and text.count("SHORTLISTED") == 4)
ok(text.count("NOT THE FROZEN RULE") == 1 and screen.OTHER_MATRIX in text)          # the small design has no frozen matrix
ok("| 1 | cand | candidate | s0seed4.h32.bin 02f58eaeca99 | on | 0 | 10/10 | none | +10.00 [" in text, text)
ok("| 5 | cand-nolp | candidate | s0seed4.h32.bin 02f58eaeca99 | off | 0 | 10/10 | none | +5.00 [" in text)
ok("    python3 competition/screen.py run CACHE --books BOOKS --generator-seed 4242 --first 10 --count 20" in text)
ok("Shortlisted for stage 2 (4): cand, candp, ens, ens-t150." in text and "supports no claim" in text)
ok("NOT THE FROZEN RULE: --top 2" in screen.render_shortlist(short(stage1, top=2)))

# Condition (a) on its own: a match without a chip result makes its seed unusable. One such seed
# leaves nine in ten, two do not. A harness error is not a failure of the policy.
lost = [failure("harness", "harness_error", "dev-click", 8, 1, chips=None)]
result = short(make("a-one", 1, POLICIES, dict(A, cand=A["cand"] + lost)))
ok(result["excluded"] == {} and result["table"]["cand"]["usable"] == 9 and result["ranking"][0] == "cand")
ok(result["table"]["cand"]["gain"] == Fraction(4 * 100, 36) and result["table"]["cand"]["other_failure_rows"] == 1)
lost.append(failure("harness", "harness_error", "5", 7, 0, chips=None))
result = short(make("a-two", 1, POLICIES, dict(A, cand=A["cand"] + lost)))
ok(result["excluded"] == {"cand": ["a: 8 of 10 seeds usable, fewer than nine in ten"]}, result["excluded"])
ok(result["shortlisted"] == ["candp", "ens", "ens-t150", "cand-nolp"] and result["table"]["cand"]["failures"] is None)
ok("| - | cand | candidate | s0seed4.h32.bin 02f58eaeca99 | on | 0 | 8/10 | none |" in screen.render_shortlist(result))
ok("no: fails a: 8 of 10 seeds usable" in screen.render_shortlist(result))
# The same for a match played twice, a match on other deals and a row that cannot be read.
double = dict(type="match", stage="development", mode="cand", opponent="4", seat=0, chips=100, hands=1000, status="ok")
seeds1 = seed_lists.development(4242, 10, 0)
for tag, rows in [("twice", [dict(double, seed=s, deals=hashlib.sha256(str(s).encode()).hexdigest()) for s in seeds1[:2]]),
                  ("unreadable", [dict(double, seed=s, deals=hashlib.sha256(str(s).encode()).hexdigest(), chips="many")
                                  for s in seeds1[:2]])]:
    result = short(make("a-" + tag, 1, POLICIES, A, extra=rows))
    ok(result["excluded"] == {"cand": ["a: 8 of 10 seeds usable, fewer than nine in ten"]}, (tag, result["excluded"]))
result = short(make("a-deals", 1, POLICIES, dict(A, ens=A["ens"] + [one("5", 0, 1, deals="0" * 64),
                                                                      one("dev-toss", 1, 1, deals="1" * 64)])))
ok(set(result["excluded"]) == set(POLICIES) - {"match"})       # a seed with two deal digests is unusable for everyone
# The incumbent's unusable seeds count for every policy.
bad = [failure("harness", "harness_error", "4", 0, 0, chips=None), failure("harness", "harness_error", "4", 1, 0, chips=None)]
result = short(make("a-incumbent", 1, POLICIES, dict(A, match=bad)))
ok(set(result["excluded"]) == set(POLICIES) - {"match"} and result["shortlisted"] == [] and result["command"] is None)
ok(all(reasons == ["a: 8 of 10 seeds usable, fewer than nine in ten"] for reasons in result["excluded"].values()))
text = screen.render_shortlist(result)
ok("Shortlisted for stage 2 (0): none." in text and "no candidate, default retained" in text and "screen.py run" not in text)
# "With a chip result": an incumbent match that failed without one costs that seed and no more. The
# incumbent's failure is not the policy's, and the comparison on the other nine seeds stands.
result = short(make("a-chips", 1, POLICIES, dict(A, match=[failure("riffle", "crash", "5", 2, 1, chips=None)])))
ok(result["excluded"] == {} and all(row["usable"] == 9 and row["failures"] is None for row in result["table"].values()))
ok(result["ranking"][:4] == ["cand", "candp", "ens", "ens-t150"] and result["table"]["cand"]["chips"] is not None)

# Condition (b) on its own: any failure of the policy, of any kind, against any opponent. The match
# keeps its chip result here, so every seed stays usable.
for kind in ("timeout", "illegal_action", "crash", "hidden_state", "policy_inactive"):
    for opponent in ("5", "dev-medley"):
        result = short(make(f"b-{kind}-{opponent}", 1, POLICIES,
                            dict(A, cand=A["cand"] + [failure("riffle", kind, opponent, 6, 1)])))
        ok(result["excluded"] == {"cand": [f"b: 1 {kind}"]} and result["table"]["cand"]["usable"] == 10, (kind, result["excluded"]))
        ok(result["shortlisted"] == ["candp", "ens", "ens-t150", "cand-nolp"])
result = short(make("b-two", 1, POLICIES, dict(A, cand=A["cand"] + [failure("riffle", "timeout", "4", 0, 0),
                                                                    failure("riffle", "timeout", "4", 5, 0),
                                                                    failure("riffle", "crash", "dev-toss", 1, 1)])))
ok(result["excluded"] == {"cand": ["b: 1 crash, 2 timeout"]} and result["table"]["cand"]["failure_count"] == 3)
# An opponent's failure, or the harness's, with a chip result is nobody's exclusion.
result = short(make("b-other", 1, POLICIES, dict(A, cand=A["cand"] + [failure("opponent", "timeout", "4", 0, 0),
                                                                      failure("harness", "harness_error", "5", 5, 0)])))
ok(result["excluded"] == {} and result["shortlisted"][0] == "cand" and result["table"]["cand"]["other_failure_rows"] == 2)
# The incumbent's own failure excludes nobody.
result = short(make("b-incumbent", 1, POLICIES, dict(A, match=[failure("riffle", "timeout", "4", 0, 0)])))
ok(result["excluded"] == {} and len(result["shortlisted"]) == 4)
# Both at once are both reported.
result = short(make("ab", 1, POLICIES, dict(A, ens=A["ens"] + lost + [failure("riffle", "crash", "4", 9, 0)])))
ok(result["excluded"] == {"ens": ["a: 8 of 10 seeds usable, fewer than nine in ten", "b: 1 crash"]})
# Fewer than four qualify: all that qualify advance, a negative gain included.
crash = [failure("riffle", "crash", "4", 0, 0)]
few_path = make("few", 1, POLICIES, {label: edits + crash * (label in ("cand", "ens", "candp", "cand-nolp"))
                                         for label, edits in A.items()})
few = short(few_path)
ok(few["shortlisted"] == ["ens-t150", "cand-t150", "candp-t400"] and len(few["excluded"]) == 4)
ok(few["command"][few["command"].index("--opponents") - 2:few["command"].index("--opponents")] ==
   ["--env", "candp-t400:RIFFLE_TRANSLATE_BP=400"])
none = short(make("none", 1, POLICIES, {label: edits + crash for label, edits in A.items()}))
ok(none["shortlisted"] == [] and none["ranking"] == [] and none["command"] is None and len(none["excluded"]) == 7)

# Refusals of the shortlist: a planned match without a row, seeds that are not the stage's.
refused(lambda: short(make("r-missing", 1, POLICIES, A, skip={("cand-t150", "dev-toss", 4, 1)})),
        "stage 1", "1 of 960 planned matches have no row")
refused(lambda: short(make("r-missing-3", 1, POLICIES, A, skip={("match", "4", 0, 0), ("ens", "5", 9, 1), ("ens", "5", 8, 1)})),
        "3 of 960 planned matches have no row")
refused(lambda: short(make("r-seeds", 1, POLICIES, A, seeds=seed_lists.development(4243, 10, 0))),
        "stage 1", "not development seeds 0..9 of generator seed 4242")
refused(lambda: short(make("r-offset", 1, POLICIES, A, seeds=seed_lists.development(4242, 10, 1))), "not development seeds 0..9")
refused(lambda: short(make("r-count", 1, POLICIES, A, seeds=seed_lists.development(4242, 9, 0))), "not development seeds 0..9")
refused(lambda: short(make("r-confirmation", 1, POLICIES, A, seeds=seed_lists.confirmation(4242, 10))), "not development seeds")
refused(lambda: short(make("r-two-plain", 1, dict(POLICIES, other=entry("match")), A)), "exactly one policy with mode match")
refused(lambda: short(make("r-stage2", 2, POLICIES, A)), "stage 1", "not development seeds 0..9")

# ---- Stage 2: rule riffle-dev-select/2 ----------------------------------------------------

FOUR = {label: POLICIES[label] for label in ("match", "cand", "candp", "ens", "ens-t150")}
# 80 pooled public matches: one more win is 1.25 points and 0.125 bb/100. 40 matches an opponent:
# one more loss is 2.5 points against it.
B = {"cand": [ups(4)], "candp": [ups(2)], "ens": [], "ens-t150": [downs(1, "5")]}
plain = choose(stage1, make("b2", 2, FOUR, B))
ok(plain["rule"] == "riffle-dev-select/2" and plain["incumbent"] == "match" and plain["stage1"]["shortlisted"] ==
   ["cand", "candp", "ens", "ens-t150"] and plain["stage2"]["seeds"] == 20 and plain["stage2"]["planned"] == 1200)
ok(plain["ranking"] == ["cand", "candp", "ens", "ens-t150"] and plain["excluded"] == {} and plain["selected"] == "cand")
ok([plain["table"][label]["gain"] for label in plain["ranking"]] == [5, Fraction(5, 2), 0, Fraction(-5, 4)])
ok(plain["table"]["cand"]["chips"] == Fraction(1, 2) and plain["table"]["ens-t150"]["by_opponent"]["5"] == Fraction(-5, 2))
ok(all(row["eligible"] and all(c["holds"] for c in row["conditions"].values()) for row in plain["table"].values()))
ok(plain["decision"] == "selected for confirmation: cand" and plain["same_code"] is True)
text = screen.render_select(plain)
ok(text.startswith("# DEVELOPMENT selection by rule riffle-dev-select/2") and "DECISION: selected for confirmation: cand." in text)
ok("(a) usable seeds, at least 18 |" in text and "at least -3 |" in text and "at least -10 |" in text)
ok("| cand | candidate | s0seed4.h32.bin 02f58eaeca99 | on | 0 | 20 of 20 seeds usable: holds | stage 1: none; stage 2: "
   "none: holds | +0.50 bb/100: holds | lowest +0.00 against 5: holds | yes | +5.00 [" in text, text)
ok("Ranking of eligible policies: 1. cand (+5.00 points), 2. candp (+2.50 points), 3. ens (+0.00 points), "
   "4. ens-t150 (-1.25 points)." in text and "NOTE: the two stages record different code" not in text)
# Stage 1's order does not carry over: stage 2 alone ranks.
turned = choose(stage1, make("turned", 2, FOUR, {"ens-t150": [ups(3)], "ens": [ups(1)], "cand": [], "candp": [downs(1)]}))
ok(turned["ranking"] == ["ens-t150", "ens", "cand", "candp"] and turned["selected"] == "ens-t150")
# Ties: chips, unrounded, then simplicity.
tied = choose(stage1, make("tied", 2, FOUR, {"cand": [ups(2)], "candp": [ups(2), one("5", 19, 0, chips=101)],
                                             "ens": [ups(2)], "ens-t150": [ups(2)]}))
ok(tied["ranking"] == ["candp", "ens", "ens-t150", "cand"] and tied["selected"] == "candp", tied["ranking"])
ok(tied["table"]["candp"]["chips"] - tied["table"]["ens"]["chips"] == Fraction(1, 1600))

# Condition (c) on its own: a point estimate of exactly -3 bb/100 holds, one chip less does not.
edge = [ups(4), shift(-70)]
result = choose(stage1, make("c-at", 2, FOUR, dict(B, cand=edge)))
ok(result["table"]["cand"]["chips"] == -3 and result["table"]["cand"]["conditions"]["c"]["holds"] and result["selected"] == "cand")
result = choose(stage1, make("c-below", 2, FOUR, dict(B, cand=edge + [one("5", 19, 0, chips=29)])))
ok(result["table"]["cand"]["chips"] == -3 - Fraction(1, 1600) and result["excluded"] == {"cand": ["c"]}, result["excluded"])
ok(result["ranking"] == ["candp", "ens", "ens-t150"] and result["selected"] == "candp" and result["table"]["cand"]["gain"] == 5)
ok("-3.00 bb/100: FAILS" in screen.render_select(result) and "- cand is not eligible: fails (c)" in screen.render_select(result))
# It is the point estimate, not a bound: a wide interval around +0.5 holds.
ok(plain["table"]["cand"]["chips_interval"][0] < plain["table"]["cand"]["chips"] and plain["table"]["cand"]["conditions"]["c"]["holds"])
# Scripted opponents do not enter (c).
result = choose(stage1, make("c-scripted", 2, FOUR, dict(B, cand=[ups(4), shift(-90, OPPONENTS[2:])])))
ok(result["table"]["cand"]["chips"] == Fraction(1, 2) and result["selected"] == "cand")

# Condition (d) on its own: 10 points below against one opponent holds, 12.5 does not; public or scripted.
for opponent in ("dev-toss", "5"):
    result = choose(stage1, make(f"d-at-{opponent}", 2, FOUR, dict(B, cand=[ups(4), downs(4, opponent)])))
    ok(result["table"]["cand"]["by_opponent"][opponent] == -10 and result["excluded"] == {}, result["excluded"])
    result = choose(stage1, make(f"d-below-{opponent}", 2, FOUR, dict(B, cand=[ups(4), downs(5, opponent)])))
    ok(result["table"]["cand"]["by_opponent"][opponent] == Fraction(-25, 2) and result["excluded"] == {"cand": ["d"]})
    ok(result["table"]["cand"]["conditions"]["d"]["text"] == f"lowest -12.50 against {opponent}")
    ok(result["selected"] == "candp" and result["table"]["cand"]["conditions"]["c"]["holds"])
ok(choose(stage1, make("d-scripted", 2, FOUR, dict(B, cand=[ups(4), downs(5, "dev-toss")])))["table"]["cand"]["gain"] == 5)
# A fall spread over opponents, 7.5 points each, is not a fall against a single one.
result = choose(stage1, make("d-spread", 2, FOUR, dict(B, cand=[ups(4)] + [downs(3, o) for o in OPPONENTS[2:]])))
ok(result["excluded"] == {} and result["selected"] == "cand")

# Condition (a) on its own: 18 of 20 usable seeds hold, 17 do not.
gone = [failure("harness", "harness_error", "dev-sizes", i, 0, chips=None) for i in (17, 18, 19)]
result = choose(stage1, make("a2-18", 2, FOUR, dict(B, cand=B["cand"] + gone[:2])))
ok(result["excluded"] == {} and result["table"]["cand"]["usable"] == 18 and result["selected"] == "cand")
ok(result["table"]["cand"]["gain"] == Fraction(4 * 100, 72))            # on its 18 usable seeds
result = choose(stage1, make("a2-17", 2, FOUR, dict(B, cand=B["cand"] + gone)))
ok(result["excluded"] == {"cand": ["a"]} and result["table"]["cand"]["conditions"]["a"]["text"] == "17 of 20 seeds usable")
ok(result["selected"] == "candp" and result["table"]["cand"]["conditions"]["b"]["holds"])
# The incumbent's three unusable seeds leave nobody eligible.
result = choose(stage1, make("a2-incumbent", 2, FOUR, dict(B, match=gone)))
ok(result["ranking"] == [] and result["selected"] is None and all(v == ["a"] for v in result["excluded"].values()))
ok("DECISION: none selected (no policy is eligible)." in screen.render_select(result))

# Condition (b) on its own: a failure of the policy in stage 2, the match still with a chip result.
for kind in ("timeout", "illegal_action", "crash", "hidden_state", "policy_inactive"):
    result = choose(stage1, make(f"b2-{kind}", 2, FOUR, dict(B, cand=B["cand"] + [failure("riffle", kind, "dev-click", 11, 1)])))
    ok(result["excluded"] == {"cand": ["b"]} and result["table"]["cand"]["usable"] == 20 and result["selected"] == "candp")
    ok(result["table"]["cand"]["conditions"]["b"]["text"] == f"stage 1: none; stage 2: 1 {kind}")
result = choose(stage1, make("b2-other", 2, FOUR, dict(B, cand=B["cand"] + [failure("opponent", "crash", "5", 3, 0)],
                                                       match=[failure("riffle", "timeout", "4", 0, 0)])))
ok(result["excluded"] == {} and result["selected"] == "cand")
# Several conditions at once are all named.
result = choose(stage1, make("all", 2, FOUR, dict(B, cand=[shift(-80), downs(5, "dev-medley")] + gone
                                                  + [failure("riffle", "crash", "4", 0, 0)])))
ok(result["excluded"] == {"cand": ["a", "b", "c", "d"]} and result["selected"] == "candp")

# None selected: the best eligible policy has no gain above zero, whatever an ineligible one shows.
for tag, results, ranking in [("zero", {"cand": [], "candp": [], "ens": [downs(1)], "ens-t150": [downs(2)]},
                               ["cand", "candp", "ens", "ens-t150"]),
                              ("below", {label: [downs(1)] for label in B}, ["ens", "ens-t150", "cand", "candp"]),
                              ("barred", {"cand": [ups(6), downs(5, "dev-toss")], "candp": [], "ens": [downs(1)],
                                          "ens-t150": [downs(1)]}, ["candp", "ens", "ens-t150"])]:
    result = choose(stage1, make("none-" + tag, 2, FOUR, results))
    ok(result["selected"] is None and result["ranking"] == ranking, (tag, result["ranking"]))
    ok(result["decision"] == "none selected: the incumbent stays, no confirmation is run and the section 6 row is "
       "recorded as: no candidate, default retained")
    text = screen.render_select(result)
    ok("DECISION: none selected (no eligible policy has a gain above zero). The incumbent match stays, no confirmation "
       "is run and the section 6 row is recorded as: no candidate, default retained." in text and "selected for" not in text)
# The smallest gain above zero selects.
ok(choose(stage1, make("least", 2, FOUR, {"cand": [], "candp": [], "ens": [], "ens-t150": [ups(1, "5")]}))["selected"] == "ens-t150")

# A shortlist of fewer than four is what stage 2 must hold then.
few_two = {label: POLICIES[label] for label in ("match", "ens-t150", "cand-t150", "candp-t400")}
result = choose(few_path, make("few-2", 2, few_two, {"cand-t150": [ups(1)]}))
ok(result["selected"] == "cand-t150" and result["stage1"]["shortlisted"] == ["ens-t150", "cand-t150", "candp-t400"])

# ---- Refusals of the selection, each on its own -------------------------------------------

good = make("good", 2, FOUR, B)
ok(choose(stage1, good)["selected"] == "cand")
# Stage 2 is not exactly the incumbent plus the shortlist.
five = dict(FOUR, **{"cand-nolp": POLICIES["cand-nolp"]})
refused(lambda: choose(stage1, make("r-extra", 2, five, B)), "not the incumbent plus the stage-1 shortlist",
        "(match, cand, candp, ens, ens-t150)", "not shortlisted cand-nolp")
three = {label: FOUR[label] for label in ("match", "cand", "candp", "ens")}
refused(lambda: choose(stage1, make("r-absent", 2, three, B)), "not the incumbent plus the stage-1 shortlist", "absent ens-t150")
swapped = dict(three, **{"cand-nolp": POLICIES["cand-nolp"]})
refused(lambda: choose(stage1, make("r-swapped", 2, swapped, B)), "not shortlisted cand-nolp", "absent ens-t150")
refused(lambda: choose(stage1, make("r-unknown", 2, dict(three, new=entry("ensemble", RIFFLE_TRANSLATE_BP=50)), B)),
        "not shortlisted new", "absent ens-t150")
# The same labels with other switches, another mode or another book.
for tag, change, words in [
        ("switch", {"ens-t150": entry("ensemble", RIFFLE_TRANSLATE_BP=400)}, ("ens-t150 is not the stage-1 policy", "switches")),
        ("switch-added", {"ens": entry("ensemble", RIFFLE_LEAD_PROTECTION=0)}, ("ens is not the stage-1 policy",)),
        ("switch-spelt", {"cand": entry("candidate", BOOK, RIFFLE_LEAD_PROTECTION=1)}, ("cand is not the stage-1 policy",)),
        ("mode", {"candp": entry("candidate", BOOK)}, ("candp is not the stage-1 policy", "mode")),
        ("book-dropped", {"cand": entry("candidate")}, ("book digests of cand differ",)),
        ("book", {"cand": dict(FOUR["cand"], books={"RIFFLE_CANDIDATE": dict(file=BOOK, sha256="9" * 64, feature_mode=0)})},
         ("book digests of cand differ",)),
        ("book-file", {"cand": dict(FOUR["cand"], books={"RIFFLE_CANDIDATE": dict(file="other.bin", sha256=BOOK_SHA,
                                                                                 feature_mode=0)})},
         ("cand is not the stage-1 policy",))]:
    refused(lambda: choose(stage1, make("r-" + tag, 2, dict(FOUR, **change), B)), *words)
# A second policy with mode match and no switch means no single incumbent.
refused(lambda: choose(stage1, make("r-incumbent", 2, dict(FOUR, ens=entry("match")), B)), "stage 2", "exactly one policy")
# The book the runner found differs from the one stage 1 found, though both designs name the same digest.
found = {label: {v: b["sha256"] for v, b in policy["books"].items()} for label, policy in FOUR.items()}
refused(lambda: choose(stage1, make("r-found", 2, FOUR, B, fingerprint=dict(books=dict(found, candp={"RIFFLE_CANDIDATE": "7" * 64})))),
        "book digests of candp differ")
refused(lambda: choose(stage1, make("r-shipped", 2, FOUR, B, fingerprint=dict(shipped={"calibrated.bin": "d" * 64}))),
        "digests of the shipped books differ")
# A planned match without a row, in either log.
refused(lambda: choose(stage1, make("r-row-2", 2, FOUR, B, skip={("ens", "dev-medley", 19, 1)})),
        "stage 2", "1 of 1,200 planned matches have no row")
refused(lambda: choose(make("r-row-1", 1, POLICIES, A, skip={("candp-t400", "4", 0, 0)}), good),
        "stage 1", "1 of 960 planned matches have no row")
# Another generator seed, or other seeds of the same one, in either log.
refused(lambda: choose(stage1, make("r-g2", 2, FOUR, B, seeds=seed_lists.development(4243, 20, 10))),
        "stage 2", "not development seeds 10..29 of generator seed 4242")
refused(lambda: choose(make("r-g1", 1, POLICIES, A, seeds=seed_lists.development(4243, 10, 0)), good),
        "stage 1", "not development seeds 0..9 of generator seed 4242")
refused(lambda: choose(stage1, make("r-same-seeds", 2, FOUR, B, seeds=seed_lists.development(4242, 20, 0))), "stage 2")
refused(lambda: choose(stage1, make("r-short", 2, FOUR, B, seeds=seed_lists.development(4242, 19, 10))), "stage 2")
refused(lambda: choose(stage1, make("r-long", 2, FOUR, B, seeds=seed_lists.development(4242, 21, 10))), "stage 2")
refused(lambda: choose(stage1, stage1), "stage 2", "not development seeds 10..29")
refused(lambda: choose(good, good), "stage 1", "not development seeds 0..9")
# Other opponents, or the same in another order, or a scripted opponent of other code.
refused(lambda: choose(stage1, make("r-opponents", 2, FOUR, B, opponents=OPPONENTS[:5])), "the opponents differ")
refused(lambda: choose(stage1, make("r-order", 2, FOUR, B, opponents=["5", "4", *OPPONENTS[2:]])), "the opponents differ")
refused(lambda: choose(stage1, make("r-scripted", 2, FOUR, B, fingerprint=dict(opponents=dict(SCRIPTED, **{"dev-toss": "0" * 64})))),
        "scripted opponent digests differ")
# Other hands per match.
refused(lambda: choose(stage1, make("r-hands", 2, FOUR, B, hands=500)), "the hands per match differ: 1000 in stage 1, 500 in stage 2")
# Several reasons are all given.
said = refused(lambda: choose(stage1, make("r-many", 2, five, B, hands=500, opponents=OPPONENTS[:5])),
               "the opponents differ", "the hands per match differ", "not shortlisted cand-nolp")
ok(said.count(";") >= 2)
# Another code revision is no refusal. The frozen file allows it on a condition this cannot check, so it is said.
later = choose(stage1, make("later", 2, FOUR, B, fingerprint=dict(code=dict(revision="1" * 40, tree="2" * 64, dirty=False))))
ok(later["selected"] == "cand" and later["same_code"] is False and "NOTE: the two stages record different code" in screen.render_select(later))

# ---- The commands, at the frozen sizes ----------------------------------------------------

FULL = {"match": entry("match"), "match-nolp": entry("match", RIFFLE_LEAD_PROTECTION=0), "ens": entry("ensemble"),
        "ens-t150": entry("ensemble", RIFFLE_TRANSLATE_BP=150), "ens-t400": entry("ensemble", RIFFLE_TRANSLATE_BP=400),
        "ens-nolp": entry("ensemble", RIFFLE_LEAD_PROTECTION=0), "cand": entry("candidate", BOOK),
        "cand-t150": entry("candidate", BOOK, RIFFLE_TRANSLATE_BP=150),
        "cand-t400": entry("candidate", BOOK, RIFFLE_TRANSLATE_BP=400),
        "cand-nolp": entry("candidate", BOOK, RIFFLE_LEAD_PROTECTION=0), "candp": entry("candidate-priced", BOOK),
        "candp-t150": entry("candidate-priced", BOOK, RIFFLE_TRANSLATE_BP=150),
        "candp-t400": entry("candidate-priced", BOOK, RIFFLE_TRANSLATE_BP=400),
        "candp-nolp": entry("candidate-priced", BOOK, RIFFLE_LEAD_PROTECTION=0)}
ok(len(FULL) == 14 and len(FULL) * 6 * 2 * 20 == 3360)
# 80 pooled public matches in stage 1: one more win is 1.25 points.
C = {"ens-t400": [ups(6)], "cand-nolp": [ups(5)], "match-nolp": [ups(5)], "candp": [ups(4)], "ens": [ups(3)],
     "cand": [ups(9), failure("riffle", "timeout", "dev-sizes", 12, 0)]}
full1 = make("full-1", 1, FULL, C, spec=screen.FROZEN)


def run(*argv):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        try:
            code = screen.main(list(argv))
        except SystemExit as stop:
            code = stop.code
    return code, out.getvalue(), err.getvalue()


code, out, err = run("shortlist", str(full1), "--json", str(work / "short.json"))
ok(code == 0 and err == "" and out.count("SHORTLISTED") == 4, (code, err))
ok("Shortlisted for stage 2 (4): ens-t400, match-nolp, cand-nolp, candp." in out, out[-900:])
ok("| - | cand | candidate | s0seed4.h32.bin 02f58eaeca99 | on | 0 | 20/20 | 1 timeout | +11.25 [" in out
   and "no: fails b: 1 timeout" in out)
ok("    python3 competition/screen.py run CACHE --books BOOKS --generator-seed 20261231 --first 20 --count 40 --hands 1000 "
   "--policy match=match --policy ens-t400=ensemble --env ens-t400:RIFFLE_TRANSLATE_BP=400 --policy match-nolp=match "
   "--env match-nolp:RIFFLE_LEAD_PROTECTION=0 --policy cand-nolp=candidate "
   f"--book cand-nolp:RIFFLE_CANDIDATE={BOOK} --env cand-nolp:RIFFLE_LEAD_PROTECTION=0 --policy candp=candidate-priced "
   f"--book candp:RIFFLE_CANDIDATE={BOOK} --opponents 4 5 dev-sizes dev-click dev-toss dev-medley "
   "--name 'development stage 2' --log STAGE2_LOG --work WORK\n" in out, out[-1200:])
ok("NOT THE FROZEN RULE" not in out)
ok("20 development seeds, 3,360 planned matches, every one with a row." in out and "SHA-256 aa76c5da054ee43b" in out)
saved = json.loads((work / "short.json").read_text())
ok(saved["frozen_matrix"] is True)
ok(saved["shortlisted"] == ["ens-t400", "match-nolp", "cand-nolp", "candp"] and saved["table"]["ens-t400"]["gain"] == 7.5
   and saved["excluded"] == {"cand": ["b: 1 timeout"]} and saved["ranking"][4:6] == ["ens", "ens-nolp"])
code, out, err = run("shortlist", str(full1), "--top", "3")
ok(code == 0 and out.count("SHORTLISTED") == 3 and "NOT THE FROZEN RULE: --top 3" in out)
ok(run("shortlist", str(full1), "--top", "0")[0] == 2)
code, out, err = run("shortlist", str(stage1))                     # the small design is not the frozen one
ok(code == 3 and out == "" and err.startswith("REFUSED: stage 1 is not the frozen matrix: frozen policies that are absent: "))
code, out, err = run("shortlist", str(stage1), "--other-matrix")
ok(code == 3 and out == "" and err.startswith("REFUSED: stage 1: the log's seeds are not development seeds 0..19 of "
                                               "generator seed 20261231"))

# Stage 1 must be the frozen matrix: 14 policies with their modes, switches and the one book, the six
# opponents, 1,000 hands. Each departure is a refusal on its own; --other-matrix reads such a log and says so.
ok(screen.departures(screen.load(full1)[0]["design"], MATRIX) == [])
other_book = dict(file=BOOK, sha256="9" * 64, feature_mode=0)
for tag, words, change in [
        ("absent", ("frozen policies that are absent: ens-t400",), dict(policies={k: v for k, v in FULL.items() if k != "ens-t400"})),
        ("extra", ("policies that are not frozen: ens-t50",), dict(policies=dict(FULL, **{"ens-t50": entry("ensemble", RIFFLE_TRANSLATE_BP=50)}))),
        ("switch", ("cand-t150 is not the frozen policy",), dict(policies=dict(FULL, **{"cand-t150": entry("candidate", BOOK, RIFFLE_TRANSLATE_BP=200)}))),
        ("mode", ("candp is not the frozen policy",), dict(policies=dict(FULL, candp=entry("candidate", BOOK)))),
        ("stray", ("ens is not the frozen policy",), dict(policies=dict(FULL, ens=entry("ensemble", RIFFLE_OTHER=1)))),
        ("book", ("cand does not load exactly the frozen book",),
         dict(policies=dict(FULL, cand=dict(FULL["cand"], books={"RIFFLE_CANDIDATE": other_book})))),
        ("no-book", ("candp-nolp does not load exactly the frozen book",),
         dict(policies=dict(FULL, **{"candp-nolp": entry("candidate-priced", RIFFLE_LEAD_PROTECTION=0)}))),
        ("a-book", ("ens-nolp does not load no book, as frozen",),
         dict(policies=dict(FULL, **{"ens-nolp": entry("ensemble", BOOK, RIFFLE_LEAD_PROTECTION=0)}))),
        ("opponents", ("opponents 4 5 dev-sizes dev-click dev-toss, not 4 5 dev-sizes",), dict(opponents=OPPONENTS[:5])),
        ("hands", ("500 hands per match, not 1,000",), dict(hands=500))]:
    path = make("m-" + tag, 1, change.pop("policies", FULL), C, spec=screen.FROZEN, **change)
    code, out, err = run("shortlist", str(path))
    ok(code == 3 and out == "" and err.startswith("REFUSED: stage 1 is not the frozen matrix: ") and all(w in err for w in words),
       (tag, err))
    code, out, err = run("shortlist", str(path), "--other-matrix")
    ok(code == 0 and err == "" and screen.OTHER_MATRIX in out and "Shortlisted for stage 2" in out, (tag, code, err))
# The same switch spelt out, the opponents in another order and the book under another file name are the frozen matrix.
same = dict(FULL, ens=entry("ensemble", RIFFLE_LEAD_PROTECTION=1, RIFFLE_TRANSLATE_BP=0),
            cand=dict(FULL["cand"], books={"RIFFLE_CANDIDATE": dict(file="h32.bin", sha256=BOOK_SHA, feature_mode=0)}))
code, out, err = run("shortlist", str(make("m-same", 1, same, C, spec=screen.FROZEN, opponents=OPPONENTS[::-1])))
ok(code == 0 and "NOT THE FROZEN RULE" not in out and "--book cand-nolp:RIFFLE_CANDIDATE=s0seed4.h32.bin" in out
   and "--opponents dev-medley dev-toss dev-click dev-sizes 5 4" in out)
ok(run("shortlist", str(work / "short.json"))[0] == 2 and run("shortlist", str(work / "nowhere.ndjson"))[0] == 2)

CHOSEN = {label: FULL[label] for label in ("match", "ens-t400", "match-nolp", "cand-nolp", "candp")}
ok(len(CHOSEN) * 6 * 2 * 40 == 2400)
# 160 pooled public matches in stage 2: one more win is 0.625 points. 80 matches an opponent: one loss is 1.25.
D = {"ens-t400": [ups(3)], "match-nolp": [ups(8), downs(9, "dev-click")], "cand-nolp": [ups(2)], "candp": [downs(2)]}
full2 = make("full-2", 2, CHOSEN, D, spec=screen.FROZEN)
code, out, err = run("select", str(full2), "--stage1", str(full1), "--json", str(work / "select.json"))
ok(code == 0 and err == "" and "DECISION: selected for confirmation: ens-t400." in out, (code, err, out[-600:]))
ok("Shortlist: ens-t400, match-nolp, cand-nolp, candp." in out and "40 seeds, 2,400 matches, every one with a row." in out)
ok("(a) usable seeds, at least 36 |" in out and "- match-nolp is not eligible: fails (d)" in out
   and "lowest -11.25 against dev-click: FAILS" in out)
ok("Ranking of eligible policies: 1. ens-t400 (+1.88 points), 2. cand-nolp (+1.25 points), 3. candp (-1.25 points)." in out)
saved = json.loads((work / "select.json").read_text())
ok(saved["frozen_matrix"] is True and "NOT THE FROZEN RULE" not in out)
ok(saved["selected"] == "ens-t400" and saved["excluded"] == {"match-nolp": ["d"]} and saved["table"]["match-nolp"]["gain"] == 5.0
   and saved["table"]["ens-t400"]["gain"] == 1.875 and saved["rule"] == "riffle-dev-select/2")
# Eight losses to one opponent are exactly 10 points at the frozen size and hold.
at = make("full-2-at", 2, CHOSEN, dict(D, **{"match-nolp": [ups(8), downs(8, "dev-click")]}), spec=screen.FROZEN)
code, out, err = run("select", str(at), "--stage1", str(full1))
ok(code == 0 and "DECISION: selected for confirmation: match-nolp." in out and "lowest -10.00 against dev-click: holds" in out)
flat = make("full-2-flat", 2, CHOSEN, {"candp": [downs(1)]}, spec=screen.FROZEN)
code, out, err = run("select", str(flat), "--stage1", str(full1))
ok(code == 0 and "DECISION: none selected (no eligible policy has a gain above zero)." in out
   and "no candidate, default retained" in out)
# Refusals leave by exit 3 with nothing on standard output.
other = make("full-2-other", 2, dict(CHOSEN, ens=FULL["ens"]), D, spec=screen.FROZEN)
code, out, err = run("select", str(other), "--stage1", str(full1))
ok(code == 3 and out == "" and err.startswith("REFUSED: ") and "not shortlisted ens" in err)
code, out, err = run("select", str(full1), "--stage1", str(full2))                 # the two logs the wrong way round
ok(code == 3 and out == "" and "stage 1 is not the frozen matrix" in err)
code, out, err = run("select", str(full1), "--stage1", str(full2), "--other-matrix")
ok(code == 3 and out == "" and "stage 1: the log's seeds are not development seeds 0..19" in err)
# A stage 1 that is not the frozen matrix stops the selection too, whatever stage 2 holds.
thirteen = {k: v for k, v in FULL.items() if k != "candp-t150"}
path = make("m-select", 1, thirteen, C, spec=screen.FROZEN)
code, out, err = run("select", str(full2), "--stage1", str(path))
ok(code == 3 and out == "" and "frozen policies that are absent: candp-t150" in err)
code, out, err = run("select", str(full2), "--stage1", str(path), "--other-matrix")
ok(code == 0 and screen.OTHER_MATRIX in out and "DECISION: selected for confirmation: ens-t400." in out)
ok(run("select", str(full2))[0] == 2 and run("select", str(full2), "--stage1", str(work / "select.json"))[0] == 2)
# The summary still runs on such a log, applies rule 1 for reference, and says which rule is in force.
ok(screen.RULE == "riffle-dev-select/1" and "riffle-dev-select/2" in screen.IN_FORCE and "reference only" in screen.IN_FORCE)

shutil.rmtree(work)
print(f"two-stage development selection: {CHECKS[0]} checks pass on made-up logs")
