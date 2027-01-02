#!/usr/bin/env python3
"""Tables for the full-size comparison (research/solver/fullsize.md).

    python3 scripts/fullsize-table.py --trees TREES.json OUT [--out tables.json] [--text tables.md]

Reads OUT/audit.ndjson, raw.ndjson, trajectory.ndjson and values.json as written by
scripts/fullsize-run.py. Every strength figure is the solver's own report, as a percentage of
the starting pot. It applies no threshold and gives no verdict. Rules it does apply, taken
from the solver panel: a difference of at most 0.01 point is a tie, and a timed run whose
clock is more than 5% over its budget loses that comparison.
"""
import argparse
import json
from pathlib import Path
import sys

RIFFLE = ("riffle", "riffle-16")  # the second only where a run asked for it
ENGINES = [*RIFFLE, "postflop-solver", "postflop-solver-16", "texassolver"]
TITLE = {"riffle": "Riffle", "riffle-16": "Riffle, 16-bit", "postflop-solver": "postflop-solver", "postflop-solver-16": "postflop-solver, 16-bit", "texassolver": "TexasSolver"}
TARGETS = [0.01, 0.005, 0.003]
TIE = 0.01      # percentage points of pot
OVERRUN = 0.05


def rows(path):
    return [json.loads(x) for x in path.read_text().splitlines()] if path.exists() else []


def percent(row):
    return 100 * row["self"]["exploitability"] / row["pot"]


def points(row):
    """(updates, clock ms without checks, clock ms with checks, exploitability) of every report in a row, in order."""
    if row["status"] != "ok":
        return []
    out = [(p[0], p[1], p[2], p[5]) for p in row.get("trajectory", [])]
    if not out or out[-1][0] != row["iterations"]:
        out.append((row["iterations"], row["clockMs"], row.get("wall", row["clockMs"]), row["self"]["exploitability"]))
    return out


def paces(tree_rows):
    """Seconds per update over every stretch of a solver's runs on a tree: (fastest, slowest, stretches).

    A stretch is a whole run without setup, or the updates between two checks of a checked run. On a
    machine that is not quiet the fastest stretch is the nearest thing to the solver's own speed.
    """
    found = []
    for r in tree_rows:
        if r["status"] != "ok":
            continue
        marks = [(0, r["setupMs"])] + [(p[0], p[1]) for p in r.get("trajectory", [])]
        if len(marks) == 1 or marks[-1][0] != r["iterations"]:
            marks.append((r["iterations"], r["clockMs"]))
        found += [(c1 - c0) / (u1 - u0) / 1000 for (u0, c0), (u1, c1) in zip(marks, marks[1:]) if u1 - u0 >= 4]
    return (min(found), max(found), len(found)) if found else None


def reach(tree_rows, pot, target):
    """First report at or below a target: {updates, clockMs, wallMs}, or None."""
    reports = sorted(p for r in tree_rows for p in points(r))
    for updates, clock, wall, exploitability in reports:
        if exploitability <= target * pot:
            return {"updates": updates, "clockMs": clock, "wallMs": wall}
    return None


def compare(mine, theirs):
    """win, tie or loss for the first of two timed rows (None: neither finished)."""
    bad = [r is None or r["status"] != "ok" or (r["overrun"] or 0) > OVERRUN for r in (mine, theirs)]
    if bad[0] and bad[1]:
        return None
    if bad[0] or bad[1]:
        return "loss" if bad[0] else "win"
    gap = percent(mine) - percent(theirs)
    return "tie" if abs(gap) <= TIE else "win" if gap < 0 else "loss"


