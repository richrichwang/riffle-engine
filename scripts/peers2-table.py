#!/usr/bin/env python3
"""Tables for scripts/peers2-run.py: Riffle against postflop-solver and TexasSolver.

    python3 scripts/peers2-table.py --trees TREES.json DIR [--repeats 5] [--out FILE] [--text FILE]

DIR holds audit.ndjson, raw.ndjson, shared.ndjson and optionally ladder.ndjson.

The comparison of two solvers on one tree is scripts/panel60-score.py's
`Cases.compare`, unchanged: the value of a solver is its median exploitability
over the repeats as a percentage of the starting pot, a repeat that crashed,
timed out or ran out of memory counts as infinite, values within 0.01 point of
pot tie, and a solver whose median clock is more than 5% over its budget loses
the tree (if both are, the comparison failed).

What this file adds, and tests in scripts/peers2-table-test.py:

* Trees. Only a tree the audit accepted for a peer is compared with that
  peer. The others are listed as "not matched" with the audit's reason and are
  in no count.
* Where a value comes from. Riffle's is always the shared evaluator's score.
  A peer's is the shared evaluator's score of its exported policy when every
  completed repeat of that tree and protocol was scored there. Otherwise it is
  the peer's own report, and that tree is counted and marked "own report, not
  re-scored": the two solvers are then judged by two different programs. The
  panel's rule that a solver's own number is never used is deliberately not
  applied to these two peers; nothing here feeds a panel verdict.
* No thresholds and no pass or fail. Counts, medians, overruns, failures.
* Time to target: from the ladder of fixed-work runs at doubling update
  counts, the clock of the first rung at or below 0.5% and 0.1% of the pot.
  A rung is a whole run, so the time is an upper bound within a factor of two.

Standard library only.
"""
import argparse
import importlib.util
import json
from pathlib import Path
from statistics import median
import sys

spec = importlib.util.spec_from_file_location("panel60_score", Path(__file__).with_name("panel60-score.py"))
score = importlib.util.module_from_spec(spec)
spec.loader.exec_module(score)

PEERS = ("postflop-solver", "texassolver")
PROTOCOLS = ("fixed", "timed")
TARGETS = (0.5, 0.1)
OWN = "own report, not re-scored"
SHARED = "shared evaluator"


def read(path):
    path = Path(path)
    return [json.loads(x) for x in path.read_text().splitlines() if x.strip()] if path.exists() else []


def percent(row):
    return 100 * row["self"]["exploitability"] / row["pot"]


def sources(observations, shared, repeats):
    """Per (tree, engine, protocol): where the value comes from, or None when there is no value.

    Returns that map and the shared rows to hand to the panel scorer, in which a
    peer's own report stands in wherever the peer was not fully re-scored.
    """
    scored = {(r["tree"], r["engine"], r["iterations"]) for r in shared if r.get("kind") == "shared" and r.get("reproduced")}
    groups = {}
    for r in observations:
        if r.get("kind") == "observation" and r["protocol"] in PROTOCOLS:
            groups.setdefault((r["tree"], r["engine"], r["protocol"]), {})[r["repeat"]] = r
    source, rows = {}, [r for r in shared if r.get("kind") == "shared" and r.get("reproduced")]
    standing = set()
    for (tree, engine, protocol), got in groups.items():
        if not all(i in got for i in range(1, repeats + 1)):
            source[(tree, engine, protocol)] = None
            continue
        done = [got[i] for i in range(1, repeats + 1) if got[i]["status"] == "ok"]
        if all((tree, engine, r["iterations"]) in scored for r in done):
            source[(tree, engine, protocol)] = SHARED
        elif engine in PEERS:
            source[(tree, engine, protocol)] = OWN
            standing.update((tree, engine, r["iterations"], r["self"]["exploitability"]) for r in done)
        else:
            source[(tree, engine, protocol)] = None
    # A count the peer reached in a group that is on its own report must not be mixed with a shared score of the same count.
    own_keys = {k[:3] for k in standing}
    rows = [r for r in rows if (r["tree"], r["engine"], r["iterations"]) not in own_keys]
    rows += [{"kind": "shared", "tree": t, "engine": e, "iterations": n, "reproduced": True, "shared": {"exploitability": x}} for t, e, n, x in standing]
    return source, rows


def engine_costs(observations, ids, engine, protocol, repeats):
    rows = [r for r in observations if r.get("kind") == "observation" and r["engine"] == engine and r["protocol"] == protocol and r["tree"] in ids and r["repeat"] <= repeats]
    ok = [r for r in rows if r["status"] == "ok"]
    by_tree = {}
    for r in ok:
        by_tree.setdefault(r["tree"], []).append(r)
    mid = lambda field: median(median(r[field] for r in rs) for rs in by_tree.values()) if by_tree else None
    failures = {}
    for r in rows:
        if r["status"] != "ok":
            failures[r["status"]] = failures.get(r["status"], 0) + 1
    out = {"observations": len(rows), "failures": failures, "medianUpdates": mid("iterations"), "medianSetupMs": mid("setupMs"),
           "medianClockMs": mid("clockMs"), "medianEndToEndMs": mid("endToEndMs"), "medianPeakKiB": mid("peakKiB")}
    if protocol == "timed":
        over = lambda r: r["clockMs"] / r["budgetMs"] - 1
        out["overrunObservations"] = sum(over(r) > score.OVERRUN + score.EPS for r in ok)
        out["overrunTrees"] = sorted(t for t, rs in by_tree.items() if median(over(r) for r in rs) > score.OVERRUN + score.EPS)
        out["largestOverrun"] = max((over(r) for r in ok), default=None)
    return out


