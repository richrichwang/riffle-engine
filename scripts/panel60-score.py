#!/usr/bin/env python3
"""Score the solver panel (plan section 4). One verdict per check.

    python3 scripts/panel60-score.py --panel PANEL.json DIR [DIR ...]
                                     [--replacements FILE] [--out FILE]

Each DIR holds raw.ndjson (one row per observation), shared.ndjson (one row
per policy scored in the shared evaluator) and optionally ladder.ndjson.

Rules, fixed here and tested in scripts/panel60-score-test.py:

* Value of a solver on a tree and protocol: the median over the five repeats
  of exploitability as a percentage of the starting pot, taken from the
  shared evaluator. A repeat that crashed, timed out or ran out of memory
  counts as infinite. Repeats are never counted as trees.
* A value exists only when all five repeats are present and every completed
  repeat was scored in the shared evaluator. A solver's own number is never
  used. Without a value the comparison is missing and its check is
  "unverified", unless the trees already lost make the threshold unreachable.
* Peer fallback (campaign decision D15, recorded before the panel was
  opened). OpenSolver prints its own result from single-precision sums. On
  long timed runs that report and the shared evaluator's score of the
  exported policy can differ by more than the reproduction allowance, and
  the row is then "not reproduced". Such a timed peer row still gets a value
  when all three hold: every completed fixed-work repeat of the peer on that
  tree was reproduced, so the tree, export and payoff conventions are
  checked; the harness recorded both numbers; and they differ by at most the
  tie band, 0.01 point of pot, on each of the five compared quantities. The
  value is then the smaller of the two exploitabilities, never below zero:
  whichever is better for the peer. It applies to the peer only, in the
  timed protocol only. Every use is listed under "peerFallback". The
  verdicts under the original rule, where such a row has no value, are
  reported beside these as "strictRule".
* Tie: values within 0.01 percentage point of pot.
* Timed protocol: a solver whose median clock exceeds its budget by more
  than 5% loses that tree. If both do, the comparison failed: no win, no tie.
* Peer checks, per peer and per protocol: candidate wins or ties on at least
  24 of 30 trees, with at least 11 of 15 flops and 11 of 15 turns.
* Equal time: the candidate's median value over the peer's 30 trees in the
  timed protocol is no larger than the peer's.
* Against v3.0.0, per protocol: wins or ties on at least 54 of 60.
* Cost: per tree, candidate over v3.0.0, median fixed-work clock and median
  peak resident memory. Over the 60 trees the median ratio is at most 1.05
  and the 95th percentile at most 1.25 (linear interpolation between ranks).
* Every loss is listed with its margin. A loss above 0.10 point is "large".
* Two solvers are only ever compared within one run directory, so within one
  host. If several directories hold the same comparison for a tree, the
  first directory named is used.

* While v3.0.0 and the candidate are the same binary their comparison is an
  A/A control. The checks say so: they then measure noise, not a difference.
* A development file (purpose "development") is not the panel. Its counts
  and medians are reported with the verdict "development"; no threshold is
  applied and nothing in it is evidence for the final claim. --repeats N
  scores a development run of fewer than five repeats.

Verdicts: pass, fail, unverified. Standard library only.
"""
import argparse
import json
import math
from pathlib import Path
from statistics import median
import sys

REPEATS = 5
TIE = 0.01  # percentage points of pot
OVERRUN = 0.05
LARGE_LOSS = 0.10
PEER_NEED, STREET_NEED, BASE_NEED = 24, 11, 54
RATIO_MEDIAN, RATIO_P95 = 1.05, 1.25
TARGET = 0.1  # percent of pot, for the time-to-target report
EPS = 1e-9
INF = math.inf
PEERS = ("opensolver", "poker-flopsolve")
PROTOCOLS = ("fixed", "timed")


def percentile(values, q):
    """Linear interpolation between closest ranks; inf if it touches an inf."""
    xs = sorted(values)
    k = q * (len(xs) - 1)
    lo, hi = math.floor(k), math.ceil(k)
    if xs[hi] == INF:
        return INF if hi == lo or k > lo else xs[lo]
    return xs[lo] + (xs[hi] - xs[lo]) * (k - lo)


