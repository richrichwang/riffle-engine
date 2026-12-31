"""Paired duplicate-deal analysis of two policies, with the promotion checks.

Reads match logs written by match.py: one JSON object per line and one line per
1,000-hand match. The independent unit is the deal seed. Every match in a seed
shares its deals, so each seed gives one candidate-minus-incumbent difference,
averaged over the opponents and both starting seats.

Two metrics are reported, pooled and for each opponent alone.

- Match score: win 1, draw 0.5, loss 0. A match with zero chips is a draw.
- Chip rate in bb/100: 20 chips per match are 1 bb/100 (two chips per big blind).

Each difference comes with a whole-seed bootstrap interval: 20,000 draws from a
recorded random.Random seed, two-sided 95% percentile endpoints. The endpoints are
kept as exact fractions and every threshold is compared before any rounding. A
sign-flip test over seeds is secondary: exact up to 20 seeds, Monte Carlo above.

Registration. A log is exploratory unless a plan is supplied with --plan and the
SHA-256 of the plan file with --plan-sha256. The plan names the candidate, the
incumbent, the opponents, the deal seeds and the bootstrap seed and draws. Write
it and record its hash before any confirmation match is played (--new-plan).
Rows of the two policies outside the plan, and anything the plan lists that the
log lacks, are reported as integrity issues. They are never dropped quietly.

Integrity. Candidate and incumbent must share the deal digest for every seed,
opponent and seat. One seed must have one digest and one digest one seed. Repeated
matches, missing matches or seeds, malformed rows and deals already present in a
--prior log are listed. Seeds touched by an issue are left out of the statistics
and no log with an issue can pass.

Failures. A match that did not finish cleanly stays in the log with its usual
fields and
    "failure": {"by": "riffle" | "opponent" | "harness",
                "kind": "timeout" | "illegal_action" | "crash" | "hidden_state"
                        | "harness_error" | "policy_inactive"}
(or a list of them). A Riffle failure scores that match as a loss for the policy
that failed, whatever the chips say. "chips" holds the engine's result, or null
when there is none. A charged time of 60 seconds or more counts as a timeout,
the limit report.py already applies. A candidate failure fails the reliability
check. A failure row of any other party (incumbent, opponent, harness) leaves
the comparison unclean, and an unclean log never passes.

Runner logs. confirm.py writes a header row, session rows and attempt rows next
to the match rows. They carry a "type" other than "match" and are not matches.
A plan with schema riffle-confirm-plan/1 also freezes the policies' books, the
code revision, the harness pins and the thresholds. Only such a plan, on a log
whose header and sessions agree with it, can return a pass: see provenance().

Decision. "promote" on a pass. "incomplete" when planned matches are absent or
unusable or the log is not the runner's. "not promoted" otherwise.

Exit status is 0 when the analysis ran clean, 1 when any integrity issue was
found and 2 for a bad command line or plan.
"""

import argparse
from array import array
from collections import Counter, defaultdict
from fractions import Fraction
from functools import lru_cache
import hashlib
import json
from math import comb, exp, floor, fsum, lgamma, pi, sqrt
from operator import getitem
from pathlib import Path
import random
import statistics as stats
import sys

from report import confidence
import seeds as seeds_module

HANDS = 1000        # per match
PER_MATCH = 20      # chips per match -> bb/100: two chips per big blind, 1000 hands
CLOCK = 60.0        # seconds of game clock per match, as report.py enforces
DRAWS = 20000       # bootstrap draws
SEED = 17           # default bootstrap and Monte Carlo seed, the one report.py uses
TAIL = Fraction(1, 40)   # 2.5% in each tail: two-sided 95%
EXACT_LIMIT = 20    # seeds up to which the sign-flip test is enumerated exactly
FLIP_DRAWS = 20000  # Monte Carlo sign assignments above that
GAIN = 5            # match-score gain needed, percentage points
CHIP_MARGIN = -3    # chip-rate lower bound must exceed this, bb/100
OPPONENT_DROP = 5   # largest tolerated fall against one opponent, percentage points
SCHEMA = "riffle-paired-plan/1"
CONFIRM_SCHEMA = "riffle-confirm-plan/1"    # written by confirm.py: also freezes what the runner checks
LOG_SCHEMA = "riffle-confirm-log/1"         # header row of a confirm.py log
SECTION_6 = dict(seeds=160, opponents=["4", "5"], incumbent="match", bootstrap_draws=DRAWS)
BY = ("riffle", "opponent", "harness")
KINDS = ("timeout", "illegal_action", "crash", "hidden_state", "harness_error", "policy_inactive")
CONTROL = ("header", "session", "attempt", "abandoned", "session_end")   # runner rows that are not matches
PLAN_KEYS = {"schema", "name", "candidate", "incumbent", "opponents", "seeds",
             "bootstrap_seed", "bootstrap_draws"}
PLAN_OPTIONAL = {"frozen", "note"}
CONFIRM_KEYS = {"stage", "policies", "hands", "generator", "harness", "code", "thresholds"}
# The promotion thresholds a confirmation plan must state, word for word. They are fixed.
THRESHOLDS = dict(score_gain_points=GAIN, score_lower_bound_above=0, chip_lower_bound_above_bb100=CHIP_MARGIN,
                  chip_superiority_lower_bound_above_bb100=0, opponent_drop_points=OPPONENT_DROP,
                  candidate_failures=0, other_failure_rows=0)


@lru_cache(maxsize=None)
def t_quantile(df, p=0.975):
    """Student t quantile by Simpson integration of the density and bisection."""
    scale = exp(lgamma((df + 1) / 2) - lgamma(df / 2)) / sqrt(df * pi)

    def cdf(x, n=4000):
        h = x / n
        f = [(1 + (i * h) ** 2 / df) ** (-(df + 1) / 2) for i in range(n + 1)]
        return 0.5 + scale * h / 3 * (f[0] + f[-1] + 4 * sum(f[1:-1:2]) + 2 * sum(f[2:-1:2]))

    low, high = 0.0, 1000.0
    for _ in range(60):
        mid = (low + high) / 2
        low, high = (mid, high) if cdf(mid) < p else (low, mid)
    return (low + high) / 2


@lru_cache(maxsize=2)
def resamples(n, draws, seed):
    """Seed indices for every bootstrap draw: floor(random() * n), n times per draw."""
    if not 0 < n < 65536:
        raise ValueError("need between 1 and 65,535 seeds")
    rng = random.Random(seed)
    return [array("H", [floor(rng.random() * n) for _ in range(n)]) for _ in range(draws)]


def percentile(ordered, p):
    """Quantile p of sorted values, interpolating linearly between order statistics.

    The position is p * (len - 1), which is numpy.percentile's default and
    statistics.quantiles(method="inclusive"). With integer values and a Fraction p
    the result is an exact Fraction.
    """
    position = Fraction(p) * (len(ordered) - 1)
    k = position.numerator // position.denominator
    if k + 1 >= len(ordered):
        return ordered[-1] + Fraction(0)
    return ordered[k] + (position - k) * (ordered[k + 1] - ordered[k])


def bootstrap(values, draws=DRAWS, seed=SEED):
    """Two-sided 95% percentile interval for the mean of whole-seed values, unrounded."""
    n = len(values)
    total = sum if all(type(v) is int for v in values) else fsum
    pick = values.__getitem__
    sums = sorted(total(map(pick, draw)) for draw in resamples(n, draws, seed))
    return percentile(sums, TAIL) / n, percentile(sums, 1 - TAIL) / n


