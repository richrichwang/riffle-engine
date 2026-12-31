"""Duplicate-deal paired statistics for two policies played on identical deal seeds.

Complements report.py on the same match log. The point estimate, the bb/100
conversion and the seed-17 whole-seed bootstrap are report.py's own. This adds
what a paired design needs beside them: a t interval, exact sign-flip and sign
tests over seeds, the paired against the unpaired standard error, leave-one-seed-out
means, and the match record as a separate paired metric. The independent unit is
the deal seed. Matches inside a seed share their deals, and the log holds one chip
total per match, so pairing below the match (hand by hand) is not available here.
Everything is descriptive with this few seeds.
"""

import argparse
from itertools import product
import json
from math import comb, exp, lgamma, pi, sqrt
from pathlib import Path
import statistics as stats

from report import MODES, confidence

HANDS = 1000   # per match
PER_MATCH = 20  # chips per match -> bb/100: two chips per big blind, 1000 hands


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


def sign_flip_p(deltas):
    """Exact two-sided p for a zero mean when every paired difference may flip sign."""
    if len(deltas) > 20:
        raise ValueError("exact enumeration is limited to 20 pairs")
    observed = abs(sum(deltas)) - 1e-9
    hits = sum(abs(sum(s * d for s, d in zip(signs, deltas))) >= observed
               for signs in product((1, -1), repeat=len(deltas)))
    return hits / 2 ** len(deltas)


def sign_p(plus, minus):
    """Exact two-sided binomial sign test. Ties are dropped."""
    n = plus + minus
    return min(1.0, 2 * sum(comb(n, k) for k in range(min(plus, minus) + 1)) / 2 ** n) if n else 1.0


def paired(candidate, baseline):
    """Statistics for candidate minus baseline. Both lists follow the same seed order."""
    n = len(candidate)
    if n != len(baseline) or n < 2:
        raise ValueError("need the same two or more seeds for both policies")
    delta = [c - b for c, b in zip(candidate, baseline)]
    mean, se = stats.mean(delta), stats.stdev(delta) / sqrt(n)
    spread = stats.variance(candidate) + stats.variance(baseline)
    half = t_quantile(n - 1) * se
    plus, minus = sum(d > 0 for d in delta), sum(d < 0 for d in delta)
    drop = [(sum(delta) - d) / (n - 1) for d in delta]
    text = confidence(delta)
    low, high = (float(x) for x in text[text.index("[") + 1:-1].split(","))
    covariance = (spread - stats.variance(delta)) / 2
    scale = sqrt(stats.variance(candidate) * stats.variance(baseline))
    return dict(n=n, mean=mean, se=se, t=(mean - half, mean + half), bootstrap=text,
                unpaired_se=sqrt(spread / n),
                variance_ratio=spread / stats.variance(delta) if se else float("inf"),
                correlation=covariance / scale if scale else 0.0,
                sign_flip_p=sign_flip_p(delta), signs=(plus, n - plus - minus, minus),
                sign_p=sign_p(plus, minus), leave_one_out=(min(drop), max(drop)),
                zero_inside=dict(bootstrap=low <= 0 <= high, t=mean - half <= 0 <= mean + half))


def index(rows):
    """Match chips by mode, opponent, seed and seat. Reject broken duplicates."""
    chips, digests = {}, {}
    for row in rows:
        key = tuple(row[k] for k in ("mode", "opponent", "seed", "seat"))
        if (key in chips or row["seat"] not in (0, 1) or row["hands"] != HANDS
                or digests.setdefault(row["seed"], row["deals"]) != row["deals"]):
            raise ValueError(f"inconsistent match {key}")
        chips[key] = row["chips"]
    return chips