def time_to_target(ladder, shared, ids, engine):
    """Per target: on how many trees a rung reached it, and the median clock of the first rung that did."""
    scored = {(r["tree"], r["engine"], r["iterations"]): 100 * r["shared"]["exploitability"] / r["pot"]
              for r in shared if r.get("kind") == "shared" and r.get("reproduced") and "pot" in r}
    out = {}
    for target in TARGETS:
        clocks, reached, own, tried = [], 0, 0, 0
        for tree in ids:
            rungs = sorted((r for r in ladder if r["tree"] == tree and r["engine"] == engine and r["status"] == "ok"), key=lambda r: r["iterations"])
            if not rungs:
                continue
            tried += 1
            for r in rungs:
                value = scored.get((tree, engine, r["iterations"]))
                if (percent(r) if value is None else value) <= target + score.EPS:
                    reached += 1
                    own += value is None
                    clocks.append(r["clockMs"])
                    break
        out[f"{target}%"] = {"treesWithLadder": tried, "reached": reached, "medianClockMs": median(clocks) if clocks else None, "judgedByOwnReport": own}
    return out


def tables(trees_file, audit, observations, shared, ladder=(), repeats=5):
    score.REPEATS = repeats
    trees = {t["id"]: t for t in trees_file["panel"] + trees_file.get("reserve", [])}
    measured = {r["tree"] for r in observations if r.get("kind") == "observation"}
    engines = {r["engine"] for r in observations if r.get("kind") == "observation"}
    source, rows = sources(observations, shared, repeats)
    cases = score.Cases(trees, observations, rows, fallback=False)
    development = trees_file.get("purpose") == "development"
    out = {"purpose": trees_file.get("purpose"), "repeats": repeats,
           "label": "DEVELOPMENT RUN: not the measured comparison, and no evidence for any claim" if development else "measured run",
           "tieBandPoints": score.TIE, "overrunLimit": score.OVERRUN, "peers": {}}
    for peer in PEERS:
        if peer not in engines and not any(r["engine"] == peer for r in audit):
            continue
        verdict = {}
        for r in audit:  # the last row for a tree stands
            if r["engine"] == peer and r["id"] in trees:
                verdict[r["id"]] = r
        matched = sorted(t for t, r in verdict.items() if r["audit"] == "ok")
        ids = [t for t in matched if t in measured]
        block = {"audited": len(verdict), "matched": len(matched),
                 "notMatched": [{"tree": t, "reason": r.get("reason", "")} for t, r in sorted(verdict.items()) if r["audit"] != "ok"],
                 "matchedButNotMeasured": [t for t in matched if t not in measured], "protocols": {}}
        if peer == "texassolver":
            block["isomorphismOff"] = sorted(t for t in matched if verdict[t].get("isomorphism") is False)
        for protocol in PROTOCOLS:
            groups = {"all": ids, "flop": [t for t in ids if trees[t]["street"] == "flop"], "turn": [t for t in ids if trees[t]["street"] == "turn"]}
            result = {}
            for name, group in groups.items():
                tally = score.tally(cases, group, peer, protocol)
                result[name] = {"trees": len(group), **score.brief(tally)}
            tally = score.tally(cases, ids, peer, protocol)
            both = [t for t in ids if cases.compare(t, "candidate", peer, protocol)[0] != "missing"]
            value = lambda engine, group: median(cases.value(t, engine, protocol, cases.source(t, "candidate", peer))[0] for t in group) if group else None
            own = sorted(t for t in ids if source.get((t, peer, protocol)) == OWN)
            block["protocols"][protocol] = {
                "candidateAgainstPeer": result, "losses": tally["losses"],
                "peerValueFrom": {SHARED: sum(source.get((t, peer, protocol)) == SHARED for t in ids), OWN: len(own)},
                "treesOnOwnReport": own,
                "medianPercentOfPot": {"trees": len(both), "candidate": value("candidate", both), peer: value(peer, both)},
                "medianPercentOfPotByStreet": {s: {"trees": len(g), "candidate": value("candidate", g), peer: value(peer, g)}
                                               for s in ("flop", "turn") for g in [[t for t in both if trees[t]["street"] == s]]},
                "cost": {engine: engine_costs(observations, set(ids), engine, protocol, repeats) for engine in ("candidate", peer)},
            }
        if ladder:
            block["timeToTarget"] = {engine: time_to_target(ladder, shared, matched, engine) for engine in ("candidate", peer)}
        out["peers"][peer] = block
    return out


