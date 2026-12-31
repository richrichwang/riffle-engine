#!/usr/bin/env python3
"""Compare third.py output with the certificates stored in result.json files.
  python3 compare.py <third.ndjson> <runs dir>
"""
import json
import sys
from pathlib import Path

third = [json.loads(l) for l in Path(sys.argv[1]).read_text().splitlines() if l.strip()]
runs = Path(sys.argv[2])
worst = (0.0, None)
fails = []
minmargin = (1e9, None)
rows = []
for t in third:
    gid = Path(t["dir"]).name
    r = json.loads((runs / gid / "result.json").read_text())
    c = r["certificate"]
    pot = c["pot"]
    assert pot == t["pot"]
    diff = 0.0
    for p in (0, 1):
        for k in ("baseValue", "baseFloor", "value", "floor"):
            diff = max(diff, abs(t["seats"][p][k] - c["seats"][p][k]) / pot)
    diff = max(diff, abs(t["increase"] - c["increase"]) / pot,
               abs(t["baseExploitability"] - c["baseExploitability"]) / pot)
    if diff > worst[0]:
        worst = (diff, gid)
    assert t["bytes"] == c["bytes"] and t["fullBytes"] == c["fullBytes"], gid
    if r["status"] == "verified" and not t["verified"]:
        fails.append(gid)
    if t["verified"] != c["verified"]:
        fails.append(gid + " (verdict differs)")
    margin = min(0.001 - s["floorDrop"] / pot for s in t["seats"])
    if r["status"] == "verified" and margin < minmargin[0]:
        minmargin = (margin, gid)
    rows.append((gid, r["status"], t, c, diff))
    for p in (0, 1):
        s = t["seats"][p]
        if not s["fullOneHandPerRule"]:
            print("NOTE", gid, p, "multi-hand baseline rule")
        if s["worstRowSumError"] > 1e-13:
            print("NOTE", gid, p, "row sum error", s["worstRowSumError"])
print("games", len(third), "worst disagreement (fraction of pot)", worst)
print("certified games failing under third evaluator:", fails or "none")
print("smallest absolute-limit margin among certified (fraction of pot):", minmargin)
if "--table" in sys.argv:
    pick = sys.argv[sys.argv.index("--table") + 1].split(",")
    pct = lambda x, pot: "%.5f" % (100 * x / pot)
    print("| game | status | V-ret s0/s1 mine | cert | floor-ret s0/s1 mine | cert | drop% s0/s1 mine | cert | pair rise% mine | cert | max diff/pot |")
    print("|---|---|---|---|---|---|---|---|---|---|---|")
    for gid, status, t, c, diff in rows:
        if pick != ["all"] and gid not in pick:
            continue
        pot = t["pot"]
        ts, cs = t["seats"], c["seats"]
        print("| %s | %s | %s | %s | %s | %s | %s | %s | %s | %s | %.1e |" % (
            gid.replace("dev-", ""), status,
            "/".join("%.4f" % (s["value"] / s["baseValue"]) for s in ts),
            "/".join("%.4f" % (s["value"] / s["baseValue"]) for s in cs),
            "/".join("%.4f" % (s["floor"] / s["baseFloor"]) for s in ts),
            "/".join("%.4f" % (s["floor"] / s["baseFloor"]) for s in cs),
            "/".join(pct(s["floorDrop"], pot) for s in ts),
            "/".join(pct(s["floorDrop"], pot) for s in cs),
            pct(t["increase"], pot), pct(c["increase"], pot), diff))