def active_trees(panel, replacements):
    """The 60 trees to score, after any reserve replacements. Checks the reserve rule."""
    trees = {t["id"]: t for t in panel["panel"]}
    reserve = {t["id"]: t for t in panel["reserve"]}
    used = {}
    for step in replacements or []:
        gone, new = trees.get(step["out"]), reserve.get(step["in"])
        if gone is None or new is None:
            raise ValueError(f"unknown tree in replacement {step}")
        group = (gone["peer"], gone["street"])
        if (new["peer"], new["street"]) != group:
            raise ValueError(f"{step['in']} is not a reserve for {step['out']}")
        if new["reserveOrder"] != used.get(group, 0) + 1:
            raise ValueError(f"{step['in']} is out of order: use reserve {used.get(group, 0) + 1} first")
        if not step.get("reason"):
            raise ValueError(f"replacement of {step['out']} needs a reason")
        used[group] = new["reserveOrder"]
        del trees[step["out"]]
        trees[new["id"]] = new
    return trees


class Cases:
    def __init__(self, trees, observations, shared, fallback=True):
        self.trees = trees
        self.allow_fallback, self.fallback, self.used = fallback, {}, {}
        self.rows, self.sources, self.present = {}, [], set()
        for r in observations:
            if r.get("kind") != "observation" or r["tree"] not in trees or r["protocol"] not in PROTOCOLS:
                continue
            source = r.get("source", "")
            if source not in self.sources:
                self.sources.append(source)
            self.rows.setdefault((source, r["tree"], r["engine"], r["protocol"]), {})[r["repeat"]] = r
            self.present.add((source, r["tree"], r["engine"]))
        self.shared = {}
        for r in shared:
            if r.get("kind") != "shared" or r["tree"] not in trees:
                continue
            key, pot = (r.get("source", ""), r["tree"], r["engine"], r["iterations"]), trees[r["tree"]]["config"]["pot"]
            if r.get("reproduced"):
                self.shared[key] = 100 * r["shared"]["exploitability"] / pot
            elif r["engine"] == "peer" and isinstance(r.get("unverified"), dict):
                u = r["unverified"]
                delta = 100 * u["deltaChips"] / pot
                if delta <= TIE + EPS:
                    seen, own = 100 * u["shared"]["exploitability"] / pot, 100 * u["ownReport"]["exploitability"] / pot
                    self.fallback[key] = {"percentOfPot": max(0.0, min(seen, own)), "sharedEvaluator": seen, "ownReport": own, "differencePoints": delta}

    def fixed_reproduced(self, tree, engine, source):
        """Every completed fixed-work repeat was scored in the shared evaluator, and there is at least one."""
        rows = self.repeats(tree, engine, "fixed", source)
        done = [r for r in rows or [] if r["status"] == "ok"]
        return bool(done) and all((source, tree, engine, r["iterations"]) in self.shared for r in done)

    def source(self, tree, a, b):
        """The run directory that measured both solvers on this tree: the first one named."""
        return next((s for s in self.sources if (s, tree, a) in self.present and (s, tree, b) in self.present), None)

    def repeats(self, tree, engine, protocol, source):
        got = self.rows.get((source, tree, engine, protocol), {})
        return [got[i] for i in range(1, REPEATS + 1)] if all(i in got for i in range(1, REPEATS + 1)) else None

    def value(self, tree, engine, protocol, source):
        """(median exploitability % of pot, overran) or None when not comparable."""
        rows = self.repeats(tree, engine, protocol, source)
        if rows is None:
            return None
        values, overruns = [], []
        for r in rows:
            if r["status"] != "ok":
                values.append(INF)
                continue
            key = (source, tree, engine, r["iterations"])
            scored = self.shared.get(key)
            if scored is None and self.allow_fallback and engine == "peer" and protocol == "timed" and key in self.fallback \
                    and self.fixed_reproduced(tree, engine, source):
                self.used[key] = self.fallback[key]
                scored = self.fallback[key]["percentOfPot"]
            if scored is None:
                return None
            values.append(scored)
            if protocol == "timed":
                overruns.append(r["clockMs"] / r["budgetMs"] - 1)
        over = protocol == "timed" and bool(overruns) and median(overruns) > OVERRUN + EPS
        return median(values), over

    def cost(self, tree, engine, field, source):
        rows = self.repeats(tree, engine, "fixed", source)
        if rows is None:
            return None
        return median(r[field] if r["status"] == "ok" else INF for r in rows)

    def compare(self, tree, a, b, protocol):
        """How `a` did against `b` on one tree: win, tie, loss, failed or missing."""
        source = self.source(tree, a, b)
        x, y = self.value(tree, a, protocol, source), self.value(tree, b, protocol, source)
        if x is None or y is None:
            return "missing", None
        (va, oa), (vb, ob) = x, y
        if oa and ob or (va == INF and vb == INF):
            return "failed", None
        if oa or va == INF:
            return "loss", INF if va == INF else va - vb
        if ob or vb == INF:
            return "win", -INF if vb == INF else va - vb
        diff = va - vb
        if abs(diff) <= TIE + EPS:
            return "tie", diff
        return ("win" if diff < 0 else "loss"), diff