def sign_flip(deltas, draws=FLIP_DRAWS, seed=SEED):
    """Two-sided p for a zero mean when every paired difference may flip sign.

    Returns (p, method). Up to EXACT_LIMIT differences every assignment is counted.
    Above it, `draws` random assignments from random.Random(seed) are counted and
    p = (hits + 1) / (draws + 1), which includes the observed assignment.
    """
    n = len(deltas)
    observed = abs(sum(deltas)) - 1e-9
    if n <= EXACT_LIMIT:
        counts = {0: 1}
        for d in deltas:
            wider = defaultdict(int)
            for total, count in counts.items():
                wider[total + d] += count
                wider[total - d] += count
            counts = wider
        hits = sum(count for total, count in counts.items() if abs(total) >= observed)
        return hits / 2 ** n, "exact"
    rng = random.Random(seed)
    tables = []
    for start in range(0, n, 8):   # one random byte signs eight differences: bit j set keeps d[j]
        part = deltas[start:start + 8]
        tables.append([sum(d if mask >> j & 1 else -d for j, d in enumerate(part)) for mask in range(256)])
    size, hits = len(tables), 0
    for _ in range(draws):
        signs = rng.getrandbits(8 * size).to_bytes(size, "little")
        hits += abs(sum(map(getitem, tables, signs))) >= observed
    return (hits + 1) / (draws + 1), f"Monte Carlo, {draws:,} draws, seed {seed}"


def sign_flip_p(deltas, draws=FLIP_DRAWS, seed=SEED):
    return sign_flip(deltas, draws, seed)[0]


def sign_p(plus, minus):
    """Exact two-sided binomial sign test. Ties are dropped."""
    n = plus + minus
    return min(1.0, 2 * sum(comb(n, k) for k in range(min(plus, minus) + 1)) / 2 ** n) if n else 1.0


def paired(candidate, baseline, unit=1, draws=DRAWS, seed=SEED, legacy=False):
    """Statistics for candidate minus baseline. Both lists follow the same seed order.

    The lists hold one total per seed in raw units (chips, or twice the match score)
    and `unit` raw units make one reported unit. `mean_exact`, `low` and `high` are
    exact when the totals are integers.
    """
    n = len(candidate)
    if n != len(baseline) or n < 2:
        raise ValueError("need the same two or more seeds for both policies")
    raw = [c - b for c, b in zip(candidate, baseline)]
    ours, theirs = [float(c / unit) for c in candidate], [float(b / unit) for b in baseline]
    delta = [float(d / unit) for d in raw]
    mean, se = stats.mean(delta), stats.stdev(delta) / sqrt(n)
    spread = stats.variance(ours) + stats.variance(theirs)
    half = t_quantile(n - 1) * se
    plus, minus = sum(d > 0 for d in raw), sum(d < 0 for d in raw)
    drop = [(sum(delta) - d) / (n - 1) for d in delta]
    low, high = (x / unit for x in bootstrap(raw, draws, seed))
    covariance = (spread - stats.variance(delta)) / 2
    scale = sqrt(stats.variance(ours) * stats.variance(theirs))
    p, method = sign_flip(raw, seed=seed)
    result = dict(n=n, mean=mean, mean_exact=Fraction(sum(raw)) / n / unit, low=low, high=high,
                  levels=(stats.mean(ours), stats.mean(theirs)), se=se,
                  t=(mean - half, mean + half), unpaired_se=sqrt(spread / n),
                  variance_ratio=spread / stats.variance(delta) if se else float("inf"),
                  correlation=covariance / scale if scale else 0.0,
                  sign_flip_p=p, sign_flip_method=method, signs=(plus, n - plus - minus, minus),
                  sign_p=sign_p(plus, minus), leave_one_out=(min(drop), max(drop)),
                  zero_inside=dict(bootstrap=low <= 0 <= high, t=mean - half <= 0 <= mean + half))
    if legacy:  # report.py's own figure: Random(17), 10,000 draws, rounded text
        result["bootstrap"] = confidence([c - b for c, b in zip(ours, theirs)])
    return result


def failures_of(row):
    """(by, kind) for every failure a row records. ValueError if the field is unreadable."""
    field = row.get("failure")
    items = [] if field is None else [field] if isinstance(field, dict) else field
    if not isinstance(items, list):
        raise ValueError("unreadable failure record")
    found = []
    for item in items:
        if not isinstance(item, dict) or item.get("by") not in BY or item.get("kind") not in KINDS:
            raise ValueError("unreadable failure record")
        found.append((item["by"], item["kind"]))
    seconds = row.get("seconds")
    if isinstance(seconds, list) and len(seconds) == 2:
        for by, used in zip(("riffle", "opponent"), seconds):
            if isinstance(used, (int, float)) and used >= CLOCK and (by, "timeout") not in found:
                found.append((by, "timeout"))
    return found