def compare(chips, candidate, baseline, opponents):
    """Pair two modes over whole seeds, pooling the given opponents and both seats."""
    seeds = sorted({k[2] for k in chips if k[0] in (candidate, baseline)})
    cells = [(seed, opponent, seat) for seed in seeds for opponent in opponents for seat in (0, 1)]
    if any((mode, o, s, t) not in chips for mode in (candidate, baseline) for s, o, t in cells):
        raise ValueError(f"{candidate} and {baseline} must share every seed, opponent and seat")
    matches = 2 * len(opponents)

    def rate(mode):
        return [sum(chips[mode, o, seed, t] for o in opponents for t in (0, 1)) / (PER_MATCH * matches)
                for seed in seeds]

    def won(mode):
        return [chips[mode, o, s, t] > 0 for s, o, t in cells]

    def tally(mode):
        scores = [chips[mode, o, s, t] for s, o, t in cells]
        return sum(x > 0 for x in scores), scores.count(0), sum(x < 0 for x in scores)

    result = paired(rate(candidate), rate(baseline))
    ours, theirs = won(candidate), won(baseline)
    only = sum(a and not b for a, b in zip(ours, theirs)), sum(b and not a for a, b in zip(ours, theirs))
    by_match = [(chips[candidate, o, s, t] - chips[baseline, o, s, t]) / PER_MATCH for s, o, t in cells]
    by_seed = [sum(ours[i:i + matches]) - sum(theirs[i:i + matches]) for i in range(0, len(cells), matches)]
    result.update(record=(tally(candidate), tally(baseline)), only=only, mcnemar_p=sign_p(*only),
                  seed_wins_p=sign_flip_p(by_seed), matches=len(cells),
                  match_se=stats.stdev(by_match) / sqrt(len(by_match)))
    return result


def block(rows, candidate, baseline, exploratory=()):
    """Print one paired block: all opponents pooled, then each opponent alone."""
    chips = index(rows)
    opponents = sorted({k[1] for k in chips if k[0] == candidate})
    status = "exploratory, replayed after interim results" if {candidate, baseline} & set(exploratory) else "confirmatory"
    groups = ([("+".join(opponents), opponents)] if len(opponents) > 1 else []) + [(o, [o]) for o in opponents]
    results = [(name, compare(chips, candidate, baseline, group)) for name, group in groups]
    print(f"\n{candidate} minus {baseline}, paired on identical deals ({status})\n")
    print("| Opponents | Seeds | bb/100 [95% bootstrap] | 95% t interval | Paired SE | Unpaired SE | "
          "Variance ratio | r | Sign-flip p | Seeds +/0/- | Sign p | Leave-one-seed-out | Zero inside |")
    print("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|")
    for name, r in results:
        zero = ", ".join(f"{k} {'yes' if v else 'no'}" for k, v in r["zero_inside"].items())
        print(f"| {name} | {r['n']} | {r['bootstrap']} | [{r['t'][0]:+.1f}, {r['t'][1]:+.1f}] | {r['se']:.2f} | "
              f"{r['unpaired_se']:.2f} | {r['variance_ratio']:.2f} | {r['correlation']:+.2f} | "
              f"{r['sign_flip_p']:.3f} | {'/'.join(map(str, r['signs']))} | {r['sign_p']:.3f} | "
              f"[{r['leave_one_out'][0]:+.1f}, {r['leave_one_out'][1]:+.1f}] | {zero} |")
    print(f"\n| Opponents | Matches | {candidate} W/D/L | {baseline} W/D/L | Won by {candidate} only | "
          f"Won by {baseline} only | McNemar exact p | Seed win-count sign-flip p | Per-match SE |")
    print("|---|---:|---:|---:|---:|---:|---:|---:|---:|")
    for name, r in results:
        ours, theirs = ("/".join(map(str, x)) for x in r["record"])
        print(f"| {name} | {r['matches']} | {ours} | {theirs} | {r['only'][0]} | {r['only'][1]} | "
              f"{r['mcnemar_p']:.3f} | {r['seed_wins_p']:.3f} | {r['match_se']:.2f} |")
    return dict(results)


NOTES = """
The resampling unit is the whole deal seed. Each seed's value sums chips over the listed
opponents and both starting seats, at 20 chips per match for 1 bb/100. The bootstrap is
report.py's: Random(17), 10,000 resamples, 250th and 9,750th ordered means. The t interval
and the paired SE use the same per-seed differences. Unpaired SE treats the two policies'
seed values as independent, and the variance ratio is unpaired over paired variance. The
sign-flip p is exact over all 2^seeds assignments. McNemar and the per-match SE treat
matches as independent although matches in a seed share deals, so read them as descriptive.
Lead protection folds out won matches, so chips and match wins are separate metrics."""


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("log", type=Path, nargs="+")
    parser.add_argument("--pair", nargs=2, action="append", required=True, choices=MODES,
                        metavar=("CANDIDATE", "BASELINE"))
    parser.add_argument("--exploratory", nargs="*", default=[], choices=MODES,
                        help="modes played after seeing results; their blocks are labelled")
    args = parser.parse_args()
    rows = [json.loads(line) for file in args.log for line in file.read_text().splitlines()]
    for candidate, baseline in args.pair:
        block(rows, candidate, baseline, args.exploratory)
    print(NOTES)