def build(trees, out):
    audit = {}
    for r in rows(out / "audit.ndjson"):
        audit[(r["id"], r["engine"])] = r  # the last row of a resumed run wins
    raw = rows(out / "raw.ndjson")
    trajectory = rows(out / "trajectory.ndjson")
    values = json.loads((out / "values.json").read_text()) if (out / "values.json").exists() else []
    engines = [e for e in ENGINES if any(k[1] == e for k in audit) or any(r["engine"] == e for r in raw + trajectory)]
    result = {"engines": engines, "trees": [], "audit": [], "timed": [], "targets": [], "paces": [], "record": [], "values": values, "failures": []}
    for t in trees:
        s, c = t["shape"], t["config"]
        result["trees"].append({"id": t["id"], "shape": t["shapeKey"], "size": t["size"], "board": c["board"], "pot": c["pot"], "stack": c["stack"],
                                "hands": s["hands"], "decisions": s["decisions"], "physicalDecisions": s["physicalDecisions"],
                                "policyEntries": s["policyEntries"], "policyEntriesStored": s["policyEntriesStored"], "estimate": s["estimate"],
                                "budgetsMs": t["budgetsMs"], "turnSubtrees": s["turnSubtrees"], "riverSubtrees": s["riverSubtrees"]})
        for e in engines:
            a = audit.get((t["id"], e))
            if a is None:
                continue
            m = a.get("memory", {})
            own = m.get("trackedBytes", m.get("memoryBytes"))
            result["audit"].append({"tree": t["id"], "engine": e, "audit": a["audit"], "reason": a.get("reason"), "maxAbsDelta": a.get("maxAbsDelta"),
                                    "isomorphism": a.get("isomorphism"), "withIsomorphism": a.get("withIsomorphism"), "isomorphismCheck": a.get("isomorphismCheck"),
                                    "ownBytes": own, "peakKiB": m.get("peakKiB"), "updateMs": a.get("updateMs"), "setupMs": a.get("setupMs"),
                                    "storedRunouts": m.get("boards")})
            if a["audit"] != "ok":
                result["failures"].append({"tree": t["id"], "engine": e, "protocol": "audit", "status": a["audit"], "error": a.get("reason", "")})
        pot = c["pot"]
        for budget in t["budgetsMs"]:
            cell = {"tree": t["id"], "budgetMs": budget, "engines": {}}
            for e in engines:
                mine = [r for r in raw if r["tree"] == t["id"] and r["budgetMs"] == budget and r["engine"] == e]
                if not mine:
                    continue
                ok = [r for r in mine if r["status"] == "ok"]
                # Median over the repeats that finished; a failed repeat is listed under failures.
                best = sorted(ok, key=percent)[(len(ok) - 1) // 2] if ok else None
                cell["engines"][e] = {"status": "ok" if len(ok) == len(mine) else mine[-1]["status"] if not ok else f"{len(ok)} of {len(mine)} ok",
                                      **({"percent": percent(best), "iterations": best["iterations"], "clockMs": best["clockMs"], "setupMs": best["setupMs"],
                                          "overrun": best["overrun"], "peakKiB": best["peakKiB"], "stop": best.get("stop")} if best else {})}
                for r in mine:
                    if r["status"] != "ok":
                        result["failures"].append({"tree": t["id"], "engine": e, "protocol": f"timed {budget / 1000:.0f} s", "status": r["status"], "error": r.get("error", "")})
                    elif (r["overrun"] or 0) > OVERRUN:
                        result["failures"].append({"tree": t["id"], "engine": e, "protocol": f"timed {budget / 1000:.0f} s", "status": "over budget", "error": f"clock {r['clockMs'] / 1000:.1f} s"})
                # A failed repeat counts as a failed run when more than half of the repeats failed.
                cell.setdefault("row", {})[e] = best if best and 2 * len(ok) >= len(mine) else next(r for r in mine if r["status"] != "ok")
            result["timed"].append(cell)
        for e in engines:
            pace = paces([r for r in raw + trajectory if r["tree"] == t["id"] and r["engine"] == e])
            if pace:
                result["paces"].append({"tree": t["id"], "engine": e, "fastest": pace[0], "slowest": pace[1], "stretches": pace[2]})
        for e in engines:
            mine = [r for r in trajectory if r["tree"] == t["id"] and r["engine"] == e]
            if not mine:
                continue
            timed_rows = [r for r in raw if r["tree"] == t["id"] and r["engine"] == e]
            reports = sorted(p for r in mine for p in points(r))
            entry = {"tree": t["id"], "engine": e, "capMs": mine[0].get("capMs"), "reports": len(reports),
                     "method": "fresh runs at a ladder of update counts" if e in RIFFLE else "one run, checked every tenth update",
                     "best": min((100 * p[3] / pot for p in reports), default=None), "lastClockMs": reports[-1][1] if reports else None,
                     "peakKiB": max((r["peakKiB"] for r in mine if r["status"] == "ok"), default=None), "targets": {}}
            for target in TARGETS:
                entry["targets"][str(target)] = reach(mine, pot, target)
                # A ladder and a check every tenth update are both coarse, so for every solver an equal-time run
                # of its own that ended at or below the target sooner also counts.
                also = reach(timed_rows, pot, target)
                here = entry["targets"][str(target)]
                if also and (here is None or also["clockMs"] < here["clockMs"]):
                    entry["targets"][str(target)] = {**also, "from": "timed run"}
            result["targets"].append(entry)
            for r in mine:
                if r["status"] != "ok":
                    result["failures"].append({"tree": t["id"], "engine": e, "protocol": r["protocol"], "status": r["status"], "error": r.get("error", "")})
    # Riffle's record against each other engine, per budget position (shorter, longer).
    for own, e in [(own, e) for own in RIFFLE if own in engines for e in engines if e not in RIFFLE[:RIFFLE.index(own) + 1]]:
        for position, label in ((0, "shorter budget"), (-1, "longer budget")):
            tally = {"win": 0, "tie": 0, "loss": 0, "neither": 0}
            for t in trees:
                budget = t["budgetsMs"][position]
                cell = next((x for x in result["timed"] if x["tree"] == t["id"] and x["budgetMs"] == budget), None)
                if not cell or own not in cell.get("row", {}) or e not in cell.get("row", {}):
                    continue
                verdict = compare(cell["row"][own], cell["row"][e])
                tally[verdict or "neither"] += 1
            result["record"].append({**({} if own == "riffle" else {"of": own}), "against": e, "budget": label, **tally})
    for cell in result["timed"]:
        cell.pop("row", None)
    return result


def seconds(ms):
    return "" if ms is None else f"{ms / 1000:.1f}"


def text(result, purpose):
    out = []
    say = out.append
    name = lambda e: TITLE[e]
    say(f"Purpose of the tree file: {purpose}. Every strength figure is the solver's own report, % of the starting pot.")
    say("")
    say("## Trees")
    say("")
    say("| Tree | Board | Pot / stack | Hands | Decisions flop / turn / river | Over all runouts | Policy entries | Stored after suit merging | Turn / river subtrees |")
    say("|---|---|---|---|---|---|---|---|---|")
    for t in result["trees"]:
        say(f"| {t['id']} ({t['size']}) | {t['board']} | {t['pot']} / {t['stack']} | {t['hands'][0]} x {t['hands'][1]} | {' / '.join(map(str, t['decisions']))} | "
            f"{t['physicalDecisions']:,} | {t['policyEntries'] / 1e6:,.0f} M | {t['policyEntriesStored'] / 1e6:,.0f} M | {t['turnSubtrees']} / {t['riverSubtrees']} |")
    say("")
    say("## Audit, memory and one update")
    say("")
    say("| Tree | Solver | Audit | Uniform-play difference, chips | Solver's own allocation figure, MiB | Peak after the audit run, MiB | Setup, s | One update, s |")
    say("|---|---|---|---|---|---|---|---|")
    for a in result["audit"]:
        note = ""
        if a["engine"] == "texassolver" and a["audit"] == "ok":
            note = " (isomorphism on)" if a["isomorphism"] else " (isomorphism off)"
        delta = "" if a["maxAbsDelta"] is None else f"{a['maxAbsDelta']:.5f}"
        own = "" if a["ownBytes"] is None else f"{a['ownBytes'] / 1048576:,.0f}"
        peak = "" if a["peakKiB"] is None else f"{a['peakKiB'] / 1024:,.0f}"
        update = "" if a["updateMs"] is None else f"{a['updateMs'] / 1000:.2f}"
        say(f"| {a['tree']} | {name(a['engine'])} | {a['audit']}{note} | {delta} | {own} | {peak} | {seconds(a['setupMs'])} | {update} |")
    say("")
    say("## Seconds per update")
    say("")
    say("Over every run and every stretch between two checks (four updates or more), setup left out.")
    say("")
    say("| Tree | Solver | Fastest stretch | Slowest stretch | Stretches |")
    say("|---|---|---|---|---|")
    for x in result["paces"]:
        say(f"| {x['tree']} | {name(x['engine'])} | {x['fastest']:.2f} | {x['slowest']:.2f} | {x['stretches']} |")
    say("")
    say("## Equal time")
    say("")
    say("| Tree | Budget, s | Solver | Updates | Clock, s | % of pot | Peak, MiB | Note |")
    say("|---|---|---|---|---|---|---|---|")
    for cell in result["timed"]:
        for e in result["engines"]:
            x = cell["engines"].get(e)
            if x is None:
                continue
            if "percent" not in x:
                say(f"| {cell['tree']} | {cell['budgetMs'] / 1000:.0f} | {name(e)} | | | | | {x['status']} |")
                continue
            note = x["status"] if x["status"] != "ok" else ""
            if (x["overrun"] or 0) > OVERRUN:
                note = (note + " " if note else "") + f"{100 * x['overrun']:.0f}% over budget"
            say(f"| {cell['tree']} | {cell['budgetMs'] / 1000:.0f} | {name(e)} | {x['iterations']} | {seconds(x['clockMs'])} | {x['percent']:.3f} | {x['peakKiB'] / 1024:,.0f} | {note} |")
    say("")
    say("Riffle's record at equal time (win / tie / loss; a tie is within 0.01 point; a failed or over-budget run loses):")
    say("")
    say("| Against | Budget | Win | Tie | Loss | Neither finished |")
    say("|---|---|---|---|---|---|")
    for r in result["record"]:
        say(f"| {name(r['against'])}{' (of ' + name(r['of']) + ')' if 'of' in r else ''} | {r['budget']} | {r['win']} | {r['tie']} | {r['loss']} | {r['neither']} |")
    say("")
    say("## Time to target")
    say("")
    say("Clock (setup + updates) of the first report at or below the target; in brackets the same with the time of the solver's own checks included. An equal-time run of the same solver that ended at or below the target sooner counts too; \"Best reached\" and \"Last report\" are of the checked run or ladder alone.")
    say("")
    say("| Tree | Solver | 1% | 0.5% | 0.3% | Best reached, % | Last report at, s | How |")
    say("|---|---|---|---|---|---|---|---|")
    for x in result["targets"]:
        cells = []
        for target in TARGETS:
            hit = x["targets"][str(target)]
            if hit is None:
                cells.append("not reached")
            elif abs(hit["wallMs"] - hit["clockMs"]) < 50:
                cells.append(f"{seconds(hit['clockMs'])} s ({hit['updates']} updates)")
            else:
                cells.append(f"{seconds(hit['clockMs'])} s [{seconds(hit['wallMs'])}] ({hit['updates']} updates)")
        best = "" if x["best"] is None else f"{x['best']:.3f}"
        say(f"| {x['tree']} | {name(x['engine'])} | {' | '.join(cells)} | {best} | {seconds(x['lastClockMs'])} | {x['method']} |")
    say("")
    say("## Root values")
    say("")
    say("| Tree | Solvers | Verdict | Bracket midpoints differ by, % of pot | Sum of the two exploitabilities, % of pot |")
    say("|---|---|---|---|---|")
    for v in result["values"]:
        say(f"| {v['tree']} | {name(v['engines'][0])} / {name(v['engines'][1])} | {v['verdict']} | {100 * max(v['midpointGapChips']) / v['pot']:.4f} | {100 * v['allowedChips'] / v['pot']:.4f} |")
    say("")
    say("## Failures and overruns")
    say("")
    if not result["failures"]:
        say("None.")
    for f in result["failures"]:
        say(f"* {f['tree']} {name(f['engine'])} {f['protocol']}: {f['status']}. {f['error'][:240]}")
    return "\n".join(out) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("out_dir", type=Path)
    parser.add_argument("--trees", type=Path, required=True)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--text", type=Path)
    parser.add_argument("--ids", type=lambda s: set(s.split(",")))
    args = parser.parse_args()
    data = json.loads(args.trees.read_text())
    trees = [t for t in data["panel"] if not args.ids or t["id"] in args.ids]
    result = build(trees, args.out_dir)
    result["purpose"] = data.get("purpose")
    if args.out:
        args.out.write_text(json.dumps(result, indent=1) + "\n")
    words = text(result, data.get("purpose"))
    if args.text:
        args.text.write_text(words)
    sys.stdout.write(words)
    return 0


if __name__ == "__main__":
    sys.exit(main())