def tally(cases, ids, opponent, protocol):
    out = {"win": 0, "tie": 0, "loss": 0, "failed": 0, "missing": 0, "losses": []}
    for tree in ids:
        result, margin = cases.compare(tree, "candidate", opponent, protocol)
        out[result] += 1
        if result == "loss":
            out["losses"].append({"tree": tree, "against": opponent, "protocol": protocol,
                                  "marginPoints": None if margin == INF else round(margin, 6),
                                  "large": margin > LARGE_LOSS})
        elif result == "failed":
            out["losses"].append({"tree": tree, "against": opponent, "protocol": protocol,
                                  "marginPoints": None, "large": True, "failedComparison": True})
    return out


def threshold(groups):
    """groups: list of (tally, need). pass, fail or unverified."""
    if any(t["win"] + t["tie"] + t["missing"] < need for t, need in groups):
        return "fail"
    if any(t["missing"] for t, _ in groups):
        return "unverified"
    return "pass"


def brief(t):
    return {k: t[k] for k in ("win", "tie", "loss", "failed", "missing")}


def verdicts(panel, observations, shared, replacements=None, ladder=(), fallback=True):
    trees = active_trees(panel, replacements)
    cases = Cases(trees, observations, shared, fallback)
    checks, losses = [], []
    development = panel.get("purpose") == "development"
    builds = {e: {r.get("binarySha256") for r in observations if r.get("engine") == e and r.get("tree") in trees} for e in ("candidate", "v3.0.0")}
    same_build = len(builds["candidate"]) == 1 and builds["candidate"] == builds["v3.0.0"] and None not in builds["candidate"]
    control = {"note": "A/A control: v3.0.0 and the candidate are the same binary, so this measures noise, not a difference"} if same_build else {}
    by = lambda peer, street=None: sorted(i for i, t in trees.items() if t["peer"] == peer and street in (None, t["street"]))
    for peer in PEERS:
        peer_rows = [r for r in observations if r.get("engine") == "peer" and r.get("tree") in trees and trees[r["tree"]]["peer"] == peer]
        peer_scored = any(k[2] == "peer" and trees[k[1]]["peer"] == peer for k in cases.shared)
        why = None
        if not peer_rows:
            why = "peer was not run: comparison unverified"
        elif not peer_scored:
            why = "peer policy was not scored in the shared evaluator: strength claim withheld"
        for protocol in PROTOCOLS:
            total = tally(cases, by(peer), "peer", protocol)
            flop, turn = (tally(cases, by(peer, s), "peer", protocol) for s in ("flop", "turn"))
            losses += total["losses"]
            verdict = threshold([(total, PEER_NEED), (flop, STREET_NEED), (turn, STREET_NEED)])
            if why:
                verdict = "unverified"
            elif development:
                verdict = "development"
            medians = {}
            for street in (None, "flop", "turn"):
                # For information: medians over the trees where both have a value, in % of pot.
                both = [(a[0], b[0]) for a, b in ((cases.value(i, "candidate", protocol, cases.source(i, "candidate", "peer")),
                                                   cases.value(i, "peer", protocol, cases.source(i, "candidate", "peer")))
                                                  for i in by(peer, street)) if a and b and INF not in (a[0], b[0])]
                if both:
                    medians[street or "all"] = {"trees": len(both), "candidate": median(a for a, _ in both), "peer": median(b for _, b in both),
                                                "candidateMinusPeer": median(a - b for a, b in both)}
            checks.append({"check": f"{peer}, {protocol}: win or tie on at least {PEER_NEED}/30, at least {STREET_NEED}/15 per street",
                           "verdict": verdict, "all": brief(total), "flop": brief(flop), "turn": brief(turn),
                           "strictWins": total["win"], "medians": medians, **({"note": why} if why else {})})
        pairs = [(cases.value(i, "candidate", "timed", cases.source(i, "candidate", "peer")),
                  cases.value(i, "peer", "timed", cases.source(i, "candidate", "peer"))) for i in by(peer)]
        if why or any(a is None or b is None for a, b in pairs):
            checks.append({"check": f"{peer}: median gap at equal time no worse than the peer", "verdict": "unverified",
                           "note": why or "values missing"})
        else:
            # A solver that overran its budget has no admissible result for that tree.
            mine = median(INF if over else v for (v, over), _ in pairs)
            theirs = median(INF if over else v for _, (v, over) in pairs)
            checks.append({"check": f"{peer}: median gap at equal time no worse than the peer",
                           "verdict": "development" if development else "pass" if mine <= theirs + EPS else "fail",
                           "candidateMedianPercentOfPot": mine, "peerMedianPercentOfPot": theirs})
    everything = sorted(trees)
    for protocol in PROTOCOLS:
        total = tally(cases, everything, "v3.0.0", protocol)
        losses += total["losses"]
        checks.append({"check": f"v3.0.0, {protocol}: win or tie on at least {BASE_NEED}/60",
                       "verdict": "development" if development else threshold([(total, BASE_NEED)]),
                       "all": brief(total), "strictWins": total["win"], **control})
    for field, label in (("clockMs", "fixed-work runtime"), ("peakKiB", "peak resident memory")):
        ratios, missing = [], 0
        for tree in everything:
            source = cases.source(tree, "candidate", "v3.0.0")
            new, old = cases.cost(tree, "candidate", field, source), cases.cost(tree, "v3.0.0", field, source)
            if new is None or old is None:
                missing += 1
            elif new == INF:
                ratios.append(INF)
            elif old == INF:
                ratios.append(0.0)
            else:
                ratios.append(new / old)
        entry = {"check": f"{label}: median ratio to v3.0.0 at most {RATIO_MEDIAN}, 95th percentile at most {RATIO_P95}", "trees": len(ratios), "missing": missing}
        if ratios:
            entry.update(medianRatio=median(ratios), p95Ratio=percentile(ratios, 0.95), maxRatio=max(ratios))
        entry.update(control)
        if development:
            entry["verdict"] = "development"
        elif missing or not ratios:
            entry["verdict"] = "unverified"
        else:
            entry["verdict"] = "pass" if entry["medianRatio"] <= RATIO_MEDIAN + EPS and entry["p95Ratio"] <= RATIO_P95 + EPS else "fail"
        checks.append(entry)
    failures = [{"tree": r["tree"], "engine": r["engine"], "protocol": r["protocol"], "repeat": r["repeat"], "status": r["status"]}
                for r in observations if r.get("kind") == "observation" and r.get("tree") in trees and r["status"] != "ok"]
    overruns = [{"tree": r["tree"], "engine": r["engine"], "repeat": r["repeat"], "overrun": round(r["clockMs"] / r["budgetMs"] - 1, 4)}
                for r in observations if r.get("kind") == "observation" and r.get("tree") in trees and r["protocol"] == "timed"
                and r["status"] == "ok" and r["clockMs"] / r["budgetMs"] - 1 > OVERRUN + EPS]
    reached = {}
    for r in sorted((r for r in ladder if r.get("status") == "ok" and r.get("tree") in trees), key=lambda r: r["iterations"]):
        key = (r["tree"], r["engine"])
        scored = cases.shared.get((r.get("source", ""), r["tree"], r["engine"], r["iterations"]))
        value = scored if scored is not None else 100 * r["self"]["exploitability"] / r["pot"]
        if key not in reached and value <= TARGET + EPS:
            reached[key] = {"tree": r["tree"], "engine": r["engine"], "updates": r["iterations"], "clockMs": r["clockMs"],
                            "percentOfPot": value, "evaluator": "shared" if scored is not None else "self-reported"}
    kinds = {c["verdict"] for c in checks}
    table = []
    for tree in everything:
        entry = {"tree": tree, "peer": trees[tree]["peer"], "street": trees[tree]["street"]}
        for protocol in PROTOCOLS:
            for engine, other in (("candidate", "peer"), ("v3.0.0", "candidate"), ("peer", "candidate")):
                got = cases.value(tree, engine, protocol, cases.source(tree, engine, other))
                entry[f"{protocol} {engine}"] = None if got is None else {"percentOfPot": got[0], "overran": got[1]}
            for other in ("peer", "v3.0.0"):
                entry[f"{protocol} vs {other}"] = cases.compare(tree, "candidate", other, protocol)[0]
        table.append(entry)
    return {
        "perTree": table,
        "overall": "fail" if "fail" in kinds else "unverified" if "unverified" in kinds else "development" if development else "pass",
        "checks": checks, "losses": losses, "largeLosses": [x for x in losses if x["large"]],
        "failedRuns": failures, "overruns": overruns, "timeToTarget": list(reached.values()),
        "trees": len(trees), "replacements": replacements or [],
        "peerFallback": [{"tree": k[1], "updates": k[3], **v} for k, v in sorted(cases.used.items(), key=lambda kv: kv[0][1:])],
    }