def number(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def parse(row):
    """Normalise one match row. Returns (match, faults); a row with faults is not analysed."""
    faults = []
    opponent, seed, seat = row.get("opponent"), row.get("seed"), row.get("seat")
    if type(opponent) is int:
        opponent = str(opponent)
    if type(opponent) is not str or not opponent:
        faults.append("opponent is not a name")
    if type(seed) is not int:
        faults.append("seed is not an integer")
    if type(seat) is not int or seat not in (0, 1):
        faults.append("seat is not 0 or 1")
    try:
        failures = failures_of(row)
    except ValueError as error:
        failures = []
        faults.append(str(error))
    ours = any(by == "riffle" for by, _ in failures)
    hands = row.get("hands")
    if type(hands) is not int or not (hands == HANDS or failures and 0 <= hands <= HANDS):
        faults.append(f"hands is not {HANDS}")
    deals = row.get("deals")
    if type(deals) is not str or not deals:
        faults.append("no deal digest")
    chips = row.get("chips")
    if type(chips) is not int and not (chips is None and ours):
        faults.append("no chip result")
    seconds = row.get("seconds")
    if seconds is not None and not (isinstance(seconds, list) and len(seconds) == 2
                                    and all(number(x) and x >= 0 for x in seconds)):
        faults.append("seconds is not two non-negative numbers")
        seconds = None
    metrics = row.get("metrics")
    if metrics is not None and not isinstance(metrics, dict):
        faults.append("metrics is not an object")
        metrics = None
    peak = (metrics or {}).get("peak_kib")
    fallback = (metrics or {}).get("fallback")
    if peak is not None and not number(peak):
        faults.append("peak_kib is not a number")
    if type(fallback) is int:
        fallback = {"total": fallback}
    if fallback is not None and not (isinstance(fallback, dict)
                                     and all(type(v) is int for v in fallback.values())):
        faults.append("fallback is not a count or an object of counts")
    wall = row.get("wall")
    if wall is not None and not (number(wall) and wall >= 0):
        faults.append("wall is not a non-negative number")
        wall = None
    score = 0 if ours or type(chips) is not int else 2 if chips > 0 else 1 if chips == 0 else 0
    return dict(opponent=opponent, seed=seed, seat=seat, chips=chips, score=score, deals=deals,
                failures=failures, seconds=seconds, peak=peak, fallback=fallback, wall=wall), faults


def audit(rows, candidate, baseline, opponents=None, seeds=None, prior=()):
    """Index the two policies' matches and list every integrity issue.

    `rows` holds dicts, or (origin, dict) pairs where a line that is not a JSON
    object has None for the dict. `opponents` and `seeds` are the registered design,
    or None to take whatever the log holds. `prior` holds rows of earlier logs whose
    seeds and deals must not recur.
    """
    if candidate == baseline or {candidate, baseline} & {"opponent", "harness"}:
        raise ValueError("need two different policies, neither named opponent or harness")
    issues, broken, matches, taken = [], set(), {}, set()
    by_seed, by_digest = defaultdict(set), defaultdict(set)
    failures = {candidate: [], baseline: [], "opponent": [], "harness": []}
    ignored = control = 0

    def issue(kind, detail, *bad):
        issues.append(dict(kind=kind, detail=detail))
        broken.update(bad)

    for position, item in enumerate(rows, 1):
        origin, row = item if isinstance(item, tuple) else (f"row {position}", item)
        if not isinstance(row, dict):
            issue("malformed line", f"{origin}: not a JSON object")
            continue
        if row.get("type") in CONTROL:      # a runner's header, session or attempt row: see provenance()
            control += 1
            continue
        if type(row.get("seed")) is int and type(row.get("deals")) is str and row["deals"]:
            by_seed[row["seed"]].add(row["deals"])
            by_digest[row["deals"]].add(row["seed"])
        mode = row.get("mode")
        if type(mode) is not str:
            issue("malformed row", f"{origin}: no policy name")
            continue
        if mode not in (candidate, baseline):
            ignored += 1
            continue
        match, faults = parse(row)
        where = f"{mode} vs {match['opponent']}, seed {match['seed']}, seat {match['seat']}"
        for by, kind in match["failures"]:   # counted even when the row is otherwise unusable
            failures[mode if by == "riffle" else by].append((kind, where))
        seed = [match["seed"]] if type(match["seed"]) is int else []
        key = (mode, match["opponent"], match["seed"], match["seat"])
        if faults:
            issue("malformed row", f"{origin}: {where}: {'; '.join(faults)}", *seed)
        elif key in taken:
            issue("duplicate match", f"{origin}: {where} appears more than once", *seed)
        else:
            matches[key] = match
        if not [f for f in faults if f.startswith(("opponent", "seed", "seat"))]:
            taken.add(key)

    held = sorted({k[2] for k in taken}), sorted({k[1] for k in taken})
    if seeds is None:
        seeds = held[0]
    else:
        planned = set(seeds)
        extra = [s for s in held[0] if s not in planned]
        if extra:
            issue("unregistered seed", f"the log holds seeds outside the plan: {listing(extra)}")
    if opponents is None:
        opponents = held[1]
    else:
        extra = [o for o in held[1] if o not in opponents]
        if extra:
            issue("unregistered opponent", f"the log holds opponents outside the plan: {listing(extra)}")
    cells = [(o, t) for o in opponents for t in (0, 1)]
    for seed in seeds:
        absent = [(m, o, t) for m in (candidate, baseline) for o, t in cells if (m, o, seed, t) not in taken]
        if len(absent) == 2 * len(cells):
            issue("missing seed", f"seed {seed} has no match for either policy", seed)
        elif absent:
            text = ", ".join(f"{m} vs {o} seat {t}" for m, o, t in absent)
            issue("missing match", f"seed {seed} lacks {text}", seed)
        for o, t in cells:
            ours, theirs = matches.get((candidate, o, seed, t)), matches.get((baseline, o, seed, t))
            if ours and theirs and ours["deals"] != theirs["deals"]:
                issue("deal mismatch", f"seed {seed} vs {o} seat {t}: {candidate} and {baseline} "
                      "played different deals", seed)
        if len(by_seed.get(seed, ())) > 1:
            issue("deal mismatch", f"seed {seed} carries {len(by_seed[seed])} different deal digests", seed)
    wanted = set(seeds)
    for digest, sharing in sorted(by_digest.items(), key=lambda kv: sorted(kv[1])):
        if len(sharing) > 1 and sharing & wanted:
            issue("duplicated deals", f"seeds {listing(sorted(sharing))} share deal digest {digest[:12]}",
                  *(sharing & wanted))
    old_seeds, old_deals = set(), set()
    for row in prior:
        if isinstance(row, dict):
            old_seeds.add(row.get("seed"))
            old_deals.add(row.get("deals"))
    reused = [s for s in seeds if s in old_seeds or by_seed.get(s, set()) & old_deals]
    if reused:
        issue("reused deals", f"seeds or deals already in a prior log: {listing(reused)}", *reused)
    return dict(matches=matches, opponents=list(opponents), seeds=list(seeds), issues=issues,
                clean=[s for s in seeds if s not in broken], failures=failures, ignored=ignored,
                control=control)


def listing(items, limit=12):
    text = ", ".join(map(str, items[:limit]))
    return text + (f" and {len(items) - limit} more" if len(items) > limit else "")


def compare(matches, candidate, baseline, opponents, seeds, draws=DRAWS, seed=SEED, legacy=True):
    """Pair two policies over whole seeds, pooling the given opponents and both seats.

    `legacy` adds report.py's own bootstrap text to the chip rate, for archived panels.
    """
    cells = [(s, o, t) for s in seeds for o in opponents for t in (0, 1)]
    if any((mode, o, s, t) not in matches for mode in (candidate, baseline) for s, o, t in cells):
        raise ValueError(f"{candidate} and {baseline} must share every seed, opponent and seat")
    per_seed = 2 * len(opponents)

    def totals(mode, field):
        return [sum(matches[mode, o, s, t][field] for o in opponents for t in (0, 1)) for s in seeds]

    def tally(mode):
        scores = [matches[mode, o, s, t]["score"] for s, o, t in cells]
        return scores.count(2), scores.count(1), scores.count(0)

    # Two score units are one match, so 2 * per_seed / 100 units are one percentage point.
    score = paired(totals(candidate, "score"), totals(baseline, "score"),
                   Fraction(2 * per_seed, 100), draws, seed)
    ours = [matches[candidate, o, s, t]["score"] for s, o, t in cells]
    theirs = [matches[baseline, o, s, t]["score"] for s, o, t in cells]
    better = sum(a > b for a, b in zip(ours, theirs)), sum(a < b for a, b in zip(ours, theirs))
    result = dict(n=len(seeds), matches=len(cells), score=score, record=(tally(candidate), tally(baseline)),
                  better=better, match_sign_p=sign_p(*better))
    blank = sum(matches[mode, o, s, t]["chips"] is None for mode in (candidate, baseline) for s, o, t in cells)
    if blank:
        result.update(chips=None, chips_missing=blank)
    else:
        result["chips"] = paired(totals(candidate, "chips"), totals(baseline, "chips"),
                                 PER_MATCH * per_seed, draws, seed, legacy)
        by_match = [(matches[candidate, o, s, t]["chips"] - matches[baseline, o, s, t]["chips"]) / PER_MATCH
                    for s, o, t in cells]
        result["match_se"] = stats.stdev(by_match) / sqrt(len(by_match))
    return result


def resources(rows):
    """Charged time, peak memory and fallback counts over the matches that carry them."""
    clock = [m["seconds"][0] for m in rows if m["seconds"]]
    peak = [m["peak"] for m in rows if m["peak"] is not None]
    wall = [m["wall"] for m in rows if m.get("wall") is not None]
    fallback = Counter()
    for m in rows:
        fallback.update(m["fallback"] or {})
    return dict(matches=len(rows), timed=len(clock), seconds=sum(clock), slowest=max(clock, default=None),
                opponent_slowest=max((m["seconds"][1] for m in rows if m["seconds"]), default=None),
                measured=len(peak), peak_kib=max(peak, default=None),
                median_peak_kib=stats.median(peak) if peak else None,
                counted=sum(m["fallback"] is not None for m in rows), fallback=dict(sorted(fallback.items())),
                walled=len(wall), wall=sum(wall), longest_wall=max(wall, default=None))


def judge(gain, gain_low, gain_high, chip_low, chip_high, opponents, failures,
          registration=None, issues=0, others=0, runner=None):
    """The promotion checks. Every comparison uses the unrounded values.

    gain, gain_low, gain_high: match-score gain and its 95% interval, percentage points.
    chip_low, chip_high: 95% interval of the chip-rate difference, bb/100.
    opponents: observed match-score change against each opponent, percentage points.
    failures: the candidate's timeouts, illegal actions, crashes and hidden-state violations.
    registration: None for a registered log on the planned design, else why it is not.
    issues: integrity issues found in the log.
    others: failure rows that are not the candidate's (incumbent, opponent, harness).
    runner: None when the plan does not bind a runner log, else the list of ways the
        log departs from what the plan froze (empty when it agrees).
    A statistic that could not be computed is None. Returns the checks, the verdict
    (pass, fail or inconclusive), the decision (promote, not promoted or incomplete)
    and the separate chip-superiority flag, which is set whenever the chip-rate lower
    bound is above zero and supports a claim only on a pass.
    """
    checks = []

    def check(name, status, reason):
        checks.append(dict(name=name, status=status, reason=reason))

    if registration is None:
        check("registration", "pass", "registered before play on the planned design")
    else:
        check("registration", "inconclusive", registration)
    if issues:
        check("integrity", "inconclusive", f"{issues} integrity issue{'s' * (issues != 1)}; "
              "the statistics leave out the affected seeds")
    else:
        check("integrity", "pass", "every planned match is present once on matched deals")
    if gain is None:
        check("match score", "inconclusive", "not computable from this log")
    else:
        text = f"gain {show(gain)} points, 95% interval [{show(gain_low)}, {show(gain_high)}]"
        if gain >= GAIN and gain_low > 0:
            check("match score", "pass", f"{text}: at least +{GAIN} and the lower bound is above zero")
        elif gain_low <= 0 <= gain_high:
            check("match score", "inconclusive", f"{text}: the interval includes zero")
        elif gain_high < 0:
            check("match score", "fail", f"{text}: the interval lies below zero")
        else:
            check("match score", "fail", f"{text}: above zero but under +{GAIN}")
    superior = chip_low is not None and chip_low > 0
    if chip_low is None:
        check("chip rate", "inconclusive", "not computable: a failed match has no chip result")
    else:
        text = f"95% interval [{show(chip_low)}, {show(chip_high)}] bb/100"
        if chip_low > CHIP_MARGIN:
            check("chip rate", "pass", f"{text}: the lower bound is above {CHIP_MARGIN}"
                  + ("; chip superiority also holds, the bound is above zero" if superior
                     else "; no chip-superiority claim, the bound is not above zero"))
        elif chip_high < CHIP_MARGIN:
            check("chip rate", "fail", f"{text}: the whole interval is below {CHIP_MARGIN}")
        else:
            check("chip rate", "inconclusive", f"{text}: the lower bound is not above {CHIP_MARGIN}")
    if opponents is None:
        check("each opponent", "inconclusive", "not computable from this log")
    else:
        text = ", ".join(f"{name} {show(change)}" for name, change in opponents.items())
        worst = [name for name, change in opponents.items() if change < -OPPONENT_DROP]
        if worst:
            check("each opponent", "fail", f"observed change in points: {text}; fell by more than "
                  f"{OPPONENT_DROP} against {' and '.join(worst)}")
        else:
            check("each opponent", "pass", f"observed change in points: {text}; none fell by more than "
                  f"{OPPONENT_DROP}")
    if failures:
        check("reliability", "fail", f"the candidate has {failures} recorded failure{'s' * (failures != 1)}")
    else:
        check("reliability", "pass", "no candidate timeout, illegal action, crash or hidden-state "
              "violation is recorded")
    if others:
        check("clean run", "inconclusive", f"{others} failure row{'s' * (others != 1)} of the incumbent, an "
              "opponent or the harness; those matches were not clean contests")
    else:
        check("clean run", "pass", "no failure row of the incumbent, an opponent or the harness")
    if runner:
        check("runner log", "inconclusive", f"{len(runner)} departure{'s' * (len(runner) != 1)} from what the "
              "plan froze: " + "; ".join(runner[:6]) + (f"; and {len(runner) - 6} more" if len(runner) > 6 else ""))
    elif runner is not None:
        check("runner log", "pass", "the header, every session and every match row agree with the plan")
    states = {c["name"]: c["status"] for c in checks}
    verdict = ("fail" if "fail" in states.values() else
               "inconclusive" if "inconclusive" in states.values() else "pass")
    # Incomplete: the planned matches are not all present and usable, or the log is not the
    # runner's own. Anything else that is not a pass is a decision not to promote.
    unfinished = issues or runner or gain is None or opponents is None
    decision = "promote" if verdict == "pass" else "incomplete" if unfinished else "not promoted"
    return dict(verdict=verdict, decision=decision, checks=checks, chip_superiority=superior)


def show(x, digits=2):
    """Display rounding. Only ever applied after the comparisons."""
    return f"{float(x):+.{digits}f}"


def small(p):
    """A p-value for display: three decimals, or one significant figure when that would read 0.000."""
    return f"{p:.3f}" if p >= 0.0005 else f"{p:.0e}"


def analyse(rows, candidate, baseline, plan=None, prior=(), draws=DRAWS, seed=SEED):
    """Audit a log and compute one paired block. A plan from load_plan registers it."""
    if plan:
        draws, seed = plan["bootstrap_draws"], plan["bootstrap_seed"]
        if (candidate, baseline) != (plan["candidate"], plan["incumbent"]):
            raise ValueError("the plan registers a different pair of policies")
    rows = list(rows)
    book = audit(rows, candidate, baseline, plan and plan["opponents"], plan and plan["seeds"], prior)
    matches, opponents, clean = book["matches"], book["opponents"], book["clean"]
    groups = {}
    if len(clean) >= 2 and opponents:
        names = ([("+".join(opponents), opponents)] if len(opponents) > 1 else []) + [(o, [o]) for o in opponents]
        groups = {name: compare(matches, candidate, baseline, group, clean, draws, seed, legacy=plan is None)
                  for name, group in names}
    if plan is None:
        registration = "unregistered log: exploratory, it cannot support promotion"
    else:
        departures = conformance(plan)
        registration = ("registered, but the plan departs from the confirmation design: "
                        + "; ".join(departures)) if departures else None
    pooled = next(iter(groups.values()), None)
    chips = pooled and pooled["chips"]
    runner = provenance(rows, plan) if plan and plan["schema"] == CONFIRM_SCHEMA else None
    others = sum(len(found) for who, found in book["failures"].items() if who != candidate)
    verdict = judge(pooled and pooled["score"]["mean_exact"], pooled and pooled["score"]["low"],
                    pooled and pooled["score"]["high"], chips and chips["low"], chips and chips["high"],
                    {o: groups[o]["score"]["mean_exact"] for o in opponents} if groups else None,
                    len(book["failures"][candidate]), registration, len(book["issues"]), others,
                    runner and runner["problems"])
    used = {mode: [m for k, m in matches.items() if k[0] == mode] for mode in (candidate, baseline)}
    return dict(candidate=candidate, baseline=baseline, registered=plan is not None,
                plan=plan and dict(name=plan["name"], sha256=plan["sha256"], frozen=plan.get("frozen")),
                bootstrap=dict(draws=draws, seed=seed, generator="random.Random",
                               index="floor(random() * seeds)", interval="two-sided 95% percentile",
                               quantile="linear interpolation at (draws - 1) * p"),
                seeds=book["seeds"], clean=clean, opponents=opponents, issues=book["issues"],
                ignored=book["ignored"], groups=groups, failures=book["failures"],
                resources={mode: resources(used[mode]) for mode in used}, verdict=verdict,
                control=book["control"], runner=runner)


def render(result):
    """One paired block as Markdown. Rounds for display only."""
    c, b, groups = result["candidate"], result["baseline"], result["groups"]
    seeds, clean, opponents = result["seeds"], result["clean"], result["opponents"]
    boot = result["bootstrap"]
    if result["registered"]:
        status = f"CONFIRMATORY, plan \"{result['plan']['name']}\" sha256 {result['plan']['sha256']}"
    else:
        status = "EXPLORATORY, unregistered log"
    planned = len(seeds) * len(opponents) * 4
    out = [f"\n## {c} minus {b}, paired on identical deals ({status})\n",
           f"Design: {len(seeds)} deal seeds x {len(opponents)} opponents ({', '.join(opponents)}) x 2 seats "
           f"x 2 policies = {planned:,} matches, {planned * HANDS:,} hands. "
           f"{len(clean)} of {len(seeds)} seeds are complete on matched deals. "
           f"{result['ignored']} rows of other policies were not read.",
           f"Bootstrap: whole deal seeds, {boot['draws']:,} draws, random.Random({boot['seed']}), "
           "two-sided 95% percentile interval, compared before rounding."]
    if result["registered"] and result["plan"]["frozen"]:
        out.append("Frozen with the plan, not checked here: "
                   + ", ".join(f"{k} {v}" for k, v in result["plan"]["frozen"].items()) + ".")
    if result["issues"]:
        out.append(f"\nIntegrity: {len(result['issues'])} issue(s). Affected seeds are left out below.\n")
        out += [f"- {i['kind']}: {i['detail']}" for i in result["issues"]]
    else:
        out.append("Integrity: no issues. Every match is present once and the two policies share "
                   "every deal digest.")
    if groups:
        out += ["\nMatch score (win 1, draw 0.5, loss 0), in percent and percentage points\n",
                f"| Opponents | Seeds | Matches | {c} W/D/L | {b} W/D/L | {c} | {b} | Gain [95% bootstrap] | "
                f"Sign-flip p | Seeds +/0/- | Sign p | Matches {c} better/{b} better | Match sign p |",
                "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
        for name, r in groups.items():
            s = r["score"]
            ours, theirs = ("/".join(map(str, x)) for x in r["record"])
            out.append(f"| {name} | {r['n']} | {r['matches']} | {ours} | {theirs} | {s['levels'][0]:.1f} | "
                       f"{s['levels'][1]:.1f} | {show(s['mean'], 1)} [{show(s['low'], 1)}, {show(s['high'], 1)}] | "
                       f"{small(s['sign_flip_p'])} | {'/'.join(map(str, s['signs']))} | {small(s['sign_p'])} | "
                       f"{r['better'][0]}/{r['better'][1]} | {small(r['match_sign_p'])} |")
        old = "" if result["registered"] else "report.py bootstrap | "   # one interval only when registered
        out += ["\nChip rate, bb/100\n",
                f"| Opponents | Seeds | {c} | {b} | Difference [95% bootstrap] | {old}"
                "95% t interval | Paired SE | Unpaired SE | Variance ratio | r | Sign-flip p | Seeds +/0/- | "
                "Sign p | Leave-one-seed-out | Per-match SE |",
                "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|" + "---:|" * bool(old)]
        for name, r in groups.items():
            s = r["chips"]
            if s is None:
                out.append(f"| {name} | {r['n']} | not computable: {r['chips_missing']} failed matches "
                           "have no chip result |" + " |" * (12 + bool(old)))
                continue
            out.append(f"| {name} | {r['n']} | {show(s['levels'][0], 1)} | {show(s['levels'][1], 1)} | "
                       f"{show(s['mean'], 1)} [{show(s['low'], 1)}, {show(s['high'], 1)}] | "
                       f"{s['bootstrap'] + ' | ' if old else ''}[{s['t'][0]:+.1f}, {s['t'][1]:+.1f}] | "
                       f"{s['se']:.2f} | {s['unpaired_se']:.2f} | "
                       f"{s['variance_ratio']:.2f} | {s['correlation']:+.2f} | {small(s['sign_flip_p'])} | "
                       f"{'/'.join(map(str, s['signs']))} | {small(s['sign_p'])} | "
                       f"[{s['leave_one_out'][0]:+.1f}, {s['leave_one_out'][1]:+.1f}] | {r['match_se']:.2f} |")
        out.append("\nUnrounded differences and interval endpoints\n")
        for name, r in groups.items():
            for label, s in (("match score, points", r["score"]), ("chip rate, bb/100", r["chips"])):
                if s:
                    out.append(f"- {name}, {label}: {float(s['mean_exact'])!r} "
                               f"[{float(s['low'])!r}, {float(s['high'])!r}]")
    else:
        out.append("\nFewer than two complete seeds: no statistics.")
    out += ["\nRiffle's charged time, peak memory and fallbacks, over the matches that carry them\n",
            "| Policy | Matches | Timed | Seconds total | Mean | Slowest | Opponent slowest | Measured | "
            "Peak MiB | Median peak MiB | Counted | Fallbacks |",
            "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|"]
    for mode, r in result["resources"].items():
        time = (f"{r['seconds']:.1f} | {r['seconds'] / r['timed']:.2f} | {r['slowest']:.2f} | "
                f"{r['opponent_slowest']:.2f}") if r["timed"] else "n/a | n/a | n/a | n/a"
        memory = (f"{r['peak_kib'] / 1024:.1f} | {r['median_peak_kib'] / 1024:.1f}" if r["measured"]
                  else "n/a | n/a")
        fallback = ", ".join(f"{k} {v:,}" for k, v in r["fallback"].items()) if r["counted"] else "n/a"
        out.append(f"| {mode} | {r['matches']} | {r['timed']} | {time} | {r['measured']} | {memory} | "
                   f"{r['counted']} | {fallback or 'none'} |")
    walls = [(mode, r) for mode, r in result["resources"].items() if r["walled"]]
    if walls:
        out.append("\nElapsed wall time per match process, as the runner measured it: " + "; ".join(
            f"{mode} {r['wall'] / 3600:.2f} h over {r['walled']} matches, mean {r['wall'] / r['walled']:.1f} s, "
            f"longest {r['longest_wall']:.1f} s" for mode, r in walls) + ".")
    runner = result.get("runner")
    if runner:
        out.append("\nRunner log\n")
        out += [f"- {line}" for line in runner["notes"]]
        out += [f"- DEPARTURE: {line}" for line in runner["problems"]]
    out.append("\nRecorded failures\n")
    quiet = True
    for who, found in result["failures"].items():
        counts = Counter(kind for kind, _ in found)
        text = ", ".join(f"{counts[k]} {k}" for k in KINDS if counts[k]) or "none"
        out.append(f"- {who}: {text}")
        out += [f"  - {kind}: {where}" for kind, where in found[:20]]
        quiet = quiet and not found
    if quiet and not result["registered"]:
        out.append("- Older harnesses stopped on a timeout or an illegal action instead of logging it, "
                   "so an archived log cannot show one.")
    if result["failures"][b]:
        out.append(f"- {b} failures are scored as losses, which favours {c}. Read the gain with that in mind.")
    v = result["verdict"]
    out.append("\nPromotion checks\n")
    out += [f"- {x['name']}: {x['status'].upper()}. {x['reason'][0].upper()}{x['reason'][1:]}."
            for x in v["checks"]]
    if result["registered"]:
        out.append(f"\nVerdict: {v['verdict']}. " + (
            f"Promote {c}." + (" Chip superiority is also supported." if v["chip_superiority"] else
                               " No chip-superiority claim.") if v["verdict"] == "pass" else f"Retain {b}."))
        out.append(f"Decision: {v['decision']}.")
    else:
        out.append(f"\nVerdict: {v['verdict']} (exploratory reading, not a promotion decision). Retain {b}.")
    return "\n".join(out)


def block(rows, candidate, baseline, plan=None, prior=(), draws=DRAWS, seed=SEED):
    """Print one paired block and return its results."""
    result = analyse(rows, candidate, baseline, plan, prior, draws, seed)
    print(render(result))
    return result


def strategy_of(policy):
    """The strategy switches a plan's policy entry sets. ValueError when one is malformed.

    lead_protection: RIFFLE_LEAD_PROTECTION, on unless the entry sets it to 0.
    translate_bp: RIFFLE_TRANSLATE_BP, the bounded-translation limit; 0 is the exact fallback.
    The runner gives a bot no RIFFLE_ variable but those of its entry, so an entry
    that names neither freezes both defaults.
    """
    env = policy["env"]
    lead, bound = env.get("RIFFLE_LEAD_PROTECTION", "1"), env.get("RIFFLE_TRANSLATE_BP", "0")
    if lead not in ("0", "1"):
        raise ValueError("RIFFLE_LEAD_PROTECTION must be 0 or 1")
    if not (bound.isascii() and bound.isdigit() and int(bound) <= 5000):
        raise ValueError("RIFFLE_TRANSLATE_BP must be within 0..5000")
    return dict(lead_protection=lead == "1", translate_bp=int(bound))


def played_as(row, policy):
    """Whether a match row's strategy record, written by the bot itself, is what the policy entry sets."""
    wanted, found = strategy_of(policy), row.get("strategy")
    if not isinstance(found, dict) or found.get("lead_protection") is not wanted["lead_protection"]:
        return False
    # A mode without a price table reports no bound. It can only agree with the exact fallback.
    return (found.get("translate_bp") or 0) == wanted["translate_bp"]


def conformance(plan):
    """Ways a registered plan departs from the confirmation design. Empty when it matches."""
    departures = []
    if len(plan["seeds"]) != SECTION_6["seeds"]:
        departures.append(f"{len(plan['seeds'])} seeds, not {SECTION_6['seeds']}")
    if sorted(plan["opponents"]) != SECTION_6["opponents"]:
        departures.append(f"opponents {', '.join(plan['opponents'])}, not 4 and 5")
    if plan["incumbent"] != SECTION_6["incumbent"]:
        departures.append(f"incumbent {plan['incumbent']}, not match")
    if plan["bootstrap_draws"] != SECTION_6["bootstrap_draws"]:
        departures.append(f"{plan['bootstrap_draws']} bootstrap draws, not {DRAWS}")
    if plan["schema"] != CONFIRM_SCHEMA:
        departures.append(f"schema {plan['schema']} freezes nothing a runner checks; a pass needs {CONFIRM_SCHEMA}")
        return departures
    if plan["stage"] != "confirmation":
        departures.append(f"stage {plan['stage']}, not confirmation")
    if plan["hands"] != HANDS:
        departures.append(f"{plan['hands']} hands per match, not {HANDS:,}")
    if plan["thresholds"] != THRESHOLDS:
        departures.append("the thresholds are not the fixed promotion thresholds")
    generator = plan["generator"]
    if generator["method"] != seeds_module.METHOD or plan["seeds"] != seeds_module.take(
            generator["seed"], "confirmation", len(plan["seeds"])):
        departures.append("the seeds are not the confirmation list of the plan's generator seed")
    if not (plan["code"]["revision"] and plan["code"]["tree"]):
        departures.append("no code revision is frozen")
    old = plan["policies"].get(plan["incumbent"])
    if old is None or old["mode"] != SECTION_6["incumbent"] or old["env"] or old["books"]:
        departures.append("the incumbent is not plain match with an empty environment")
    new = plan["policies"].get(plan["candidate"])
    if new is None or "RIFFLE_LEAD_PROTECTION" not in new["env"]:
        departures.append("the candidate's entry does not state RIFFLE_LEAD_PROTECTION")
    return departures


def hexdigest(text):
    return type(text) is str and len(text) == 64 and all(c in "0123456789abcdef" for c in text)


def check_confirm(plan):
    """The extra fields of a confirm.py plan. Raise ValueError unless they are well formed."""
    def fail(text):
        raise ValueError("plan " + text)

    if type(plan["stage"]) is not str or not plan["stage"]:
        fail("stage must be a name")
    if type(plan["hands"]) is not int or not 0 < plan["hands"] <= HANDS:
        fail(f"hands must be an integer from 1 to {HANDS}")
    policies = plan["policies"]
    if not isinstance(policies, dict) or set(policies) != {plan["candidate"], plan["incumbent"]}:
        fail("policies must describe exactly the candidate and the incumbent")
    for label, policy in policies.items():
        if not isinstance(policy, dict) or set(policy) != {"mode", "env", "books"}:
            fail(f"policy {label} needs mode, env and books")
        if type(policy["mode"]) is not str or not policy["mode"]:
            fail(f"policy {label} mode must be a name")
        env, books = policy["env"], policy["books"]
        if not isinstance(env, dict) or any(type(k) is not str or type(v) is not str for k, v in env.items()):
            fail(f"policy {label} env must map names to text")
        if not isinstance(books, dict):
            fail(f"policy {label} books must be an object")
        for variable, book in books.items():
            if (not isinstance(book, dict) or set(book) != {"file", "sha256", "feature_mode"}
                    or type(book["file"]) is not str or not book["file"] or "/" in book["file"]
                    or not hexdigest(book["sha256"]) or type(book["feature_mode"]) is not int):
                fail(f"policy {label} book {variable} needs a bare file name, a SHA-256 and a feature mode")
            if variable in env or variable + "_SHA256" in env:
                fail(f"policy {label} names {variable} both as a book and in env")
        try:
            strategy_of(policy)
        except ValueError as error:
            fail(f"policy {label}: {error}")
    generator = plan["generator"]
    if (not isinstance(generator, dict) or set(generator) != {"method", "seed"}
            or type(generator["method"]) is not str or type(generator["seed"]) is not int):
        fail("generator needs a method and an integer seed")
    harness = plan["harness"]
    if (not isinstance(harness, dict) or set(harness) != {"pins_sha256", "pkrbot"}
            or not hexdigest(harness["pins_sha256"]) or type(harness["pkrbot"]) is not str):
        fail("harness needs pins_sha256 and the pkrbot version")
    code = plan["code"]
    if (not isinstance(code, dict) or set(code) != {"revision", "tree"}
            or any(value is not None and type(value) is not str for value in code.values())):
        fail("code needs a revision and a tree digest, or null for either")
    thresholds = plan["thresholds"]
    if (not isinstance(thresholds, dict) or set(thresholds) != set(THRESHOLDS)
            or not all(number(value) for value in thresholds.values())):
        fail(f"thresholds must give numbers for {sorted(THRESHOLDS)}")


def fingerprint_digest(fingerprint):
    """SHA-256 of a runner's fingerprint (code, books, kernel, harness, engine) in canonical JSON."""
    return hashlib.sha256(json.dumps(fingerprint, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def planned_books(plan):
    return {label: {variable: book["sha256"] for variable, book in sorted(policy["books"].items())}
            for label, policy in plan["policies"].items()}


def provenance(rows, plan):
    """Compare a confirm.py log with the plan that registers it.

    Returns dict(problems, notes). The runner checks pins, books, code and the
    live policy while it plays and records what it saw. This reads that record
    back: one header in the first line that names this plan and what it froze,
    sessions with the header's fingerprint, and match rows of this stage whose
    audit log shows the planned books, and only those, loaded and consulted.
    """
    problems, notes = [], []
    items = [item if isinstance(item, tuple) else (f"row {i}", item) for i, item in enumerate(rows, 1)]
    dicts = [(origin, row) for origin, row in items if isinstance(row, dict)]
    headers = [(origin, row) for origin, row in dicts if row.get("type") == "header"]
    first = items[0][1] if items else None
    if len(headers) != 1 or first is not headers[0][1]:
        problems.append(f"{len(headers)} header rows; a runner log has exactly one, in its first line")
    header = headers[0][1] if headers else {}
    fingerprint = header.get("fingerprint") if isinstance(header.get("fingerprint"), dict) else {}
    if headers:
        if header.get("schema") != LOG_SCHEMA:
            problems.append(f"header schema is {header.get('schema')}, not {LOG_SCHEMA}")
        named = header.get("plan") if isinstance(header.get("plan"), dict) else {}
        if named.get("sha256") != plan["sha256"]:
            problems.append("the header names another plan hash")
        if header.get("stage") != plan["stage"]:
            problems.append(f"the header's stage is {header.get('stage')}, the plan's is {plan['stage']}")
        code = fingerprint.get("code") if isinstance(fingerprint.get("code"), dict) else {}
        if code.get("dirty") is not False:
            problems.append("the code tree was not clean")
        if {k: code.get(k) for k in ("revision", "tree")} != plan["code"]:
            problems.append("the header's code revision or tree digest is not the plan's")
        if fingerprint.get("books") != planned_books(plan):
            problems.append("the header's book digests are not the plan's")
        harness = fingerprint.get("harness") if isinstance(fingerprint.get("harness"), dict) else {}
        if {k: harness.get(k) for k in ("pins_sha256", "pkrbot")} != plan["harness"]:
            problems.append("the header's harness pins or pkrbot version are not the plan's")
        if fingerprint.get("strategy") != {label: strategy_of(policy) for label, policy in plan["policies"].items()}:
            problems.append("the header's strategy switches are not the plan's")
        if fingerprint.get("opponents"):
            problems.append("the header names development opponents")
        engine = fingerprint.get("engine") if isinstance(fingerprint.get("engine"), dict) else {}
        if engine.get("hands") != plan["hands"]:
            problems.append("the header's hands per match are not the plan's")
        kernel = fingerprint.get("kernel") if isinstance(fingerprint.get("kernel"), dict) else {}
        if not hexdigest(kernel.get("sha256")):
            problems.append("the header records no kernel digest")
        notes.append(f"header: plan {str(named.get('sha256'))[:12]}, code {str(code.get('revision'))[:12]}, "
                     f"kernel {str(kernel.get('sha256'))[:12]}, pkrbot {harness.get('pkrbot')}, "
                     f"game clock {engine.get('game_clock')} s, response limit {engine.get('response_timeout')} s")
    expected = fingerprint_digest(fingerprint) if fingerprint else None
    sessions = [row for _, row in dicts if row.get("type") == "session"]
    if not sessions:
        problems.append("no session row")
    strangers = sum(row.get("fingerprint_sha256") != expected for row in sessions)
    if strangers:
        problems.append(f"{strangers} session rows carry another fingerprint than the header")
    abandoned = sum(row.get("type") == "abandoned" for _, row in dicts)
    notes.append(f"{len(sessions)} runner session{'s' * (len(sessions) != 1)}, {abandoned} attempt"
                 f"{'s' * (abandoned != 1)} abandoned when a runner stopped and played again")
    wanted = {label: sorted(books.values()) for label, books in planned_books(plan).items()}
    modes = {label: sorted(book["feature_mode"] for book in policy["books"].values())
             for label, policy in plan["policies"].items()}
    use = {label: Counter() for label in wanted}
    held = {label: set() for label in wanted}
    shipped = fingerprint.get("shipped") if isinstance(fingerprint.get("shipped"), dict) else {}
    for origin, row in dicts:
        if row.get("type") in CONTROL:
            continue
        label = row.get("mode")
        if row.get("type") != "match":
            problems.append(f"{origin} is not a runner match row")
            continue
        if label not in wanted:
            continue
        if row.get("stage") != plan["stage"]:
            problems.append(f"{origin} belongs to stage {row.get('stage')}")
        live = row.get("live") if isinstance(row.get("live"), dict) else None
        if live is None:
            # A match whose bot never reported is a failure row already; without one it is a gap.
            if not row.get("failure"):
                problems.append(f"{origin} carries no live-policy record")
            continue
        if not played_as(row, plan["policies"][label]) and not any(
                kind == "policy_inactive" for _, kind in failures_or_none(row)):
            problems.append(f"{origin}: {label} did not play with the plan's strategy switches "
                            "and the row records no failure for it")
        loaded = live.get("policies") if isinstance(live.get("policies"), list) else None
        if loaded is not None and not wanted[label]:
            # No planned book: only books shipped with the frozen code, as the header lists them.
            if any(not isinstance(p, dict) or shipped.get(p.get("file")) != p.get("sha256") for p in loaded):
                problems.append(f"{origin}: {label} has no planned book and loaded one the code does not ship")
            held[label].update(str(p.get("sha256")) for p in loaded if isinstance(p, dict))
        elif loaded is None or sorted(str(p.get("sha256")) for p in loaded if isinstance(p, dict)) != wanted[label] \
                or sorted(p.get("feature_mode") for p in loaded if isinstance(p, dict)) != modes[label]:
            problems.append(f"{origin}: {label} did not load exactly the planned books")
        counts = {k: live.get(k) for k in ("lookups", "proposals", "switches", "decisions")}
        if not all(type(v) is int and v >= 0 for v in counts.values()):
            problems.append(f"{origin}: the live-policy counts are unreadable")
            continue
        if (wanted[label] or loaded) and not counts["lookups"] and not any(
                kind == "policy_inactive" for _, kind in failures_or_none(row)):
            problems.append(f"{origin}: {label} made no table lookup and the row records no failure for it")
        use[label].update(matches=1, **counts)
        use[label]["idle"] += not counts["lookups"]
    for label, tally in use.items():
        if tally["matches"] and wanted[label]:
            notes.append(f"{label}: books {', '.join(d[:12] for d in wanted[label])}; over "
                         f"{tally['matches']} matches {tally['decisions']:,} decisions, {tally['lookups']:,} table "
                         f"lookups, {tally['proposals']:,} proposals, {tally['switches']:,} switches; "
                         f"{tally['idle']} matches without a lookup")
        elif tally["matches"]:
            notes.append(f"{label}: no book planned" + (f", shipped {', '.join(sorted(d[:12] for d in held[label]))}"
                                                        if held[label] else "")
                         + f"; over {tally['matches']} matches {tally['decisions']:,} "
                         f"decisions and {tally['lookups']:,} table lookups")
    return dict(problems=problems, notes=notes)


def failures_or_none(row):
    try:
        return failures_of(row)
    except ValueError:
        return []


def check_plan(plan):
    """Raise ValueError unless the object is a well-formed plan."""
    if not isinstance(plan, dict) or plan.get("schema") not in (SCHEMA, CONFIRM_SCHEMA):
        raise ValueError(f"plan schema must be {SCHEMA} or {CONFIRM_SCHEMA}")
    keys = set(plan)
    needed = PLAN_KEYS | (CONFIRM_KEYS if plan["schema"] == CONFIRM_SCHEMA else set())
    if not needed <= keys or keys - needed - PLAN_OPTIONAL:
        raise ValueError(f"plan keys must be {sorted(needed)} plus optionally {sorted(PLAN_OPTIONAL)}")
    for key in ("name", "candidate", "incumbent"):
        if type(plan[key]) is not str or not plan[key]:
            raise ValueError(f"plan {key} must be a name")
    if plan["candidate"] == plan["incumbent"]:
        raise ValueError("plan candidate and incumbent must differ")
    for key, kind in (("opponents", str), ("seeds", int)):
        values = plan[key]
        if (not isinstance(values, list) or not values or any(type(v) is not kind for v in values)
                or len(set(values)) != len(values)):
            raise ValueError(f"plan {key} must be a list of distinct {kind.__name__} values")
    if type(plan["bootstrap_seed"]) is not int or type(plan["bootstrap_draws"]) is not int \
            or plan["bootstrap_draws"] < 1000:
        raise ValueError("plan bootstrap_seed and bootstrap_draws must be integers, draws at least 1,000")
    if len(plan["seeds"]) < 2:
        raise ValueError("plan needs at least two seeds")
    frozen = plan.get("frozen", {})
    if not isinstance(frozen, dict) or any(type(v) is not str for v in frozen.values()):
        raise ValueError("plan frozen must map names to hashes")
    if type(plan.get("note", "")) is not str:
        raise ValueError("plan note must be text")
    if plan["schema"] == CONFIRM_SCHEMA:
        check_confirm(plan)
    return plan


def load_plan(path, digest):
    """Read a registered plan. The file's SHA-256 must equal the digest recorded before play."""
    data = Path(path).read_bytes()
    actual = hashlib.sha256(data).hexdigest()
    if type(digest) is not str or actual != digest.strip().lower():
        raise ValueError(f"plan file has sha256 {actual}, not the registered {digest}")
    try:
        plan = json.loads(data)
    except ValueError:
        raise ValueError("plan file is not JSON") from None
    return dict(check_plan(plan), sha256=actual)


def write_plan(path, name, candidate, incumbent, opponents, seeds, bootstrap_seed, draws=DRAWS, note=None,
               frozen=None):
    """Write a new plan file, never over an existing one, and return its SHA-256.

    `frozen` maps names to hashes of what was fixed with the plan: the candidate's
    executable and books, the environment, the opponents. This tool records and
    prints them. It cannot check them.
    """
    plan = dict(schema=SCHEMA, name=name, candidate=candidate, incumbent=incumbent,
                opponents=list(opponents), seeds=list(seeds), bootstrap_seed=bootstrap_seed,
                bootstrap_draws=draws)
    if note:
        plan["note"] = note
    if frozen:
        plan["frozen"] = dict(frozen)
    data = (json.dumps(check_plan(plan), indent=1) + "\n").encode()
    with open(path, "xb") as file:
        file.write(data)
    return hashlib.sha256(data).hexdigest()


def read(paths):
    """(origin, row) for every line of the logs. A line that is not a JSON object gives None."""
    rows = []
    for path in paths:
        for number, line in enumerate(Path(path).read_text().splitlines(), 1):
            try:
                row = json.loads(line)
            except ValueError:
                row = None
            rows.append((f"{Path(path).name}:{number}", row if isinstance(row, dict) else None))
    return rows


NOTES = """
The resampling unit is the whole deal seed. A seed's match score averages win 1, draw 0.5,
loss 0 over the listed opponents and both starting seats, and its chip rate sums chips at
20 per match for 1 bb/100. Each bootstrap draw picks as many seeds as the panel holds, with
replacement, by floor(random() * seeds) from the stated random.Random seed. The interval
runs between the 2.5% and 97.5% points of the drawn means, interpolating linearly between
order statistics. The report.py column, shown for unregistered logs only, is that script's
own figure: Random(17), 10,000 draws, the 250th and 9,750th ordered means. The t interval and the paired SE use the same
per-seed differences. Unpaired SE treats the two policies' seed values as independent, and
the variance ratio is unpaired over paired variance. The sign-flip p is exact over all
2^seeds assignments up to 20 seeds. Above that it counts 20,000 random assignments from
the same random.Random seed and reports (hits + 1) / (draws + 1). Sign tests drop ties.
The match-level counts and the per-match SE treat matches as independent although matches
in a seed share deals, so read them as descriptive. Lead protection folds out won matches,
so chips and match score are separate metrics."""


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("log", type=Path, nargs="*")
    parser.add_argument("--pair", nargs=2, action="append", metavar=("CANDIDATE", "INCUMBENT"),
                        help="exploratory comparison of two policies; repeatable")
    parser.add_argument("--plan", type=Path, help="registered plan; with --plan-sha256 it makes the "
                        "analysis confirmatory")
    parser.add_argument("--plan-sha256", metavar="HEX", help="SHA-256 of the plan file, recorded before play")
    parser.add_argument("--prior", type=Path, nargs="+", default=[],
                        help="earlier logs whose seeds and deals must not recur")
    parser.add_argument("--json", type=Path, help="also write the full unrounded results here")
    parser.add_argument("--bootstrap-seed", type=int, help=f"exploratory only; default {SEED}")
    parser.add_argument("--draws", type=int, help=f"bootstrap draws, exploratory only; default {DRAWS:,}")
    parser.add_argument("--new-plan", type=Path, help="write a plan for one --pair and print its SHA-256")
    parser.add_argument("--name", help="with --new-plan: the plan's name")
    parser.add_argument("--opponents", nargs="+", help="with --new-plan")
    parser.add_argument("--first-deal-seed", type=int, help="with --new-plan")
    parser.add_argument("--deal-seeds", type=int, help="with --new-plan: how many consecutive seeds")
    parser.add_argument("--frozen", nargs="+", default=[], metavar="NAME=SHA256",
                        help="with --new-plan: hashes of what is frozen with the plan")
    parser.add_argument("--note", help="with --new-plan: free text kept in the plan")
    args = parser.parse_args(argv)
    chosen = args.bootstrap_seed is not None or args.draws is not None
    if args.new_plan:
        if (args.log or args.plan or not args.pair or len(args.pair) != 1 or not args.name or not args.opponents
                or args.first_deal_seed is None or not args.deal_seeds or args.bootstrap_seed is None):
            parser.error("--new-plan needs --name, one --pair, --opponents, --first-deal-seed, "
                         "--deal-seeds and --bootstrap-seed, and no log")
        try:
            if any(item.count("=") != 1 or not all(item.split("=")) for item in args.frozen):
                raise ValueError("--frozen takes NAME=SHA256")
            digest = write_plan(args.new_plan, args.name, *args.pair[0], args.opponents,
                                range(args.first_deal_seed, args.first_deal_seed + args.deal_seeds),
                                args.bootstrap_seed, args.draws or DRAWS, args.note,
                                dict(item.split("=") for item in args.frozen))
        except (ValueError, OSError) as error:
            parser.error(str(error))
        print(f"{digest}  {args.new_plan.name}")
        print("Record this SHA-256 before any confirmation match is played.", file=sys.stderr)
        return 0
    if args.frozen or args.note or args.name or args.opponents or args.deal_seeds:
        parser.error("--name, --opponents, --deal-seeds, --frozen and --note belong to --new-plan")
    if not args.log:
        parser.error("give at least one log")
    if bool(args.plan) != bool(args.plan_sha256):
        parser.error("--plan and --plan-sha256 go together: an unpinned plan registers nothing")
    if args.plan and (args.pair or chosen):
        parser.error("the plan fixes the pair, the bootstrap seed and the draws")
    if not args.plan and not args.pair:
        parser.error("give --pair for an exploratory analysis, or --plan and --plan-sha256")
    plan = None
    if args.plan:
        try:
            plan = load_plan(args.plan, args.plan_sha256)
        except (ValueError, OSError) as error:
            parser.error(str(error))
    pairs = [(plan["candidate"], plan["incumbent"])] if plan else args.pair
    rows = read(args.log)
    prior = [row for _, row in read(args.prior)]
    results = [block(rows, candidate, baseline, plan, prior, args.draws or DRAWS,
                     SEED if args.bootstrap_seed is None else args.bootstrap_seed)
               for candidate, baseline in pairs]
    print(NOTES)
    if args.json:
        args.json.write_text(json.dumps(results, indent=1, default=lambda x: float(x)) + "\n")
    return 1 if any(r["issues"] for r in results) else 0


if __name__ == "__main__":
    sys.exit(main())
