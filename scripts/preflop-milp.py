"""Check Riffle chart sizes independently with two mixed-integer programs per depth."""
import json
import runpy
import sys
import subprocess
from pathlib import Path

helpers = runpy.run_path(str(Path(__file__).with_name('preflop-train.py')))
import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp


def engine(command, depth):
    return json.loads(subprocess.check_output(
        ["node", "--import", "tsx", "research/solver/cli.ts", command, "-"], input=json.dumps({"stackBB": depth}).encode(),
    ))


deals, edge = helpers["equity"]()


def check_depth(depth):
    game = engine("--preflop", depth)
    result = engine("--chart", depth)
    n = len(game["hands"])
    jam = np.array([h["jam"] for h in game["hands"]])
    call = np.array([h["call"] for h in game["hands"]])
    a = 1000 * deals * (edge * game["stackBB"] - 1)
    blind = 1500 * deals.sum(0)

    # Each decision x is binary. r[i] must be 1 on entry to an active interval.
    # The active intervals run through increasing kickers or increasing pairs.
    prev = np.eye(n)
    for i in range(13):
        for j in range(13):
            row = 13*i + j
            if i == j and i < 12:
                prev[row, row + 14] = -1
            elif i < j < 12:
                prev[row, row + 1] = -1
            elif j < i < 12:
                prev[row, row + 13] = -1

    # u is the nonnegative part of the opponent's advantage in each class.
    # Scale to milli-BB for the numerical feasibility checks.
    eye = np.eye(n)
    z = np.zeros(n)
    for seat, key in enumerate(("jam", "call")):
        fixed = 1000 * (game["ev"][seat] - result["maxLossBB"])
        floor = 1000 * (game["floorEV"][seat] - result["maxLossBB"])
        constraints = [
            LinearConstraint(np.c_[prev, -eye, 0 * eye], -np.inf, 0),
        ]
        if seat == 0:
            constraints.extend([
                LinearConstraint(np.r_[blind + a @ call, z, z], fixed + 500, np.inf),
                LinearConstraint(np.r_[blind, z, z - 1], floor + 500, np.inf),
                LinearConstraint(np.c_[a.T, 0 * eye, eye], 0, np.inf),
            ])
        else:
            constraints.extend([
                LinearConstraint(np.r_[-jam @ a, z, z], fixed - 500 + jam @ blind, np.inf),
                LinearConstraint(np.r_[z, z, z - 1], floor - 500, np.inf),
                LinearConstraint(np.c_[-a, 0 * eye, eye], blind, np.inf),
            ])
        check = milp(
            c=np.r_[z, z + 1, z],
            integrality=np.r_[z + 1, z, z],
            bounds=Bounds(np.zeros(3 * n), np.r_[z + 1, z + 1, z + np.inf]),
            constraints=constraints,
            options={"mip_rel_gap": 0, "time_limit": 30},
        )
        assert check.success, check.message
        expected = len(result[key]["rules"])
        assert result[key]["pure"]
        assert check.fun >= result[key]["lowerBound"] - 1e-7
        assert abs(check.fun - expected) < 1e-7
        print(depth, key, "MILP optimum", round(check.fun), "Riffle", expected, flush=True)


check_depth(10)
if sys.argv[1:] == ["--all"]:
    for d in range(2, 20):
        check_depth(d + .5)