def read(path):
    rows = [json.loads(x) for x in path.read_text().splitlines() if x.strip()] if path.exists() else []
    return [dict(r, source=str(path.parent)) for r in rows]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--panel", type=Path, required=True)
    parser.add_argument("--replacements", type=Path)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--repeats", type=int, help="development files only: repeats per case (the panel always needs five)")
    parser.add_argument("directories", type=Path, nargs="+")
    args = parser.parse_args()
    panel = json.loads(args.panel.read_text())
    if args.repeats and args.repeats != REPEATS:
        if panel.get("purpose") != "development":
            sys.exit("--repeats applies to development files only")
        globals()["REPEATS"] = args.repeats
    observations, shared, ladder = [], [], []
    for d in args.directories:
        observations += read(d / "raw.ndjson")
        shared += read(d / "shared.ndjson")
        ladder += read(d / "ladder.ndjson")
    replacements = json.loads(args.replacements.read_text()) if args.replacements else None
    result = verdicts(panel, observations, shared, replacements, ladder)
    strict = verdicts(panel, observations, shared, replacements, ladder, fallback=False)
    result["strictRule"] = {"overall": strict["overall"], "checks": [{"check": c["check"], "verdict": c["verdict"]} for c in strict["checks"]]}
    result["purpose"], result["repeats"] = panel.get("purpose"), REPEATS
    if args.out:
        args.out.write_text(json.dumps(result, indent=1, default=str) + "\n")
    print(f"Overall: {result['overall']} ({result['trees']} trees, {panel.get('purpose')} file)\n")
    print("| Check | Verdict | Detail |\n|---|---|---|")
    for c in result["checks"]:
        detail = {k: v for k, v in c.items() if k not in ("check", "verdict")}
        print(f"| {c['check']} | {c['verdict']} | {json.dumps(detail, default=str)} |")
    show = lambda v: "-" if v is None else ("inf" if v["percentOfPot"] == INF else f"{v['percentOfPot']:.4f}") + ("*" if v["overran"] else "")
    print(f"\nPer tree, exploitability in % of pot (median of {REPEATS} repeats; * overran the budget)")
    print("| Tree | " + " | ".join(f"{p} {e}" for p in PROTOCOLS for e in ("candidate", "v3.0.0", "peer", "vs peer", "vs v3.0.0")) + " |")
    print("|---|" + "---|" * 10)
    for row in result["perTree"]:
        cells = [show(row[f"{p} {e}"]) if not e.startswith("vs") else row[f"{p} {e}"] for p in PROTOCOLS for e in ("candidate", "v3.0.0", "peer", "vs peer", "vs v3.0.0")]
        print(f"| {row['tree']} | " + " | ".join(cells) + " |")
    trees_used = sorted({x["tree"] for x in result["peerFallback"]})
    print(f"\nPeer fallback (rule D15) used on {len(trees_used)} trees, {len(result['peerFallback'])} rows: {', '.join(trees_used) or 'none'}")
    print(f"Under the original rule, without the fallback: overall {strict['overall']}")
    for c, d in zip(result["checks"], strict["checks"]):
        if c["verdict"] != d["verdict"]:
            print(f"  {c['check']}: {d['verdict']} without the fallback, {c['verdict']} with it")
    for title, key in (("Losses", "losses"), ("Failed runs", "failedRuns"), ("Overruns above 5%", "overruns"), ("Time to 0.1% of pot", "timeToTarget"), ("Peer fallback rows", "peerFallback")):
        print(f"\n{title}: {len(result[key])}")
        for item in result[key]:
            print("  " + json.dumps(item, default=str))
    return 0 if result["overall"] in ("pass", "development") else 1 if result["overall"] == "fail" else 3


if __name__ == "__main__":
    sys.exit(main())