def fmt(x, digits=4):
    if x is None:
        return "-"
    if x == score.INF:
        return "failed"
    return f"{x:.{digits}f}"


def text(result):
    lines = [f"# {result['label']}", "",
             f"Repeats {result['repeats']}; tie band {result['tieBandPoints']} point of pot; a median clock more than {100 * result['overrunLimit']:.0f}% over budget loses the tree.",
             "Values are exploitability as % of the starting pot (lower is better). W/T/L is Riffle's record against the peer.", ""]
    for peer, block in result["peers"].items():
        lines += [f"## Riffle against {peer}", "",
                  f"Trees matched by the audit: {block['matched']} of {block['audited']}."
                  + (f" Not matched: {', '.join(x['tree'] for x in block['notMatched'])}." if block["notMatched"] else "")
                  + (f" Matched but not measured: {', '.join(block['matchedButNotMeasured'])}." if block["matchedButNotMeasured"] else "")
                  + (f" Isomorphism off on {len(block['isomorphismOff'])} of them." if block.get("isomorphismOff") else ""), "",
                  "| protocol | trees | W | T | L | failed | missing | flop W/T/L | turn W/T/L | median Riffle | median peer | peer value from |",
                  "|---|---|---|---|---|---|---|---|---|---|---|---|"]
        for protocol, p in block["protocols"].items():
            a, wtl = p["candidateAgainstPeer"], lambda g: f"{g['win']}/{g['tie']}/{g['loss']}"
            where = "; ".join(f"{k}: {v}" for k, v in p["peerValueFrom"].items() if v) or "-"
            m = p["medianPercentOfPot"]
            lines.append(f"| {'equal time' if protocol == 'timed' else 'fixed work'} | {a['all']['trees']} | {a['all']['win']} | {a['all']['tie']} | {a['all']['loss']} | {a['all']['failed']} | {a['all']['missing']} "
                         f"| {wtl(a['flop'])} | {wtl(a['turn'])} | {fmt(m['candidate'])} | {fmt(m[peer])} | {where} |")
        lines += ["", "| protocol | solver | observations | failures | median updates | median setup ms | median clock ms | median end-to-end ms | median peak MiB | trees over budget | observations over budget |",
                  "|---|---|---|---|---|---|---|---|---|---|---|"]
        for protocol, p in block["protocols"].items():
            for engine, c in p["cost"].items():
                failures = ", ".join(f"{k} {v}" for k, v in c["failures"].items()) or "0"
                peak = None if c["medianPeakKiB"] is None else c["medianPeakKiB"] / 1024
                lines.append(f"| {'equal time' if protocol == 'timed' else 'fixed work'} | {'Riffle' if engine == 'candidate' else engine} | {c['observations']} | {failures} | {fmt(c['medianUpdates'], 0)} "
                             f"| {fmt(c['medianSetupMs'], 0)} | {fmt(c['medianClockMs'], 0)} | {fmt(c['medianEndToEndMs'], 0)} | {fmt(peak, 0)} "
                             f"| {len(c['overrunTrees']) if 'overrunTrees' in c else '-'} | {c.get('overrunObservations', '-')} |")
        for protocol, p in block["protocols"].items():
            for loss in p["losses"]:
                margin = "failed comparison" if loss.get("failedComparison") else ("peer finished, Riffle did not" if loss["marginPoints"] is None else f"{loss['marginPoints']:+.4f} point")
                lines.append(f"- Riffle loss, {'equal time' if protocol == 'timed' else 'fixed work'}, {loss['tree']}: {margin}")
        if "timeToTarget" in block:
            lines += ["", "| target | solver | trees | reached | median clock ms of the first rung there | judged by own report |", "|---|---|---|---|---|---|"]
            for target in (f"{t}%" for t in TARGETS):
                for engine, t in block["timeToTarget"].items():
                    x = t[target]
                    lines.append(f"| {target} of pot | {'Riffle' if engine == 'candidate' else engine} | {x['treesWithLadder']} | {x['reached']} | {fmt(x['medianClockMs'], 0)} | {x['judgedByOwnReport']} |")
        lines.append("")
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("dir", type=Path)
    parser.add_argument("--trees", type=Path, required=True)
    parser.add_argument("--repeats", type=int, default=5)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--text", type=Path)
    args = parser.parse_args()
    result = tables(json.loads(args.trees.read_text()), read(args.dir / "audit.ndjson"), read(args.dir / "raw.ndjson"),
                    read(args.dir / "shared.ndjson"), read(args.dir / "ladder.ndjson"), args.repeats)
    if args.out:
        args.out.write_text(json.dumps(result, indent=1) + "\n")
    rendered = text(result)
    if args.text:
        args.text.write_text(rendered + "\n")
    print(rendered)
    return 0


if __name__ == "__main__":
    sys.exit(main())
